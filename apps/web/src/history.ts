import type { ChatHistoryWindow } from '@hi-harness/contracts';
import { extractMedia, type Snapshot } from './runtime.js';

type Row = { id: string; role: 'user' | 'assistant'; text: string; createdAt?: string };
export type History = {
  id: string;
  rows: Row[];
  seen: Set<string>;
  next: ChatHistoryWindow | undefined;
  stalled: boolean;
};

// Sequence numbers include hidden rows. Only the Gateway knows when to continue
// with a native transcript, and each read must use exactly one cursor.
function earlier(page: Snapshot): ChatHistoryWindow | undefined {
  if (!page.hasEarlier) return;
  if (page.nativeWindow?.next)
    return { paged: true, source: 'native', nativeCursor: page.nativeWindow.next };
  if (page.messageWindow) {
    const { firstSeq } = page.messageWindow;
    if (firstSeq === 1) return { paged: true, source: 'native' };
    if (firstSeq > 1) return { paged: true, source: 'conversation', beforeSeq: firstSeq };
    return;
  }
  const first = page.messages[0]?.id;
  if (first) return { paged: true, beforeMessageId: first };
}

// Newest first keeps scroll position and existing results stable on append.
// Retain only display text and paging metadata, never historic run state.
export function readHistory(page: Snapshot, prev?: History): History {
  if (prev && page.conversationId !== prev.id) throw new Error('history_conversation_changed');
  const rows = prev?.rows.slice() ?? [];
  const ids = new Set(rows.map((row) => row.id));
  for (const message of page.messages.slice().reverse()) {
    const { id, role, createdAt } = message;
    if (ids.has(id)) continue;
    ids.add(id);
    const { text, items } = extractMedia(message);
    const body = [text, ...items.map((item) => item.name)].filter(Boolean).join('\n');
    if (body.trim()) rows.push({ id, role, text: body, createdAt });
  }
  const next = earlier(page);
  const seen = new Set(prev?.seen);
  const stalled = Boolean(page.hasEarlier && (!next || seen.has(JSON.stringify(next))));
  if (next) seen.add(JSON.stringify(next));
  return { id: page.conversationId, rows, seen, next: stalled ? undefined : next, stalled };
}

export function findMessages(rows: Row[], query: string, role: string) {
  const term = query.trim();
  const literal = term ? new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu') : null;
  return rows.flatMap((row) => {
    if (role && role !== row.role) return [];
    const hit = literal?.exec(row.text);
    if (literal && !hit) return [];
    return [{ row, start: hit?.index ?? 0, length: hit?.[0].length ?? 0 }];
  });
}
