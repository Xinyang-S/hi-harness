import { parseArgs } from 'node:util';
import type { ConversationRun, ConversationRunSummary } from '@hi-harness/contracts';
import type { createChatClient } from './chat.js';
import { GatewayClientError } from './client.js';

type Reader = Pick<ReturnType<typeof createChatClient>, 'get' | 'run'>;
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,159}$/.test(value);
const validTool = (name: string) => /^[a-zA-Z_][a-zA-Z0-9_.:-]{0,127}$/.test(name);
const statuses = new Set([
  'starting',
  'running',
  'awaiting_approval',
  'succeeded',
  'failed',
  'cancelled',
  'unknown_outcome',
]);
const triggers = new Set(['human', 'event', 'session', 'platform']);
const invalid = () => new Error('The Gateway returned an inconsistent run record.');

function timestamp(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function header(run: ConversationRun | ConversationRunSummary) {
  if (!run || !validId(run.runId) || !statuses.has(run.status) || !triggers.has(run.trigger?.kind))
    throw invalid();
  return {
    runId: run.runId,
    status: run.status,
    trigger: run.trigger.kind,
    startedAt: timestamp(run.startedAt) === null ? null : run.startedAt,
    endedAt: timestamp(run.endedAt) === null ? null : run.endedAt,
  };
}

type Mark = { seq: number; time: number | null; name: string; isError?: boolean };
type Pair = { calls: number; results: number; result?: Mark };

// The conversation ledger records invocation and result separately. Match across the
// whole run before filtering or paging, including calls that completed out of order.
export function toolReceipts(run: ConversationRun) {
  const byId = new Map<string, Pair>();
  const calls: { call: Mark; pair: Pair }[] = [];
  let receipts = 0;
  let previous = -1;
  if (!Array.isArray(run.messages)) throw invalid();
  for (const message of run.messages) {
    if (
      !message ||
      !Number.isSafeInteger(message.seq) ||
      message.seq <= previous ||
      !Array.isArray(message.content)
    )
      throw invalid();
    previous = message.seq;
    for (const part of message.content) {
      if (part?.type === 'text') continue;
      if (
        (part?.type !== 'tool_call' && part?.type !== 'tool_result') ||
        typeof part.name !== 'string' ||
        !part.name ||
        typeof part.callId !== 'string' ||
        !part.callId
      )
        throw invalid();
      const pair = byId.get(part.callId) ?? { calls: 0, results: 0 };
      byId.set(part.callId, pair);
      const mark = { seq: message.seq, time: timestamp(message.createdAt), name: part.name };
      if (part.type === 'tool_call') {
        calls.push({ call: mark, pair });
        pair.calls++;
      } else {
        if (typeof part.isError !== 'boolean') throw invalid();
        pair.results++;
        receipts++;
        pair.result = { ...mark, isError: part.isError };
      }
    }
  }
  const counts = { success: 0, error: 0, noResult: 0, ambiguous: 0 };
  const steps = calls.map(({ call, pair }, index) => {
    const result = pair.result;
    const matched =
      pair.calls === 1 &&
      pair.results === 1 &&
      result &&
      result.name === call.name &&
      result.seq > call.seq
        ? result
        : undefined;
    const outcome = matched
      ? matched.isError
        ? 'error'
        : 'success'
      : pair.calls === 1 && pair.results === 0
        ? 'noResult'
        : 'ambiguous';
    counts[outcome]++;
    return {
      step: index + 1,
      tool: validTool(call.name) ? call.name : null,
      outcome,
      callSeq: call.seq,
      resultSeq: matched?.seq ?? null,
      elapsedMs:
        matched && call.time !== null && matched.time !== null && matched.time >= call.time
          ? matched.time - call.time
          : null,
    };
  });
  return {
    totals: {
      calls: steps.length,
      results: receipts,
      unmatchedResults: receipts - counts.success - counts.error,
      ...counts,
    },
    steps,
  };
}

const string = { type: 'string' } as const;
const usage = () => new Error('Invalid run arguments. See hh --help for usage.');

function options(command: 'list' | 'tools', args: string[]) {
  const result = parseArgs({
    args,
    tokens: true,
    options: {
      conversation: string,
      run: string,
      tool: string,
      'before-seq': string,
      offset: string,
      limit: string,
      'issues-only': { type: 'boolean' },
    },
  });
  const allowed =
    command === 'list'
      ? ['conversation', 'before-seq']
      : ['conversation', 'run', 'tool', 'offset', 'limit', 'issues-only'];
  const seen = new Set<string>();
  for (const token of result.tokens) {
    if (token.kind !== 'option' || seen.has(token.name) || !allowed.includes(token.name))
      throw usage();
    seen.add(token.name);
  }
  return result.values;
}

function count(
  value: string | undefined,
  defaultValue: number,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
) {
  if (value === undefined) return defaultValue;
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) throw usage();
  return n;
}

