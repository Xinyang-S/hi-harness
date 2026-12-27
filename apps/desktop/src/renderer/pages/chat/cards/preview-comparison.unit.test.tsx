import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { LineChanges } from './preview-comparison.js';
import { compareLines, previewLines, previewLimits } from './preview-lines.js';

test('compare line endings, empty files, final line breaks and exact whitespace', () => {
  assert.deepEqual(previewLines('a\r\nb\rc\n'), ['a', 'b', 'c', '']);
  assert.deepEqual(previewLines(''), []);
  assert.deepEqual(compareLines(previewLines('a\r\n')!, previewLines('a\n')!), {
    added: 0,
    removed: 0,
    groups: [],
  });
  assert.deepEqual(compareLines(['a'], ['a', '']).groups, [
    [
      { kind: 'same', text: 'a', before: 1, after: 1 },
      { kind: 'added', text: '', after: 2 },
    ],
  ]);
  const space = compareLines([' a', '中文😀'], ['a', '中文😀']);
  assert.equal(space.added, 1);
  assert.equal(space.removed, 1);
  assert.deepEqual(
    space.groups[0]?.map((line) => line.kind),
    ['removed', 'added', 'same'],
  );
  assert.equal(compareLines([], ['one']).added, 1);
  assert.equal(compareLines(['one'], []).removed, 1);
});

test('separate distant edits, combine nearby edits and keep both line numbers', () => {
  const initial = Array.from({ length: 16 }, (_, i) => String(i));
  const current = initial.slice();
  current.splice(2, 1, 'two', 'extra');
  current.splice(6, 1, 'five');
  current.splice(15, 1);
  const result = compareLines(initial, current);
  assert.equal(result.added, 3);
  assert.equal(result.removed, 3);
  assert.equal(result.groups.length, 2);
  assert.deepEqual(result.groups[0]?.at(-1), { kind: 'same', text: '7', before: 8, after: 9 });
  assert.deepEqual(result.groups[1]?.at(-1), { kind: 'same', text: '15', before: 16, after: 16 });
  assert.deepEqual(result.groups[1]?.[0], { kind: 'same', text: '12', before: 13, after: 14 });
});

test('repeated lines yield a minimal edit and each side reconstructs its own order', () => {
  const a = ['a', 'b', 'a', 'c'],
    b = ['b', 'a', 'a', 'c'];
  const result = compareLines(a, b);
  assert.equal(result.removed + result.added, 2);
  assert.deepEqual(
    result.groups
      .flat()
      .filter((line) => line.kind !== 'added')
      .map((line) => line.text),
    a,
  );
  assert.deepEqual(
    result.groups
      .flat()
      .filter((line) => line.kind !== 'removed')
      .map((line) => line.text),
    b,
  );
});

test('bound the alignment table and the mounted rows even for complete rewrites', () => {
  const max = previewLimits.lines;
  assert.equal(previewLines('x'.repeat(previewLimits.characters))?.length, 1);
  assert.equal(previewLines('x'.repeat(previewLimits.characters + 1)), undefined);
  assert.equal(previewLines('\n'.repeat(max)), undefined);
  const before = previewLines('x\n'.repeat(max - 1) + 'x')!;
  const after = Array.from({ length: max }, () => 'y');
  assert.equal(before.length, max);
  assert.throws(() => compareLines([...before, 'a'], after), RangeError);
  const html = renderToStaticMarkup(<LineChanges before={before} after={after} />);
  assert.equal(html.match(/data-change=/g)?.length, 100);
});

test('HTML and Markdown links in changes are displayed as plain text', () => {
  const html = renderToStaticMarkup(
    <LineChanges before={['<h1>Report</h1>']} after={['[link](https://example.com/)']} />,
  );
  assert.doesNotMatch(html, /<h1>|<a\b|<iframe/);
  assert.match(html, /&lt;h1&gt;Report/);
  assert.match(html, /data-change="added"/);
});
