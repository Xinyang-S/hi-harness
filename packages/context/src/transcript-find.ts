import { createHash } from 'node:crypto';
import {
  ApplicationError,
  type TranscriptFindInput,
  type TranscriptFindResult,
  type SessionReferenceProvider,
} from '@hi-harness/contracts';

// Read the same attribution-filtered text as a native reference without preparing an attachment.
export async function findTranscript(
  input: TranscriptFindInput,
  provider: () => Promise<SessionReferenceProvider>,
): Promise<TranscriptFindResult> {
  async function authorized() {
    const source = await provider();
    if (!source.transcriptSearch || (source.isAvailable && !(await source.isAvailable())))
      throw new ApplicationError('not_found', 'Transcript unavailable');
    return source;
  }
  const source = await authorized();
  const item = await source.read({ id: input.id });
  if (item.id !== input.id) throw new ApplicationError('not_found', 'Transcript unavailable');
  if (Buffer.byteLength(item.content, 'utf8') > 16_777_216)
    throw new ApplicationError('invalid_request', 'Transcript exceeds 16 MiB');
  // A reader can outlive an account change or a revoked profile.
  await authorized();
  const { query, focus } = input;
  const text = item.content;
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const occurrence = focus?.occurrence ?? 1;
  let found: RegExpExecArray | undefined;
  let count = 0;
  while (count <= 100) {
    const value = pattern.exec(text);
    if (!value) break;
    count++;
    if (count === occurrence) found = value;
  }
  if (!focus && !found) return { kind: 'absent' };
  const revision = createHash('sha256')
    .update(JSON.stringify([source.id, item.id, query]))
    .update(text)
    .digest('hex');
  if (!found || (focus && focus.revision !== revision))
    throw new ApplicationError('conflict', 'Transcript changed');
  const radius = focus ? 2500 : 80;
  let start = Math.max(0, found.index - radius);
  const tail = found.index + found[0].length;
  let end = Math.min(text.length, tail + radius);
  if (start > 0 && /[\udc00-\udfff]/.test(text[start] ?? '')) start--;
  if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1] ?? '')) end++;
  return {
    kind: 'match',
    title: item.title.slice(0, 500),
    ...(item.updatedAt && { updatedAt: item.updatedAt }),
    revision,
    occurrence,
    count: Math.min(100, count),
    more: count > 100,
    prefix: (start ? '…' : '') + text.slice(start, found.index),
    match: found[0],
    suffix: text.slice(tail, end) + (end < text.length ? '…' : ''),
  };
}
