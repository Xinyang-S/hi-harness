import { parseArgs } from 'node:util';
import type {
  ChatSnapshot,
  RuntimeUserInputAnswers,
  RuntimeUserInputRequest,
} from '@hi-harness/contracts';
import type { createChatClient } from './chat.js';
import { GatewayClientError } from './client.js';

type Client = Pick<ReturnType<typeof createChatClient>, 'get' | 'respondUserInput'>;
type Pending = RuntimeUserInputRequest & { runId: string };
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(id) && id !== '.' && id !== '..';

function options(command: 'questions' | 'answer', args: string[]) {
  const string = { type: 'string', multiple: true } as const;
  const flag = { type: 'boolean', multiple: true } as const;
  let values;
  try {
    values = parseArgs({
      args,
      options: {
        conversation: string,
        run: string,
        request: string,
        'answers-stdin': flag,
        skip: flag,
      },
    }).values;
  } catch {
    throw new Error('Invalid question options. Run hh --help for usage.');
  }
  const conversationId = values.conversation?.[0];
  if (values.conversation?.length !== 1 || !validId(conversationId))
    throw new Error('Provide one --conversation ID.');
  if (command === 'questions') {
    if (Object.keys(values).length !== 1)
      throw new Error('Usage: hh chat questions --conversation ID');
    return { conversationId };
  }
  const runId = values.run?.[0];
  const requestId = values.request?.[0];
  if (
    values.run?.length !== 1 ||
    values.request?.length !== 1 ||
    !validId(runId) ||
    !validId(requestId)
  )
    throw new Error('Provide one --run ID and one --request ID from hh chat questions.');
  if ((values.skip?.length ?? 0) + (values['answers-stdin']?.length ?? 0) !== 1)
    throw new Error('Choose exactly one of --answers-stdin and --skip.');
  return { conversationId, runId, requestId, skip: Boolean(values.skip) };
}

async function readAnswers(input: AsyncIterable<Uint8Array>) {
  try {
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for await (const chunk of input) {
      bytes += chunk.byteLength;
      if (bytes > 256 * 1024) throw new Error();
      chunks.push(chunk);
    }
    const data: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    );
    if (!Array.isArray(data) || !data.length) throw new Error();
    const values = new Map<string, { answers: string[] }>();
    for (const row of data) {
      if (
        !row ||
        typeof row !== 'object' ||
        Array.isArray(row) ||
        Object.keys(row).length !== 2 ||
        typeof row.id !== 'string' ||
        !row.id.trim() ||
        values.has(row.id)
      )
        throw new Error();
      if (row.skip === true) values.set(row.id, { answers: [] });
      else if (typeof row.answer === 'string' && row.answer.trim() && row.answer.length <= 32000)
        values.set(row.id, { answers: [row.answer] });
      else throw new Error();
    }
    return Object.fromEntries(values);
  } catch {
    // JSON parser errors can include part of a private answer.
    throw new Error(
      'Expected a UTF-8 JSON array up to 256 KiB with one id and answer or skip=true per question.',
    );
  }
}

function questionView(request: Pending) {
  if (
    !validId(request.runId) ||
    !validId(request.id) ||
    !Array.isArray(request.questions) ||
    !request.questions.length
  )
    throw new Error();
  const seen = new Set<string>();
  const text = (s: string) => {
    if (typeof s !== 'string') throw new Error();
    return s;
  };
  const questions = request.questions.map(({ id, header, question, options }) => {
    if (!text(id).trim() || seen.has(id) || !text(question).trim()) throw new Error();
    seen.add(id);
    return {
      id,
      header: text(header),
      question,
      options:
        options?.map(({ label, description }) => ({
          label: text(label),
          description: text(description),
        })) ?? [],
    };
  });
  return { runId: request.runId, requestId: request.id, questions };
}

