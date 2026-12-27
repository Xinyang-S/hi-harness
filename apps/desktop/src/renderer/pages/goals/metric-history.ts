import type { GoalMetricPage, GoalUpdateV2Detail, ProgressCard } from '@hi-harness/contracts';

export interface MetricHistory {
  reports: GoalMetricPage['reports'];
  examined: number;
  pages: number;
  cursor?: string;
}

export const maxMetricPages = 4;
export type MetricAnchor = Pick<GoalUpdateV2Detail, 'updateId' | 'goalId' | 'taskId'> & {
  card: ProgressCard;
};
const safeId = /^[A-Za-z0-9_-]{1,128}$/;
const field = (text: string, max: number) =>
  typeof text === 'string' && !!text.trim() && text.length <= max;

export function appendMetrics(
  anchor: MetricAnchor,
  previous: MetricHistory | undefined,
  page: GoalMetricPage,
): MetricHistory {
  if (
    page.updateId !== anchor.updateId ||
    page.goalId !== anchor.goalId ||
    page.taskId !== anchor.taskId ||
    page.cardTitle !== anchor.card.title ||
    !Number.isSafeInteger(page.examined) ||
    page.examined < 0 ||
    page.examined > 30 ||
    !Array.isArray(page.reports) ||
    page.reports.length > page.examined ||
    (page.nextCursor !== undefined &&
      (!/^[a-zA-Z0-9_-]{1,512}$/.test(page.nextCursor) ||
        !page.examined ||
        page.nextCursor === previous?.cursor)) ||
    (previous && (!previous.cursor || previous.pages >= maxMetricPages))
  )
    throw new Error('Unexpected metric page');
  const reports = [...(previous?.reports ?? [])];
  const seen = new Set(reports.map((report) => report.updateId));
  for (const report of page.reports) {
    if (
      !safeId.test(report.updateId) ||
      !Number.isSafeInteger(report.seq) ||
      report.seq < 1 ||
      !Number.isFinite(Date.parse(report.publishedAt)) ||
      !field(report.title, 64000) ||
      !Array.isArray(report.metrics) ||
      report.metrics.length < 1 ||
      report.metrics.length > 4 ||
      !report.metrics.every(
        (metric) =>
          field(metric.label, 200) &&
          field(metric.value, 100) &&
          typeof metric.target === 'string' &&
          metric.target.length <= 200 &&
          typeof metric.note === 'string' &&
          metric.note.length <= 300,
      )
    )
      throw new Error('Invalid metric report');
    if (!seen.has(report.updateId)) reports.push(report);
    seen.add(report.updateId);
  }
  reports.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || b.seq - a.seq);
  return {
    reports,
    examined: (previous?.examined ?? 0) + page.examined,
    pages: (previous?.pages ?? 0) + 1,
    ...(page.nextCursor && { cursor: page.nextCursor }),
  };
}

// Keep decimal differences exact. Only use floating point for drawing the bars.
function measure(value: string) {
  const match =
    /^(-?)(0|[1-9]\d{0,11})(?:\.(\d{1,6}))?(?: ?(%|ms|s|min|h|B|KB|MB|GB|KiB|MiB|GiB|次|个|条|件|秒|分钟|小时))?$/.exec(
      value.trim(),
    );
  if (!match) return;
  return {
    unit: match[4] ?? '',
    amount: BigInt(match[1]! + match[2]! + (match[3] ?? '').padEnd(6, '0')),
  };
}
function difference(delta: bigint) {
  const digits = (delta < 0n ? -delta : delta).toString().padStart(7, '0');
  const fraction = digits.slice(-6).replace(/0+$/, '');
  return (
    (delta === 0n ? '' : delta < 0n ? '-' : '+') +
    digits.slice(0, -6) +
    (fraction ? '.' + fraction : '')
  );
}

export function metricLabels(card: ProgressCard) {
  return card.metrics
    .filter((item) => card.metrics.filter((other) => other.label === item.label).length === 1)
    .map((item) => item.label);
}

export function metricSeries(history: MetricHistory, label: string) {
  const rows = history.reports.flatMap((report) => {
    const matches = report.metrics.filter((m) => m.label === label);
    return matches.length === 1 ? [{ report, metric: matches[0]! }] : [];
  });
  const measures = rows.map((row) => measure(row.metric.value));
  const first = measures[0];
  if (!first || measures.length < 2 || !measures.every((m) => m?.unit === first.unit))
    return { rows };
  const amounts = measures.map((m) => m!.amount);
  const lower = amounts.reduce((a, b) => (a < b ? a : b), 0n);
  const upper = amounts.reduce((a, b) => (a > b ? a : b), 0n);
  const span = Number(upper - lower) || 1;
  const bars = amounts.map((value) => ({
    start: (Number((value < 0n ? value : 0n) - lower) / span) * 100,
    width: (Math.abs(Number(value)) / span) * 100,
  }));
  return {
    rows,
    chart: {
      bars,
      zero: (-Number(lower) / span) * 100,
      unit: first.unit,
      delta: difference(first.amount - amounts.at(-1)!),
    },
  };
}
