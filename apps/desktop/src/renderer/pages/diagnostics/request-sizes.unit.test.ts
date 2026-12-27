import assert from 'node:assert/strict';
import test from 'node:test';
import type { PromptCaptureSummary } from '@hi-harness/contracts';
import { requestSizes, initialPair, largestChange, sectionChanges } from './request-sizes.js';

function captured(
  id: string,
  fields: Record<string, number>,
  source: PromptCaptureSummary['source'] = 'provider_request',
): PromptCaptureSummary {
  return {
    id,
    source,
    capturedAt: '2026-05-07T12:00:00Z',
    sections: Object.entries(fields).map(([name, bytes]) => ({ name, bytes })),
  };
}

const requests = ['one', 'two', 'three', 'four'].map((id) => ({ id }));
test('outbound comparison keeps request numbers across missing captures and ignores other prompt sources', () => {
  const points = requestSizes(requests, [
    captured('three', { messages: 46, modelOutput: 950 }),
    captured('two', { input: 1000 }, 'model_request'),
    captured('four', { tools: 30 }, 'hh_steer'),
    captured('one', { system: 2, messages: 31 }),
    captured('one', { messages: 40 }, 'provider_response'),
    captured('elsewhere', { system: 30 }),
  ]);
  assert.deepEqual(
    points.map((p) => [p.id, p.position, p.bytes]),
    [
      ['one', 0, 33],
      ['three', 2, 46],
    ],
  );
  assert.deepEqual(initialPair(points, 'one'), points);
  assert.deepEqual(initialPair(points, 'two'), points);
  assert.equal(initialPair(points.slice(0, 1), 'one'), undefined);
});

test('ranking distinguishes missing sections, explicit zero sizes and offsetting size changes', () => {
  const [a, b] = requestSizes(requests, [
    captured('one', { messages: 200, tools: 10, removed: 0, constructor: 3 }),
    captured('two', { messages: 120, tools: 75, added: 15, constructor: 3 }),
  ]);
  const rows = sectionChanges(a!, b!);
  assert.equal(a!.bytes, b!.bytes);
  assert.deepEqual(
    rows.slice(0, 3).map((row) => [row.name, row.delta]),
    [
      ['messages', -80],
      ['tools', 65],
      ['added', 15],
    ],
  );
  assert.deepEqual(
    rows.find((row) => row.name === 'removed'),
    { name: 'removed', before: 0, after: undefined, delta: 0 },
  );
  assert.equal(sectionChanges(b!, a!)[0]?.delta, 80);
  assert.equal(largestChange([a!, b!]), undefined);
});

test('the largest movement uses neighboring retained samples and a stable earliest tie break', () => {
  const points = requestSizes(requests, [
    captured('one', { m: 80 }),
    captured('three', { m: 10 }),
    captured('four', { m: 80 }),
  ]);
  assert.deepEqual(
    largestChange(points)?.map((p) => p.id),
    ['one', 'three'],
  );
  assert.deepEqual(
    initialPair(points, 'four')?.map((p) => p.id),
    ['three', 'four'],
  );
  assert.deepEqual(
    initialPair(points, 'three')?.map((p) => p.id),
    ['one', 'three'],
  );
});

test('ambiguous, empty and invalid summaries cannot masquerade as measured zeros', () => {
  const malformed = captured('one', { system: 15 });
  malformed.sections.push({ name: 'system', bytes: 20 });
  assert.deepEqual(
    requestSizes(requests, [
      malformed,
      captured('two', { system: -1 }),
      captured('three', { modelOutput: 1 }),
      captured('four', { x: 10 }),
      captured('four', { x: 11 }),
    ]),
    [],
  );
  assert.equal(requestSizes(requests, [captured('two', { messages: 0 })])[0]?.bytes, 0);
  assert.equal(
    requestSizes(requests, [captured('one', { a: Number.MAX_SAFE_INTEGER, b: 1 })]).length,
    0,
  );
});
