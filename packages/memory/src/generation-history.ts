import type { MemoryDocument } from './generation-api.js';

/** Keep the current retention limits. The reader needs to know whether the
 * saved passage can safely seed a complete replacement. */
export function recordPreviousWording(
  document: Pick<MemoryDocument, 'changes' | 'title' | 'content'>,
  at: string,
  mode: 'preview' | 'full',
) {
  const { content } = document;
  let end = mode === 'full' ? content.length : Math.min(content.length, 1200);
  if (end < content.length && /[\uD800-\uDBFF]/.test(content.charAt(end - 1))) end--;
  return [
    ...(document.changes ?? []).slice(-4),
    {
      at,
      previousTitle: document.title,
      previousContent: content.slice(0, end),
      previousContentComplete: end === content.length,
    },
  ];
}
