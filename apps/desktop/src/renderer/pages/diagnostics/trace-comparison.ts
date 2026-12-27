import type { DebugSpan, DebugTrace } from '@hi-harness/observability';

export const phases = {
  queue: 'conversation.queue.wait',
  context: 'conversation.context.compile',
  create: 'harness.native.session.create',
  resume: 'harness.native.session.resume',
  fork: 'harness.native.session.fork',
  accept: 'harness.dispatch.accept',
  tool: 'harness.tool',
} as const;

type Interval = { duration: number; count: number };
type Metric = keyof typeof phases | 'window' | 'firstText';
export interface TimingSummary {
  metrics: Partial<Record<Metric, Interval>>;
  tools: Map<string, Interval>;
  partial: boolean;
  errors: number;
}

function end(span: DebugSpan) {
  return span.startTime + span.duration;
}

/** Input is ordered by start time. Parallel calls in a row cover each instant once. */
function covered(spans: readonly DebugSpan[]): Interval {
  let cursor = -Infinity;
  let duration = 0;
  for (const span of spans) {
    duration += Math.max(0, end(span) - Math.max(span.startTime, cursor));
    cursor = Math.max(cursor, end(span));
  }
  return { duration, count: spans.length };
}

export function summarizeTimings(trace: DebugTrace): TimingSummary {
  const spans = trace.spans
    .filter(
      (span) => Number.isFinite(span.startTime) && Number.isFinite(end(span)) && span.duration >= 0,
    )
    .sort((a, b) => a.startTime - b.startTime);
  const ids = new Set(spans.map((span) => span.spanId));
  const partial =
    spans.length !== trace.spans.length ||
    !spans.some((span) => span.name === 'harness.run') ||
    spans.some((span) => !!span.parentId && !ids.has(span.parentId));
  const metrics: TimingSummary['metrics'] = {};
  const tools = new Map<string, DebugSpan[]>();
  const start = spans[0]?.startTime;
  if (start !== undefined) {
    let finish = start;
    let firstText = Infinity;
    for (const span of spans) {
      finish = Math.max(finish, end(span));
      if (
        span.name === 'harness.dispatch.first_text' &&
        span.attributes['hh.outcome'] === 'completed'
      )
        firstText = Math.min(firstText, end(span));
      const name = span.attributes['hh.tool.name'];
      if (span.name === phases.tool && typeof name === 'string' && name) {
        const calls = tools.get(name) ?? [];
        calls.push(span);
        tools.set(name, calls);
      }
    }
    metrics.window = { duration: finish - start, count: 1 };
    if (Number.isFinite(firstText)) metrics.firstText = { duration: firstText - start, count: 1 };
  }
  for (const phase of Object.keys(phases) as (keyof typeof phases)[]) {
    const calls = spans.filter(
      (span) =>
        span.name === phases[phase] &&
        (phase !== 'accept' || span.attributes['hh.outcome'] === 'completed'),
    );
    if (calls.length) metrics[phase] = covered(calls);
  }
  return {
    metrics,
    partial,
    tools: new Map(Array.from(tools, ([name, calls]) => [name, covered(calls)])),
    errors: spans.filter((span) => span.status === 2).length,
  };
}

export function compareIntervals(base?: Interval, next?: Interval) {
  return {
    base,
    next,
    change: base && next ? next.duration - base.duration : undefined,
  };
}
