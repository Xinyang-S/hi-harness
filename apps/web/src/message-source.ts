import type { ChatMessage, ConversationRun } from '@hi-harness/contracts';
import type { Runtime } from './runtime';

type Source = Pick<NonNullable<ChatMessage['source']>, 'conversationId' | 'runId' | 'goalId'>;
export type MessageSource = Source & { kind: 'speak' | 'goal' | 'session' };
const valid = (id?: string): id is string =>
  typeof id === 'string' && !!id.trim() && id !== '.' && id !== '..';

export function messageSource(
  message: ChatMessage,
  conversationId: string,
): MessageSource | undefined {
  const ref = message.source;
  if (message.role !== 'assistant' || !ref || !valid(ref.conversationId) || !valid(ref.runId))
    return;
  if (ref.kind === 'speak' && ref.conversationId === conversationId)
    return { kind: 'speak', conversationId, runId: ref.runId };
  if (ref.kind === 'goal' && valid(ref.goalId) && ref.conversationId !== conversationId)
    return {
      kind: 'goal',
      conversationId: ref.conversationId,
      runId: ref.runId,
      goalId: ref.goalId,
    };
}

function previous(trigger: ConversationRun['trigger'], path: readonly MessageSource[]) {
  if (trigger.kind !== 'session' || !valid(trigger.runId) || !valid(trigger.conversationId)) return;
  const { conversationId, runId } = trigger;
  if (path.some((ref) => ref.conversationId === conversationId && ref.runId === runId))
    return 'cycle' as const;
  if (path.length >= 4) return 'limit' as const;
  return { kind: 'session', conversationId, runId } as const;
}

// Give the reader a compact activity summary without copying arguments, text, or results into UI state.
function tools(run: ConversationRun) {
  const calls = new Map<string, { name: string; failed: boolean; completed: boolean }>();
  for (const message of run.messages) {
    for (const part of message.content) {
      if (part.type === 'text') continue;
      const call = calls.get(part.callId) ?? { name: part.name, failed: false, completed: false };
      if (part.type === 'tool_result') {
        call.completed = true;
        call.failed ||= part.isError;
      }
      calls.set(part.callId, call);
    }
  }
  const totals = new Map<
    string,
    { name: string; count: number; failed: number; unconfirmed: number }
  >();
  for (const call of calls.values()) {
    const group = totals.get(call.name) ?? { name: call.name, count: 0, failed: 0, unconfirmed: 0 };
    group.count++;
    if (call.failed) group.failed++;
    if (!call.completed) group.unconfirmed++;
    totals.set(call.name, group);
  }
  return { items: [...totals.values()].slice(0, 12), omitted: Math.max(0, totals.size - 12) };
}

export async function readSource(
  api: Pick<Runtime, 'conversations' | 'sourceRun'>,
  path: readonly MessageSource[],
  signal: AbortSignal,
) {
  const source = path.at(-1);
  if (!source) return;
  const chats = await api.conversations();
  if (signal.aborted) return;
  const matches = chats.filter((c) => c.conversationId === source.conversationId);
  const chat = matches[0];
  if (
    matches.length !== 1 ||
    !chat ||
    (source.kind === 'goal' && (chat.purpose !== 'goal' || chat.goalId !== source.goalId))
  )
    return;
  const run = await api.sourceRun(source.conversationId, source.runId);
  if (signal.aborted || run.runId !== source.runId || run.conversationId !== source.conversationId)
    return;
  return {
    title: chat.title,
    purpose: chat.purpose,
    trigger: run.trigger.kind,
    summary: run.trigger.kind === 'human' ? '' : run.trigger.summary.trim(),
    status: run.status,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    previous: previous(run.trigger, path),
    tools: tools(run),
  };
}
