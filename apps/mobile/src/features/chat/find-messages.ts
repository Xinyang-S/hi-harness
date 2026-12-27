import type { ChatMessage } from '@hi-harness/contracts';

interface MessageMatch {
  readonly message: ChatMessage;
  readonly start: number;
  readonly length: number;
}

/** One result per displayed message, in timeline order. Keep offsets in the original string. */
export function findMessages(
  visibleMessages: readonly ChatMessage[],
  query: string,
): MessageMatch[] {
  const term = query.trim();
  if (!term) return [];
  const literal = new RegExp(term.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'), 'iu');
  const matches: MessageMatch[] = [];
  for (const message of visibleMessages) {
    const hit = literal.exec(message.text);
    if (hit) matches.push({ message, start: hit.index, length: hit[0].length });
  }
  return matches;
}

/** Prefer the newest match, but keep the same message as pages arrive at either end. */
export function matchIndex(matches: readonly MessageMatch[], selectedId: string | null) {
  const index = matches.findIndex(({ message }) => message.id === selectedId);
  return index < 0 ? matches.length - 1 : index;
}

export function matchExcerpt({ message: { text }, start, length }: MessageMatch) {
  let from = Math.max(0, start - 16);
  let to = Math.min(text.length, start + length + 36);
  // Leave both halves of an emoji on the same side of either cut.
  if (from && /[\uDC00-\uDFFF]/.test(text.charAt(from))) from--;
  if (/[\uDC00-\uDFFF]/.test(text.charAt(to))) to++;
  const slice = (left: number, right: number) => text.slice(left, right).replace(/\s+/g, ' ');
  return {
    before: (from ? '…' : '') + slice(from, start),
    hit: slice(start, start + length),
    after: slice(start + length, to) + (to < text.length ? '…' : ''),
  };
}
