import assert from 'node:assert/strict';
import test from 'node:test';
import type { DebugSpan, DebugTrace } from '@hi-harness/observability';
import { compareIntervals, summarizeTimings } from './trace-comparison.js';
import { isRunTrace, isExecutionTrace } from './runtime-trace-layout.js';

let id = 0;
function span(
  name: string,
  startTime: number,
  duration: number,
  extra: Partial<DebugSpan> = {},
): DebugSpan {
  return {
    traceId: 'example',
    spanId: String(++id),
    name,
    startTime,
    duration,
    status: 1,
    attributes: {},
    ...extra,
  };
}
function trace(...spans: DebugSpan[]): DebugTrace {
  return { traceId: 'example', startTime: 0, duration: 500, roots: [], spans };
}
const complete = { attributes: { 'hh.outcome': 'completed' } };

test('each tool interval is counted once per row, including concurrent calls and nested calls', () => {
  const load = { attributes: { 'hh.tool.name': 'load', prompt: 'private' } };
  const execution = trace(
    span('harness.run', 10, 160),
    span('harness.tool', 90, 15, load),
    span('harness.tool', 80, 30, load),
    span('harness.tool', 125, 20, load),
    span('harness.tool', 70, 30, { attributes: { 'hh.tool.name': 'write' } }),
    span('harness.tool', 105, 10, load),
    span('harness.tool', 150, 0),
  );
  const original = structuredClone(execution);
  const summary = summarizeTimings(execution);
  assert.deepEqual(summary.metrics.tool, { duration: 65, count: 6 });
  assert.deepEqual(summary.tools.get('load'), { duration: 55, count: 4 });
  assert.deepEqual(summary.tools.get('write'), { duration: 30, count: 1 });
  assert.equal(summary.partial, false);
  assert.doesNotMatch(JSON.stringify(summary), /private/);
  assert.deepEqual(execution, original);
});

test('the first confirmed text is measured from the earliest observed action, including a queue wait', () => {
  const summary = summarizeTimings(
    trace(
      span('harness.dispatch.first_text', 60, 110, complete),
      span('harness.dispatch.first_text', 80, 40, complete),
      span('harness.dispatch.first_text', 42, 9, { attributes: { 'hh.outcome': 'unknown' } }),
      span('conversation.queue.wait', 20, 22),
      span('harness.run', 42, 200),
      span('harness.dispatch.accept', 50, 12, complete),
      span('harness.dispatch.accept', 51, 50),
    ),
  );
  assert.equal(summary.metrics.firstText?.duration, 100);
  assert.equal(summary.metrics.window?.duration, 222);
  assert.equal(summary.metrics.accept?.duration, 12);
  assert.equal(summary.metrics.queue?.duration, 22);
});

test('missing observations do not masquerade as a zero-duration phase or produce a delta', () => {
  const old = summarizeTimings(
    trace(
      span('harness.native.session.create', 10, 92),
      span('harness.run', 0, 200, { status: 2, parentId: 'gone' }),
      span('harness.dispatch.first_text', 20, 45, { attributes: { 'hh.outcome': 'unknown' } }),
    ),
  );
  const fresh = summarizeTimings(
    trace(
      span('harness.native.session.resume', 10, 12),
      span('harness.run', 0, 140),
      span('harness.dispatch.accept', 15, 0, complete),
      span('harness.native.session.fork', 0, 1),
    ),
  );
  assert.equal(old.partial, true);
  assert.equal(old.errors, 1);
  assert.equal(old.metrics.firstText, undefined);
  assert.equal(fresh.metrics.accept?.duration, 0);
  assert.equal(fresh.metrics.fork?.duration, 1);
  assert.equal(compareIntervals(old.metrics.create, fresh.metrics.create).change, undefined);
  assert.equal(compareIntervals(old.metrics.resume, fresh.metrics.resume).change, undefined);
  assert.equal(compareIntervals(old.metrics.window, fresh.metrics.window).change, -60);
  assert.equal(compareIntervals(fresh.metrics.window, old.metrics.window).change, 60);
});

test('a native session without a run remains inspectable but is not a comparison option', () => {
  const native = trace(span('harness.native.codex.startup', 1, 4));
  const pending = trace(span('conversation.context.compile', 1, 5));
  assert.equal(isExecutionTrace(native), true);
  assert.equal(isRunTrace(native), false);
  assert.equal(isRunTrace(pending), true);
  assert.equal(summarizeTimings(pending).partial, true);
  assert.equal(isExecutionTrace(trace(span('conversation.snapshot', 1, 4))), false);
  assert.equal(isRunTrace(trace(span('conversation.execution.submit', 5, 5))), true);
});

test('an invalid interval does not pollute the observed window', () => {
  const summary = summarizeTimings(
    trace(
      span('harness.run', 10, 25),
      span('harness.tool', 8, -1),
      span('harness.native.session.resume', 20, Infinity),
    ),
  );
  assert.equal(summary.metrics.window?.duration, 25);
  assert.equal(summary.metrics.tool, undefined);
  assert.equal(summary.metrics.resume, undefined);
  assert.equal(summary.partial, true);
});
