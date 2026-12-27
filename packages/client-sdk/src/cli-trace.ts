import { parseArgs } from 'node:util';
import { runtimeKinds } from '@hi-harness/contracts';
import { GatewayClientError } from './client.js';

// Select fixed operations. Span names, IDs and attributes never become output fields.
const stages = new Map([
  ['conversation.queue.wait', 'queue-age'],
  ['conversation.prepare.history', 'history'],
  ['conversation.context.compile', 'context'],
  ['conversation.execution.submit', 'submit'],
  ['harness.native.session.create', 'create-session'],
  ['harness.native.session.resume', 'resume-session'],
  ['harness.dispatch.accept', 'accept'],
  ['harness.dispatch.first_text', 'first-text'],
  ['harness.native.run', 'run'],
  ['harness.tool', 'tool'],
]);
const dispatchStages = new Set(['history', 'context', 'submit', 'accept', 'first-text', 'run']);
const p95Minimum = 20;
const scopeFields = ['hh.tenant.id', 'hh.account.id', 'hh.agent.id', 'hh.principal.id'];

export const traceUsage =
  'hh trace summary [--harness KIND] [--stage STAGE] [--since-minutes N] [--slow-ms N]';
export const traceStageHelp = [...stages.values()].join(', ');

function options(args: string[]) {
  const text = { type: 'string', multiple: true } as const;
  const usage = new Error('Usage: ' + traceUsage + '\nStages: ' + traceStageHelp);
  const positive = (value: string | undefined, max: number) => {
    if (value === undefined) return;
    if (!/^[1-9]\d*$/.test(value) || Number(value) > max) throw usage;
    return Number(value);
  };
  try {
    const { values } = parseArgs({
      args,
      options: { harness: text, stage: text, 'since-minutes': text, 'slow-ms': text },
    });
    if (Object.values(values).some((items) => items.length !== 1)) throw usage;
    const harness = values.harness?.[0];
    const stage = values.stage?.[0];
    if (harness !== undefined && !runtimeKinds.some((kind) => kind === harness)) throw usage;
    if (stage !== undefined && ![...stages.values()].includes(stage)) throw usage;
    return {
      harness,
      stage,
      sinceMinutes: positive(values['since-minutes']?.[0], 10080),
      slowMs: positive(values['slow-ms']?.[0], 86400000),
    };
  } catch {
    // Argument parser errors can include arbitrary strings supplied on the command line.
    throw usage;
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function milliseconds(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}
function invalid(): never {
  throw new Error('Invalid Runtime trace snapshot');
}

function readTrace(trace: unknown, expectedAgent?: string) {
  if (
    !record(trace) ||
    typeof trace.traceId !== 'string' ||
    !trace.traceId ||
    !Array.isArray(trace.spans) ||
    !trace.spans.length
  )
    invalid();
  const ids = new Set<string>();
  const parents = new Set<string>();
  const owners = new Set<string>();
  const harnesses = new Set<string>();
  const samples = [];
  let reconciliation = false;
  for (const span of trace.spans) {
    if (
      !record(span) ||
      span.traceId !== trace.traceId ||
      typeof span.spanId !== 'string' ||
      !span.spanId ||
      ids.has(span.spanId) ||
      typeof span.name !== 'string' ||
      !milliseconds(span.startTime) ||
      !milliseconds(span.duration) ||
      !milliseconds(span.startTime + span.duration) ||
      (span.status !== 0 && span.status !== 1 && span.status !== 2) ||
      !record(span.attributes)
    )
      invalid();
    ids.add(span.spanId);
    if (span.parentId !== undefined) {
      if (typeof span.parentId !== 'string') invalid();
      parents.add(span.parentId);
    }
    const attributes = span.attributes;
    const owner = scopeFields.map((key) => attributes[key]);
    if (owner.some((value) => value !== undefined)) {
      if (expectedAgent && attributes['hh.agent.id'] !== expectedAgent) invalid();
      if (!owner.every((value) => typeof value === 'string' && value)) invalid();
      owners.add(JSON.stringify(owner));
    }
    if (span.name === 'conversation.execution.reconcile') reconciliation = true;
    const stage = stages.get(span.name);
    if (!stage) continue;
    const harness = attributes['hh.harness'];
    if (typeof harness === 'string') harnesses.add(harness);
    samples.push({
      stage,
      end: span.startTime + span.duration,
      duration: span.duration,
      status: span.status,
    });
  }
  return {
    id: trace.traceId,
    owners,
    harnesses,
    samples,
    reconciliation,
    missingParent: [...parents].some((id) => !ids.has(id)),
  };
}

function summarize(
  snapshot: unknown,
  filters: ReturnType<typeof options>,
  now: number,
  expectedAgent?: string,
) {
  if (!Array.isArray(snapshot)) invalid();
  const seen = new Set<string>();
  const owners = new Set<string>();
  const rows = [...stages.values()]
    .filter((stage) => !filters.stage || stage === filters.stage)
    .map((stage) => ({ stage, traces: 0, failed: 0, unset: 0, durations: [] as number[] }));
  let traces = 0;
  let tracesWithMissingParents = 0;
  const cutoff =
    filters.sinceMinutes === undefined ? undefined : now - filters.sinceMinutes * 60_000;
  for (const value of snapshot) {
    const group = readTrace(value, expectedAgent);
    if (seen.has(group.id) || group.owners.size !== 1) invalid();
    seen.add(group.id);
    for (const owner of group.owners) owners.add(owner);
    if (owners.size !== 1) invalid();
    if (filters.harness && (group.harnesses.size !== 1 || !group.harnesses.has(filters.harness)))
      continue;
    // Periodic reconciliation also records queue age. It is not a dispatch attempt.
    if (group.reconciliation || !group.samples.some((sample) => dispatchStages.has(sample.stage)))
      continue;
    const visible = group.samples.filter(
      (sample) => cutoff === undefined || (sample.end >= cutoff && sample.end <= now),
    );
    if (!visible.length) continue;
    traces++;
    if (group.missingParent) tracesWithMissingParents++;
    for (const row of rows) {
      const matching = visible.filter((sample) => sample.stage === row.stage);
      if (matching.length) row.traces++;
      for (const sample of matching) {
        // Unset includes runs that ended without ever producing text.
        if (sample.status === 2) row.failed++;
        else if (sample.status === 0) row.unset++;
        else row.durations.push(sample.duration);
      }
    }
  }
  return {
    source: 'runtime_memory',
    mayBePartial: true,
    filters,
    traces,
    tracesWithMissingParents,
    percentiles: { method: 'nearest_rank', samples: 'successful_spans', p95Minimum },
    stages: rows.map(({ stage, traces: observed, failed, unset, durations }) => {
      durations.sort((a, b) => a - b);
      const successful = durations.length;
      const percentile = (rank: number) =>
        successful ? durations[Math.ceil((rank * successful) / 100) - 1]! : null;
      return {
        stage,
        tracesWithStage: observed,
        tracesWithoutStage: traces - observed,
        successful,
        failed,
        unset,
        state: !observed
          ? 'missing'
          : !successful
            ? 'no_success'
            : successful < p95Minimum
              ? 'few_samples'
              : 'ok',
        p50Ms: percentile(50),
        p95Ms: successful >= p95Minimum ? percentile(95) : null,
        maxMs: percentile(100),
        ...(filters.slowMs !== undefined && {
          atOrAboveThreshold: durations.filter((value) => value >= filters.slowMs!).length,
        }),
      };
    }),
  };
}

export async function traceSummary(
  args: string[],
  load: () => Promise<unknown>,
  expectedAgent?: string,
) {
  const filters = options(args);
  let snapshot: unknown;
  try {
    snapshot = await load();
  } catch (error) {
    // Neither server errors nor parse failures may echo raw trace data.
    if (error instanceof GatewayClientError) {
      if (error.status === 404)
        throw new Error(
          'Trace data is unavailable. Connect to a Runtime with debug traces enabled.',
        );
      if (error.status === 401 || error.status === 403)
        throw new Error('Trace access denied. Check HH_API_TOKEN and HH_AGENT_ID.');
    }
    throw new Error('Could not read Runtime traces. Check HH_URL and HH_API_TOKEN.');
  }
  return summarize(snapshot, filters, Date.now(), expectedAgent);
}