// Escape additional terminal and bidi controls without changing parsed JSON.
function result(value: unknown, ok = true) {
  return {
    ok,
    output: JSON.stringify(value).replace(
      /[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
      (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
    ),
  };
}

function matches(saved: RuntimeUserInputAnswers, supplied: RuntimeUserInputAnswers | undefined) {
  const ids = Object.keys(saved);
  return (
    ids.length > 0 &&
    (!supplied || ids.length === Object.keys(supplied).length) &&
    ids.every((id) => {
      if (supplied && !Object.hasOwn(supplied, id)) return false;
      const expected = supplied?.[id]?.answers ?? [];
      const actual = saved[id]?.answers;
      return (
        Array.isArray(actual) && actual.length === expected.length && actual[0] === expected[0]
      );
    })
  );
}

export async function questionCommand(
  command: 'questions' | 'answer',
  args: string[],
  connect: () => Client,
  input: AsyncIterable<Uint8Array> = process.stdin,
) {
  const { conversationId, runId, requestId, skip } = options(command, args);
  const supplied = runId && !skip ? await readAnswers(input) : undefined;
  const client = connect();
  const read = () => client.get(conversationId, 200, { paged: true, source: 'conversation' });
  let snapshot: ChatSnapshot;
  let requests;
  try {
    snapshot = await read();
    if (
      snapshot.conversationId !== conversationId ||
      !Array.isArray(snapshot.userInputRequests) ||
      !Array.isArray(snapshot.messages)
    )
      throw new Error();
    requests = snapshot.userInputRequests.map(questionView);
  } catch {
    throw new Error(
      'Could not read current questions. Check the conversation, account and Runtime connection.',
    );
  }
  if (!runId || !requestId) return result({ conversationId, requests });
  const target = { conversationId, runId, requestId };
  const pending = requests.filter((r) => r.runId === runId && r.requestId === requestId);
  const ids = pending.length === 1 ? pending[0]!.questions.map((question) => question.id) : [];
  const expected =
    supplied ??
    (ids.length ? Object.fromEntries(ids.map((id) => [id, { answers: [] }])) : undefined);
  function receipt(view: ChatSnapshot) {
    if (view.conversationId !== conversationId || !Array.isArray(view.messages)) return;
    const replies = view.messages.filter(
      (m) =>
        m?.role === 'user' &&
        !m.origin &&
        m.userInputReply?.runId === runId &&
        m.userInputReply?.requestId === requestId,
    );
    if (!replies.length) return;
    const reply = replies[0]?.userInputReply;
    if (replies.length !== 1 || !reply?.answers || !matches(reply.answers, expected))
      return result({ ...target, status: 'conflict' }, false);
    const status = reply.receipt?.status;
    if (status === 'accepted' || status === 'unknown' || status === 'not_supported')
      return result({ ...target, status }, status === 'accepted');
    return result({ ...target, status: 'unconfirmed' }, false);
  }
  const previous = receipt(snapshot);
  if (previous) return previous;
  if (!ids.length || !expected) return result({ ...target, status: 'not_pending' }, false);
  const answers = expected;
  if (Object.keys(answers).length !== ids.length || !ids.every((id) => Object.hasOwn(answers, id)))
    throw new Error('Provide one answer or explicit skip for every question ID in the request.');
  try {
    const updated = await client.respondUserInput(conversationId, runId, requestId, answers);
    const confirmation = receipt(updated);
    if (confirmation) return confirmation;
  } catch (error) {
    if (error instanceof GatewayClientError && [400, 401, 403, 404].includes(error.status))
      throw new Error(
        'Answer rejected (HTTP ' + error.status + '). Check the target, account and answers.',
      );
  }
  // A transport failure can occur after the service has stored the answer.
  // Reconcile once by reading the same conversation. Never resubmit automatically.
  const latest = await read().catch(() => undefined);
  return (latest && receipt(latest)) ?? result({ ...target, status: 'unconfirmed' }, false);
}
