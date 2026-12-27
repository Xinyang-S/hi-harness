import type {
  SessionReferenceSource,
  SessionReferenceItem,
  TranscriptFindInput,
  TranscriptFindResult,
} from '@hi-harness/contracts';
import type { ReadSessions } from './session-reference-pages.js';

export type TranscriptHit = {
  source: SessionReferenceSource;
  item: SessionReferenceItem;
  result: Extract<TranscriptFindResult, { kind: 'match' }>;
};
export type ScanProgress = {
  examined: number;
  skipped: number;
  failed: number;
  hits: TranscriptHit[];
  more: boolean;
};
type Reader = {
  source: SessionReferenceSource;
  cursor?: string;
  cursors: Set<string>;
  complete: boolean;
  items: SessionReferenceItem[];
};

export const resultLimit = 100;
export function transcriptScan(
  sources: readonly SessionReferenceSource[],
  query: string,
  project: string,
  list: ReadSessions,
  find: (input: TranscriptFindInput, signal: AbortSignal) => Promise<TranscriptFindResult>,
) {
  const queue: Reader[] = sources
    .filter((src) => src.transcriptSearch)
    .map((source) => ({ source, cursors: new Set(), complete: false, items: [] }));
  const visited = new Set<string>();
  const filter = project.trim().toLowerCase();
  let examined = 0,
    skipped = 0,
    failed = 0;
  const hits: TranscriptHit[] = [];
  const progress = (): ScanProgress => ({
    examined,
    skipped,
    failed,
    hits: hits.slice(),
    more: !!queue.length && hits.length < resultLimit,
  });

  // Interleave readers so a busy profile does not hide the others. Cap sparse metadata walks too.
  async function next(signal: AbortSignal, notify: (snapshot: ScanProgress) => void) {
    let reads = 0,
      pages = 0,
      inspected = 0;
    while (
      queue.length &&
      reads < 10 &&
      pages < 10 &&
      inspected < 100 &&
      hits.length < resultLimit
    ) {
      signal.throwIfAborted();
      const reader = queue[0]!;
      const { source } = reader;
      if (!reader.items.length && !reader.complete) {
        pages++;
        try {
          const page = await list({
            sourceId: source.id,
            query: '',
            ...(reader.cursor && { cursor: reader.cursor }),
          });
          signal.throwIfAborted();
          reader.items = [...page.items];
          if (!page.nextCursor) reader.complete = true;
          else if (reader.cursors.has(page.nextCursor)) {
            reader.complete = true;
            failed++;
          } else {
            reader.cursor = page.nextCursor;
            reader.cursors.add(page.nextCursor);
          }
        } catch {
          signal.throwIfAborted();
          reader.complete = true;
          failed++;
        }
      }
      const item = reader.items[0];
      if (item) {
        inspected++;
        const key = JSON.stringify([source.id, item.id]);
        if (!visited.has(key)) {
          if (
            filter &&
            ![item.project?.name, item.project?.id].some((s) => s?.toLowerCase().includes(filter))
          )
            skipped++;
          else {
            reads++;
            try {
              const result = await find({ sourceId: source.id, id: item.id, query }, signal);
              signal.throwIfAborted();
              examined++;
              if (result.kind === 'match') hits.push({ source, item, result });
            } catch {
              signal.throwIfAborted();
              failed++;
            }
          }
          visited.add(key);
        }
        reader.items.shift();
      }
      queue.shift();
      if (reader.items.length || !reader.complete) queue.push(reader);
      notify(progress());
    }
  }
  return { progress, next };
}
