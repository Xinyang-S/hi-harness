import type { SessionReferenceItem, SessionReferenceSource } from '@hi-harness/contracts';
import type { ReadSessions } from './session-reference-pages.js';

export const timelineSourceLimit = 8;
export const timelineRowLimit = 150;
const pageLimit = 20;

export type TimelinePage = {
  source: SessionReferenceSource;
  rows: SessionReferenceItem[];
  cursors: string[];
  state: 'more' | 'complete' | 'limited' | 'failed';
};
export type TimelineEntry = {
  key: string;
  source: SessionReferenceSource;
  item: SessionReferenceItem;
  at: number;
  day: string;
};
export function timelineSourceNames(sources: readonly SessionReferenceSource[]) {
  const names = new Map<string, string>();
  const labels = new Map<string, number>();
  for (const source of sources) labels.set(source.label, (labels.get(source.label) ?? 0) + 1);
  for (const source of sources)
    names.set(
      source.id,
      labels.get(source.label) === 1
        ? source.label
        : source.label + ' · ' + (source.profileId || source.id),
    );
  return names;
}

// Only the source receives its cursor. Project, title and local date filters stay on this device.
export async function timelinePage(
  source: SessionReferenceSource,
  read: ReadSessions,
  previous?: TimelinePage,
): Promise<TimelinePage> {
  if (previous && previous.source.id !== source.id) throw new Error('timeline_source_changed');
  if (previous && (previous.state === 'complete' || previous.state === 'limited')) return previous;
  const cursor = previous?.cursors.at(-1);
  try {
    const page = await read({ sourceId: source.id, query: '', ...(cursor && { cursor }) });
    const rows = new Map(previous?.rows.map((item) => [item.id, item]));
    let overflow = false;
    for (const item of page.items) {
      if (rows.size >= timelineRowLimit && !rows.has(item.id)) {
        overflow = true;
        break;
      }
      rows.set(item.id, item);
    }
    const next = page.nextCursor;
    const cursors = previous?.cursors ?? [];
    const limited =
      overflow ||
      Boolean(
        next &&
          (rows.size >= timelineRowLimit ||
            cursors.length + 1 >= pageLimit ||
            cursors.includes(next)),
      );
    return {
      source,
      rows: [...rows.values()],
      cursors: next ? [...cursors, next] : cursors,
      state: limited ? 'limited' : next ? 'more' : 'complete',
    };
  } catch {
    // Losing access mid-scan must also clear old results and selections for this source.
    return { source, rows: [], cursors: [], state: 'failed' };
  }
}

function localDay(at: number) {
  if (!Number.isFinite(at)) return '';
  const instant = new Date(at);
  return [
    instant.getFullYear(),
    String(instant.getMonth() + 1).padStart(2, '0'),
    String(instant.getDate()).padStart(2, '0'),
  ].join('-');
}
export function timelineEntries(pages: readonly TimelinePage[]) {
  return pages
    .flatMap(({ source, rows }) =>
      rows.map((item) => {
        const at = item.updatedAt ? Date.parse(item.updatedAt) : NaN;
        return { key: JSON.stringify([source.id, item.id]), source, item, at, day: localDay(at) };
      }),
    )
    .sort(
      (a, b) =>
        (Number.isFinite(b.at) ? b.at : -Infinity) - (Number.isFinite(a.at) ? a.at : -Infinity) ||
        a.key.localeCompare(b.key),
    );
}

export function timelineProject(item: SessionReferenceItem) {
  const project = item.project;
  if (!project) return '';
  return /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(project.id) && project.id !== project.name
    ? project.name + ' · ' + project.id
    : project.name;
}
export function filterTimeline(
  entries: readonly TimelineEntry[],
  query: string,
  start: string,
  end: string,
) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  return entries.filter(({ item, day }) => {
    if ((start || end) && (!day || day < start || (end && day > end))) return false;
    const text = (item.title + ' ' + timelineProject(item)).toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
