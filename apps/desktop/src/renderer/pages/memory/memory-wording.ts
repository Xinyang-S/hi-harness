import type { MemoryEntry } from '@hi-harness/client-sdk';

export type EarlierWording = NonNullable<MemoryEntry['changes']>[number];
type Wording = Pick<MemoryEntry, 'title' | 'content'>;
type Current = Wording & Pick<MemoryEntry, 'memoryId' | 'revision'>;
export type WordingDraft = Current & { at: string };

export function reviewWording(current: Current, earlier: EarlierWording) {
  const { previousTitle: title, previousContent: content, previousContentComplete } = earlier;
  // Manual edits used to store only a 1,200-unit prefix. Older automatic
  // preference updates may have retained longer, complete text.
  if (
    previousContentComplete === false ||
    (previousContentComplete === undefined && content.length === 1200)
  )
    return { state: 'preview' } as const;
  if (!title.trim() || title.length > 300 || !content.trim() || content.length > 12000)
    return { state: 'invalid' } as const;
  if (title === current.title && content === current.content) return { state: 'same' } as const;
  const draft: WordingDraft = {
    memoryId: current.memoryId,
    revision: current.revision,
    at: earlier.at,
    title,
    content,
  };
  return { state: 'available', draft } as const;
}

/** A restore is a new wording edit against the reviewed revision. */
export function wordingPatch(current: Current, reviewed: WordingDraft, form: Wording) {
  if (current.memoryId !== reviewed.memoryId || current.revision !== reviewed.revision)
    throw new Error('conflict');
  return {
    ...(form.title !== current.title && { title: form.title }),
    ...(form.content !== current.content && { content: form.content }),
  };
}

/** Highlight one changed region, from the first difference to the last.
 * Work in code points so a common surrogate cannot split an emoji. */
export function changedRegion(current: string, earlier: string) {
  const a = Array.from(current);
  const b = Array.from(earlier);
  let start = 0;
  let end = 0;
  const limit = Math.min(a.length, b.length);
  while (start < limit && a[start] === b[start]) start++;
  while (start + end < limit && a[a.length - end - 1] === b[b.length - end - 1]) end++;
  return {
    prefix: a.slice(0, start).join(''),
    current: a.slice(start, a.length - end).join(''),
    earlier: b.slice(start, b.length - end).join(''),
    suffix: a.slice(a.length - end).join(''),
  };
}
