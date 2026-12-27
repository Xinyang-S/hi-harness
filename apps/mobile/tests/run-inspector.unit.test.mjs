import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveRunSteps } from '../dist/features/chat/chat-projection.js';
import {
  filterSteps,
  matchRange,
  nextMatch,
  textPageSize,
  textRange,
} from '../dist/features/chat/run-inspector.js';

const one = { id: 'dup', title: 'Read file', detail: '{"path":"a.[md]"}', status: 'done' };
const two = {
  ...one,
  detail: '{"path":"b.txt"}',
  output: 'İ\n' + '测'.repeat(1100) + 'Try Again: exit [1].\r\n',
  status: 'failed',
};
const three = { id: 'q', title: 'Check status', status: 'running' };
const steps = [one, two, three];

test('filters preserve chronology and duplicate identifiers while counts follow the search', () => {
  const all = filterSteps(steps, '', 'all');
  assert.deepEqual(all.counts, { all: 3, failed: 1, running: 1 });
  assert.deepEqual(
    all.rows.map((r) => r.index),
    [0, 1, 2],
  );
  const result = filterSteps(steps, '  Read   ', 'failed');
  assert.deepEqual(result.counts, { all: 2, failed: 1, running: 0 });
  assert.deepEqual(
    result.rows.map((r) => r.index),
    [1],
  );
  assert.deepEqual(
    filterSteps(steps, '', 'running').rows.map((r) => r.step),
    [three],
  );
  assert.deepEqual(filterSteps([], '', 'all').rows, []);
});

test('literal search spans fields and keeps original offsets after case folding', () => {
  assert.equal(filterSteps(steps, '.*', 'all').rows.length, 0);
  assert.equal(filterSteps(steps, '.[MD]', 'all').rows[0].input.start, one.detail.indexOf('.'));
  const [row] = filterSteps(steps, 'try AGAIN: exit [1].', 'all').rows;
  assert.equal(row.input, null);
  assert.equal(row.output.start, two.output.indexOf('Try'));
  assert.equal(row.step.output.slice(row.output.start, row.output.end), 'Try Again: exit [1].');
  assert.deepEqual(filterSteps(steps, 'b.txt', 'running').rows, []);
  for (const symbol of '.*+?^{}$()|[]\\')
    assert.deepEqual(nextMatch(symbol, symbol, 0), { start: 0, end: 1 });
});

test('next match wraps only within the selected field and jumps across a page boundary', () => {
  const value = 'x'.repeat(textPageSize - 3) + 'Check this' + ' '.repeat(1000) + 'CHECK THIS';
  const first = nextMatch(value, 'check this', 0);
  const second = nextMatch(value, 'check this', first.end);
  assert.equal(second.start, value.lastIndexOf('CHECK'));
  assert.deepEqual(nextMatch(value, 'check this', second.end), first);
  for (const hit of [first, second]) {
    const range = matchRange(value, hit);
    assert.ok(range.start <= hit.start && range.end >= hit.end);
    assert.ok(range.end - range.start <= textPageSize);
  }
  assert.equal(nextMatch(value, 'missing', 0), null);
});

test('text pages preserve original line endings and surrogate pairs in both directions', () => {
  const value =
    ('a'.repeat(textPageSize - 1) + '🚀' + 'b'.repeat(textPageSize - 2) + '\r\n').repeat(100) +
    'tail';
  for (const back of [false, true]) {
    let cursor = back ? value.length : 0;
    let reconstructed = '';
    while (back ? cursor > 0 : cursor < value.length) {
      const { start, end } = textRange(value, cursor, back);
      assert.ok(end > start && end - start <= textPageSize + 1);
      const text = value.slice(start, end);
      assert.ok(text.isWellFormed());
      assert.ok(!text.endsWith('\r') && !text.startsWith('\n'));
      cursor = back ? start : end;
      reconstructed = back ? text + reconstructed : reconstructed + text;
    }
    assert.equal(reconstructed, value);
  }
  assert.deepEqual(textRange(''), { start: 0, end: 0 });
});

test('a single long output keeps the final occurrence accessible without splitting it into rows', () => {
  const value = 'x'.repeat(2_000_000) + '最后一个词';
  const { rows } = filterSteps([{ ...one, output: value }], '最后一个词', 'all');
  assert.equal(rows.length, 1);
  const range = matchRange(value, rows[0].output);
  assert.ok(value.slice(range.start, range.end).endsWith('最后一个词'));
});

test('live and stored runs expose only tool data in scope and retain failed output', () => {
  const live = deriveRunSteps(
    {
      events: [
        {
          runId: 'other',
          event: { type: 'tool_completed', callId: 'call', name: 'outside', output: 'outside' },
        },
        {
          runId: 'selected',
          event: { type: 'tool_started', callId: 'call', name: 'read', input: two.detail },
        },
        {
          runId: 'selected',
          event: {
            type: 'tool_completed',
            callId: 'call',
            name: 'read',
            output: two.output,
            failed: true,
          },
        },
      ],
    },
    null,
    'selected',
  );
  const saved = deriveRunSteps(
    null,
    {
      runId: 'selected',
      messages: [
        {
          content: [
            { type: 'tool_call', name: 'read', callId: 'call', arguments: two.detail },
            {
              type: 'tool_result',
              name: 'read',
              callId: 'call',
              content: two.output,
              isError: true,
            },
          ],
        },
      ],
    },
    'selected',
  );
  for (const rows of [live, saved]) {
    assert.equal(filterSteps(rows, 'outside', 'all').rows.length, 0);
    const [row] = filterSteps(rows, 'exit [1]', 'failed').rows;
    assert.equal(row.step.id, 'call');
    assert.equal(row.step.detail, two.detail);
    assert.equal(row.step.output, two.output);
    assert.equal(row.output.start, two.output.indexOf('exit'));
  }
});
