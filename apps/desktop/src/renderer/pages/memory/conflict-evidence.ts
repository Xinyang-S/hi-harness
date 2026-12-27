import type {
  MemoryConflict,
  MemoryDocument,
  MemoryFact,
  MemoryTombstone,
} from '@hi-harness/contracts';

type Source = Pick<
  MemoryDocument,
  'memoryId' | 'revision' | 'content' | 'title' | 'source' | 'status'
>;
type ReadSource = (id: string) => Promise<Source | MemoryTombstone>;

// The graph stores document-level UTF-16 offsets. Never search for a similar
// phrase in a newer revision or guess which occurrence supplied the evidence.
function verify(source: Source, fact: MemoryFact) {
  if (
    source.memoryId !== fact.memoryId ||
    source.revision !== fact.revision ||
    !fact.quotes.length ||
    !fact.quotes.every(
      ({ start, end, text }) =>
        Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) &&
        start >= 0 &&
        end > start &&
        end <= source.content.length &&
        source.content.slice(start, end) === text,
    )
  )
    return;
  return { fact, source };
}

export async function readConflictEvidence(current: Source, pair: MemoryConflict, get: ReadSource) {
  const left = verify(current, pair.left);
  if (
    !left ||
    pair.reason !== 'opposite_polarity' ||
    pair.left.polarity === 'uncertain' ||
    pair.right.polarity === 'uncertain' ||
    pair.left.polarity === pair.right.polarity
  )
    return;
  const other = pair.right.memoryId === current.memoryId ? current : await get(pair.right.memoryId);
  if (other.status === 'deleted') return;
  const right = verify(other, pair.right);
  if (right) return { left, right };
}

export type ConflictEvidence = NonNullable<Awaited<ReturnType<typeof readConflictEvidence>>>;

export function surroundingText(content: string, start: number, end: number) {
  let first = Math.max(0, start - 120);
  let last = Math.min(content.length, end + 120);
  // Keep emoji intact at preview boundaries.
  if (first && /[\uDC00-\uDFFF]/.test(content.charAt(first))) first--;
  if (last < content.length && /[\uDC00-\uDFFF]/.test(content.charAt(last))) last++;
  return {
    before: (first ? '…' : '') + content.slice(first, start),
    after: content.slice(end, last) + (last < content.length ? '…' : ''),
  };
}
