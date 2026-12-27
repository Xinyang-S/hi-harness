import test from 'node:test';
import assert from 'node:assert/strict';
import { replySections, visibleReplySections } from '../dist/index.js';

const heading = (index, level, label = 'Same title') => ({ index, level, label });
test('outline bounds follow heading levels, not title identity or level gaps', () => {
  const input = [
    heading(1, 1),
    heading(3, 3, ' Indented\n content '),
    heading(4, 6),
    heading(6, 2),
    heading(9, 1),
    heading(11, 2),
  ];
  const all = replySections(input, 15);
  assert.deepEqual(
    all.map(({ index, end, depth }) => [index, end, depth]),
    [
      [1, 9, 0],
      [3, 6, 1],
      [4, 6, 2],
      [6, 9, 1],
      [9, 15, 0],
      [11, 15, 1],
    ],
  );
  assert.equal(all[1].label, 'Indented content');
  assert.equal(input[0].end, undefined);
  assert.deepEqual(
    visibleReplySections(all, new Set([1, 3, 9])).map((x) => x.index),
    [1, 9],
  );
  assert.deepEqual(
    visibleReplySections(all, new Set([3])).map((x) => x.index),
    [1, 3, 6, 9, 11],
  );
  assert.deepEqual(visibleReplySections(all, new Set()), all);
});
test('short and excessive outlines fall back to the original message', () => {
  for (const count of [0, 1, 2, 3, 200, 201]) {
    const headings = Array.from({ length: count }, (_, i) => heading(i * 2, 1));
    assert.equal(replySections(headings, count * 2).length, count >= 3 && count <= 200 ? count : 0);
  }
});
