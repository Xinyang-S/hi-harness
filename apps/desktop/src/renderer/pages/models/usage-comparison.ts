import type {
  ModelUsageGroup,
  ModelUsageQuery,
  ModelUsageReport,
  ModelUsageTotals,
} from '@hi-harness/contracts';
import { sumUsageTotals } from '@hi-harness/model-usage/totals';

export const dimensions = ['scenario', 'model', 'session'] as const;
export const metrics = ['totalTokens', 'inputTokens', 'outputTokens', 'calls'] as const;
export type Dimension = (typeof dimensions)[number];
export type Metric = (typeof metrics)[number];
const dayMs = 86_400_000;

/** Move calendar dates, retaining the exact source and fixed offset used by the current report. */
export function previousUsageQuery(query: ModelUsageQuery): ModelUsageQuery | undefined {
  const first = Date.parse(query.startDate);
  const span = Date.parse(query.endDate) - first + dayMs;
  if (
    !Number.isFinite(span) ||
    span < dayMs ||
    span > 366 * dayMs ||
    first - span < Date.parse('0000-01-01')
  )
    return undefined;
  return {
    ...query,
    startDate: new Date(first - span).toISOString().slice(0, 10),
    endDate: new Date(first - dayMs).toISOString().slice(0, 10),
  };
}

export function periodIsOpen(query: ModelUsageQuery, now = Date.now()) {
  return now < Date.parse(query.endDate) + dayMs - query.utcOffsetMinutes * 60_000;
}

function measure(totals: ModelUsageTotals | undefined, metric: Metric) {
  if (!totals?.calls) return undefined;
  const value = totals[metric];
  return {
    value,
    partial: metric !== 'calls' && (value === null || totals.usageCalls !== totals.calls),
    records: totals.calls,
    reported: totals.usageCalls,
  };
}

export function compareTotals(
  now: ModelUsageTotals | undefined,
  before: ModelUsageTotals | undefined,
  metric: Metric,
) {
  const current = measure(now, metric);
  const previous = measure(before, metric);
  // A missing receipt or a period without observations does not establish a zero baseline.
  const delta =
    current?.value != null && previous?.value != null && !current.partial && !previous.partial
      ? current.value - previous.value
      : null;
  const relative = delta !== null && previous?.value ? delta / previous.value : null;
  return { current, previous, delta, relative };
}

function groupKey(group: ModelUsageGroup, dimension: Dimension) {
  switch (dimension) {
    case 'model':
      return JSON.stringify([group.provider, group.model]);
    case 'session':
      return JSON.stringify([group.scenario, group.sessionId]);
    case 'scenario':
      return group.scenario;
  }
}

function aggregate(groups: ModelUsageGroup[], dimension: Dimension) {
  const grouped = new Map<string, { group: ModelUsageGroup; parts: ModelUsageTotals[] }>();
  for (const group of groups) {
    const key = groupKey(group, dimension);
    const entry = grouped.get(key) ?? { group, parts: [] };
    entry.parts.push(group.totals);
    grouped.set(key, entry);
  }
  return grouped;
}

export function usageChanges(
  current: ModelUsageReport,
  previous: ModelUsageReport,
  dimension: Dimension,
  metric: Metric,
) {
  const now = aggregate(current.groups, dimension);
  const before = aggregate(previous.groups, dimension);
  return [...new Set([...now.keys(), ...before.keys()])]
    .map((key) => {
      const a = now.get(key);
      const b = before.get(key);
      const values = compareTotals(
        a && sumUsageTotals(a.parts),
        b && sumUsageTotals(b.parts),
        metric,
      );
      return { key, group: (a ?? b)!.group, ...values };
    })
    .sort((a, b) => {
      // Compare complete pairs first. One-sided records follow in descending order of observed usage.
      if ((a.delta === null) !== (b.delta === null)) return a.delta === null ? 1 : -1;
      if (a.delta !== null && b.delta !== null) return Math.abs(b.delta) - Math.abs(a.delta);
      return (
        Math.max(b.current?.value ?? 0, b.previous?.value ?? 0) -
        Math.max(a.current?.value ?? 0, a.previous?.value ?? 0)
      );
    });
}
