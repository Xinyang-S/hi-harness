import type { createChatClient } from '@hi-harness/client-sdk';
import type { ConversationRun } from '@hi-harness/contracts';

type Client = Pick<ReturnType<typeof createChatClient>, 'get' | 'run'>;
export const runLimit = 4;
const pathLimit = 120;

export interface Edit {
  path: string;
  count: number;
  at: string;
}

export interface History {
  edits: Edit[];
  runs: number;
  excluded: number;
  unavailable: number;
  limited: boolean;
}

function pathsOf(value: string | undefined): string[] | undefined {
  if (!value || value.length > 16_000) return;
  try {
    const paths: unknown = JSON.parse(value);
    if (
      Array.isArray(paths) &&
      paths.length &&
      paths.every(
        (path) =>
          typeof path === 'string' &&
          path.trim() &&
          path.length <= 1024 &&
          !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(path),
      )
    )
      return paths;
  } catch {
    // Trace arguments may have been clipped before persistence. Never guess a partial path.
  }
  return;
}

// Only pair structured Codex fileChange records within one run. Shell commands,
// patch bodies and assistant text cannot substantiate a completed file edit.
export function collectEdits(detail: ConversationRun, history: History) {
  const calls = new Map<string, string[] | undefined>();
  const results = new Map<string, boolean>();
  for (const message of detail.messages) {
    for (const part of message.content) {
      if (part.type === 'text' || part.name !== 'fileChange' || !part.callId) continue;
      if (part.type === 'tool_call' && message.role === 'assistant') {
        calls.set(
          part.callId,
          calls.has(part.callId) || results.has(part.callId) ? undefined : pathsOf(part.arguments),
        );
      } else if (part.type === 'tool_result' && message.role === 'tool') {
        results.set(part.callId, !results.has(part.callId) && part.isError === false);
      }
    }
  }
  for (const id of new Set([...calls.keys(), ...results.keys()])) {
    const paths = calls.get(id);
    if (!paths || !results.get(id)) {
      history.excluded++;
      continue;
    }
    for (const path of new Set(paths)) {
      const prior = history.edits.find((edit) => edit.path === path);
      if (prior) {
        prior.count++;
        if (prior.at < detail.startedAt) prior.at = detail.startedAt;
      } else if (history.edits.length < pathLimit)
        history.edits.push({ path, count: 1, at: detail.startedAt });
      else history.limited = true;
    }
  }
  history.runs++;
}

export async function readEdits(
  client: Client,
  id: string,
  current: () => boolean,
): Promise<History> {
  const result: History = { edits: [], runs: 0, excluded: 0, unavailable: 0, limited: false };
  if (!current()) throw Error('stale');
  const chat = await client.get(id, 60);
  if (!current() || chat.conversationId !== id || chat.purpose !== 'history')
    throw Error('unavailable');
  const ids = new Set(
    chat.sessions
      ?.filter((session) => session.kind === 'codex')
      .map((session) => session.sessionId),
  );
  const candidates = (chat.runs ?? [])
    .filter((run) => ids.has(run.sessionId))
    .slice(-runLimit)
    .reverse();
  for (const run of candidates) {
    if (!current()) throw Error('stale');
    let detail: ConversationRun;
    try {
      detail = await client.run(id, run.runId);
    } catch {
      result.unavailable++;
      continue;
    }
    if (!current()) throw Error('stale');
    if (
      detail.conversationId !== id ||
      detail.sessionId !== run.sessionId ||
      detail.runId !== run.runId
    ) {
      result.unavailable++;
      continue;
    }
    collectEdits(detail, result);
  }
  return result;
}

interface Group {
  key: string;
  left: Edit[];
  right: Edit[];
}

function nameOnly(path: string) {
  const normalized = /^(?:[a-z]:[\\/]|\\\\)/i.test(path) ? path.replaceAll('\\', '/') : path;
  return normalized.slice(normalized.lastIndexOf('/') + 1) || path;
}

export function compareEdits(left: History, right: History, byName: boolean) {
  const groups = new Map<string, Group>();
  for (const side of ['left', 'right'] as const) {
    for (const edit of (side === 'left' ? left : right).edits) {
      const key = byName ? nameOnly(edit.path) : edit.path;
      const group = groups.get(key) ?? { key, left: [] as Edit[], right: [] as Edit[] };
      group[side].push(edit);
      groups.set(key, group);
    }
  }
  const common = (group: Group) => Boolean(group.left.length && group.right.length);
  return [...groups.values()].sort(
    (a, b) => Number(common(b)) - Number(common(a)) || a.key.localeCompare(b.key),
  );
}