async function read<T>(get: () => Promise<T>) {
  try {
    return await get();
  } catch (error) {
    if (error instanceof GatewayClientError && Number.isInteger(error.status))
      throw new Error('Could not read the requested run history (HTTP ' + error.status + ').');
    throw new Error('Could not read run history. Check Gateway settings.');
  }
}

export async function runCommand(
  command: string | undefined,
  args: string[],
  connect: () => Reader,
) {
  if (command !== 'list' && command !== 'tools') throw usage();
  let parsed;
  try {
    parsed = options(command, args);
  } catch {
    throw usage();
  }
  const conversationId = parsed.conversation;
  if (!validId(conversationId)) throw usage();
  if (command === 'list') {
    const beforeSeq = count(parsed['before-seq'], 0, 1);
    const page = await read(() =>
      connect().get(conversationId, 100, {
        paged: true,
        source: 'conversation',
        ...(beforeSeq && { beforeSeq }),
      }),
    );
    if (!page || page.conversationId !== conversationId || !Array.isArray(page.runs))
      throw invalid();
    const ids = new Set<string>();
    const runs = page.runs.map((run) => {
      const row = header(run);
      if (
        ids.has(row.runId) ||
        ![run.toolCalls, run.failedToolCalls].every((n) => Number.isSafeInteger(n) && n >= 0)
      )
        throw invalid();
      ids.add(row.runId);
      return { ...row, toolCalls: run.toolCalls, errorResults: run.failedToolCalls };
    });
    const first = page.messageWindow?.firstSeq;
    const more = page.hasEarlier === true;
    if (
      more &&
      (first === undefined ||
        !Number.isSafeInteger(first) ||
        first <= 1 ||
        (beforeSeq && first >= beforeSeq))
    )
      throw invalid();
    return { conversationId, messageLimit: 100, runs, nextBeforeSeq: more ? first : null };
  }
  const runId = parsed.run;
  const tool = parsed.tool;
  if (!validId(runId) || (tool !== undefined && !validTool(tool))) throw usage();
  const offset = count(parsed.offset, 0, 0);
  const limit = count(parsed.limit, 40, 1, 100);
  const issuesOnly = parsed['issues-only'] ?? false;
  const run = await read(() => connect().run(conversationId, runId));
  if (!run || run.conversationId !== conversationId || run.runId !== runId) throw invalid();
  const summary = header(run);
  const { totals, steps } = toolReceipts(run);
  const filtered = steps.filter(
    (s) => (!issuesOnly || s.outcome !== 'success') && (tool === undefined || s.tool === tool),
  );
  const end = offset + limit;
  return {
    conversationId,
    ...summary,
    totals,
    ...(tool && { tool }),
    issuesOnly,
    matching: filtered.length,
    offset,
    steps: filtered.slice(offset, end),
    nextOffset: end < filtered.length ? end : null,
  };
}
