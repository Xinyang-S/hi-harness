import type { ChannelConnectionView, EventRecord, EventSearchQuery } from '@hi-harness/contracts';

export const initialFilters = { text: '', source: 'all', from: '', to: '' };
export type ActivityFilters = typeof initialFilters;

export function mergeActivityItems(
  current: readonly EventRecord[],
  page: readonly EventRecord[],
  details: readonly EventRecord[] = [],
) {
  const records = new Map([...current, ...page].map((record) => [record.eventId, record]));
  // Details may be for an older search hit outside the live timeline.
  for (const item of details) if (records.has(item.eventId)) records.set(item.eventId, item);
  return [...records.values()];
}

export function activityQuery({
  text,
  from,
  to,
  source,
}: ActivityFilters): EventSearchQuery | undefined {
  const query = text.trim();
  if (!query && source === 'all' && !from && !to) return;
  // Use local calendar boundaries, including days that are not 24 hours long.
  const start = from && new Date(from + 'T00:00:00');
  const end = to && new Date(to + 'T23:59:59.999');
  if (
    (start && !Number.isFinite(+start)) ||
    (end && !Number.isFinite(+end)) ||
    (start && end && start > end)
  )
    return;
  return {
    ...(query && { query }),
    ...(start && { from: start.toISOString() }),
    ...(end && { to: end.toISOString() }),
    ...(source.startsWith('app:') && { source: { app: source.slice(4) } }),
    ...(source.startsWith('connection:') && { source: { connectionId: source.slice(11) } }),
    limit: 25,
  };
}

export function activitySources(
  catalog: readonly ChannelConnectionView[],
  records: readonly EventRecord[],
) {
  const sources = new Map<string, string>();
  for (const item of catalog) {
    if (item.presentation.userCreated) {
      sources.set('connection:' + item.connectionId, item.identity?.name || item.presentation.name);
    } else {
      for (const source of item.presentation.sources) {
        if (source.eventApp) sources.set('app:' + source.eventApp, source.name);
      }
    }
  }
  for (const record of records) {
    const { app, detail } = record.received.event.client;
    if (
      typeof detail.connection_id === 'string' &&
      sources.has('connection:' + detail.connection_id)
    )
      continue;
    if (!sources.has('app:' + app)) {
      sources.set('app:' + app, typeof detail.app_name === 'string' ? detail.app_name : app);
    }
  }
  return Array.from(sources, ([value, label]) => ({ value, label })).sort((a, b) =>
    a.label.localeCompare(b.label),
  );
}

// SQLite lower() folds ASCII. Keep source offsets stable even for mixed scripts.
const fold = (value: string) => value.replace(/[A-Z]+/g, (text) => text.toLowerCase());

/** Only quote fields the timeline already renders. Other structured fields can also match. */
export function activityExcerpt(
  item: { title: string; text: string; sender: string },
  query: string,
) {
  if (!query) return;
  const needle = fold(query);
  for (const value of [item.text, item.title, item.sender]) {
    const index = fold(value).indexOf(needle);
    if (index < 0) continue;
    let start = Math.max(0, index - 36);
    const end = index + needle.length;
    let last = Math.min(value.length, end + 72);
    if (start && /[\uDC00-\uDFFF]/.test(value.charAt(start))) start--;
    if (last < value.length && /[\uDC00-\uDFFF]/.test(value.charAt(last))) last++;
    return {
      before: (start ? '…' : '') + value.slice(start, index),
      match: value.slice(index, end),
      after: value.slice(end, last) + (last < value.length ? '…' : ''),
    };
  }
}
