import type { MemoryEntry } from '@hi-harness/client-sdk';
import type { RecalledMemorySummary } from '@hi-harness/contracts';

export type RecalledDocument = RecalledMemorySummary & { memoryId: string };

export function canInspectRecall(item: RecalledMemorySummary): item is RecalledDocument {
  return (
    (item.source === 'local' || item.source === 'pa') &&
    typeof item.memoryId === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(item.memoryId) &&
    (item.path === undefined || item.path === 'local/generated:' + item.memoryId)
  );
}

// Excerpts can be centered, truncated or framed as conditional preferences.
// Matching words or timestamps cannot establish a document revision.
export function recallRevision(
  item: RecalledMemorySummary,
  entry: Pick<MemoryEntry, 'memoryId' | 'revision'>,
) {
  if (
    !canInspectRecall(item) ||
    item.memoryId !== entry.memoryId ||
    !Number.isSafeInteger(entry.revision) ||
    entry.revision <= 0
  )
    return 'unavailable';
  const saved = item.documentRevision;
  if (saved === undefined) return 'unversioned';
  if (!Number.isSafeInteger(saved) || saved <= 0 || saved > entry.revision) return 'unavailable';
  return saved === entry.revision ? 'same' : 'revised';
}
