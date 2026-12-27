import type { RuntimeUserInputAnswers } from '@hi-harness/contracts';
import type { Runtime, Snapshot } from './runtime';

export type QuestionRequest = NonNullable<Snapshot['userInputRequests']>[number];
export type Draft = { choice: 'text' | 'skip' | number; text: string };
export const answerLimit = 32000;

export function requestKey(request: QuestionRequest) {
  return JSON.stringify([
    request.runId,
    request.id,
    request.callId,
    request.questions.map((q) => [
      q.id,
      q.header,
      q.question,
      q.options?.map((option) => [option.label, option.description]),
    ]),
  ]);
}

export function pendingQuestions(chat: Snapshot) {
  if (!chat.runId || !['running', 'awaiting_approval'].includes(chat.status)) return [];
  const requests = (chat.userInputRequests ?? []).filter((request) => request.runId === chat.runId);
  const counts = new Map<string, number>();
  for (const { id } of requests) counts.set(id, 1 + (counts.get(id) ?? 0));
  const answered = new Set(
    chat.messages.flatMap(({ userInputReply: reply }) =>
      reply && reply.runId === chat.runId ? [reply.requestId] : [],
    ),
  );
  return requests.filter(
    (request) =>
      request.id.trim() &&
      !answered.has(request.id) &&
      counts.get(request.id) === 1 &&
      request.questions.length > 0 &&
      request.questions.every((q) => q.id.trim() && q.question.trim()) &&
      new Set(request.questions.map((q) => q.id)).size === request.questions.length,
  );
}

export function answerValue(question: QuestionRequest['questions'][number], draft?: Draft) {
  if (!draft) return null;
  if (draft.choice === 'skip') return [];
  const value = draft.choice === 'text' ? draft.text : question.options?.[draft.choice]?.label;
  return value?.trim() && value.length <= answerLimit ? [value] : null;
}

export function buildAnswers(
  request: QuestionRequest,
  drafts: readonly (Draft | undefined)[],
): RuntimeUserInputAnswers | null {
  const entries: [string, { answers: string[] }][] = [];
  for (const [i, question] of request.questions.entries()) {
    const answers = answerValue(question, drafts[i]);
    if (!answers) return null;
    entries.push([question.id, { answers }]);
  }
  return Object.fromEntries(entries);
}

export type AnswerState =
  | 'accepted'
  | 'recorded'
  | 'changed'
  | 'verifyFailed'
  | 'uncertain'
  | 'pending'
  | 'cancelled';

function inspect(
  snapshot: Snapshot,
  conversationId: string,
  request: QuestionRequest,
  answers: RuntimeUserInputAnswers,
): AnswerState {
  if (snapshot.conversationId !== conversationId) return 'changed';
  const saved = snapshot.messages.find(
    ({ userInputReply: r }) => r?.runId === request.runId && r.requestId === request.id,
  )?.userInputReply;
  if (saved) {
    const same = request.questions.every(
      (q) =>
        JSON.stringify(saved.answers[q.id]?.answers) === JSON.stringify(answers[q.id]?.answers),
    );
    if (!same) return 'changed';
    return saved.receipt.status === 'accepted' ? 'accepted' : 'recorded';
  }
  const pending = pendingQuestions(snapshot).some(
    (item) => requestKey(item) === requestKey(request),
  );
  return pending ? 'pending' : 'changed';
}

// Refresh before every explicit send. A status check can never submit an answer.
export async function answerRequest(
  api: Pick<Runtime, 'snapshot' | 'respondUserInput'>,
  conversationId: string,
  request: QuestionRequest,
  answers: RuntimeUserInputAnswers,
  action: 'send' | 'check',
  current: () => boolean,
): Promise<AnswerState> {
  const snapshot = await api.snapshot(conversationId).catch(() => null);
  if (!current()) return 'cancelled';
  if (!snapshot) return 'verifyFailed';
  const state = inspect(snapshot, conversationId, request, answers);
  if (state !== 'pending' || action === 'check') return state;
  const result = await api
    .respondUserInput(conversationId, request.runId, request.id, answers)
    .catch(() => null);
  if (!current()) return 'cancelled';
  if (!result) return 'uncertain';
  const receipt = inspect(result, conversationId, request, answers);
  return receipt === 'accepted' || receipt === 'recorded' ? receipt : 'uncertain';
}
