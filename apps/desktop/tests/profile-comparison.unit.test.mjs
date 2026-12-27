import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareProfile,
  initialChoice,
  mergeProfile,
} from '../dist/renderer/pages/archive/profile-comparison.js';
const suggested = (plan) => mergeProfile(plan, plan.changes.map(initialChoice));

test('independent edits on adjacent lines combine without trimming Markdown or Unicode', () => {
  const plan = compareProfile(
    'one\r\ntwo\r\nthree\r\n',
    'one  👋\ntwo\nthree\n',
    'one\n  two\nthree\n',
  );
  assert.deepEqual(plan.changes.map(initialChoice), ['draft', 'latest']);
  assert.equal(suggested(plan), 'one  👋\n  two\nthree\n');
});

test('same insertions are preserved once and competing insertions need a choice', () => {
  const same = compareProfile('a\nb', 'a\nnew\nb', 'a\nnew\nb');
  assert.equal(suggested(same), 'a\nnew\nb');
  const plan = compareProfile('a\nb', 'a\nleft\nb', 'a\nright\nb');
  assert.equal(plan.changes.length, 1);
  assert.deepEqual(plan.changes[0].original, []);
  assert.equal(suggested(plan), undefined);
  assert.equal(mergeProfile(plan, ['latest']), 'a\nright\nb');
});

test('overlapping replacements retain unchanged lines from both sides of a conflict', () => {
  const plan = compareProfile('a\nb\nc\nd\ne\nf', 'a\nleft\nd\ne\nlocal', 'a\nb\nright\ne\nf');
  assert.equal(suggested(plan), undefined);
  assert.deepEqual(plan.changes[0].original, ['b', 'c', 'd']);
  assert.equal(mergeProfile(plan, ['draft', 'draft']), 'a\nleft\nd\ne\nlocal');
  assert.equal(mergeProfile(plan, ['latest', 'draft']), 'a\nb\nright\ne\nlocal');
});

test('a deleted passage and a blank line have distinct meanings even in repeated lists', () => {
  const plan = compareProfile('x\ny\nx', 'x\nx', 'x\n\nx');
  assert.deepEqual(plan.changes[0].draft, []);
  assert.deepEqual(plan.changes[0].latest, ['']);
  assert.equal(suggested(plan), undefined);
  assert.equal(mergeProfile(plan, ['latest']), 'x\n\nx');
  assert.equal(mergeProfile(plan, ['draft']), 'x\nx');
  assert.equal(suggested(compareProfile('one', '', 'one')), '');
  assert.equal(suggested(compareProfile('', '', 'initial')), 'initial');
});

test('dense rewrites and excessive region counts fall back to one explicit choice', () => {
  for (const plan of [
    compareProfile('a\n'.repeat(1000), 'b\n'.repeat(1000), 'c\n'.repeat(1000)),
    compareProfile('base\nkeep\n'.repeat(60), 'mine\nkeep\n'.repeat(60), 'new\nkeep\n'.repeat(60)),
  ]) {
    assert.equal(plan.wholeDocument, true);
    assert.equal(plan.changes.length, 1);
    assert.equal(suggested(plan), undefined);
  }
});

test('choosing one version throughout exactly reconstructs it, including repeated lines', () => {
  const texts = [
    '',
    'a',
    'b',
    'a\nb',
    'a\na',
    'b\na',
    '\n',
    'a\n',
    '\na',
    'a\n\nb',
    'b\na\nb',
    'a\nb\na',
  ];
  for (const base of texts)
    for (const draft of texts)
      for (const latest of texts) {
        const plan = compareProfile(base, draft, latest);
        assert.equal(
          mergeProfile(
            plan,
            plan.changes.map(() => 'draft'),
          ),
          draft,
        );
        assert.equal(
          mergeProfile(
            plan,
            plan.changes.map(() => 'latest'),
          ),
          latest,
        );
        if (draft === latest || base === latest) assert.equal(suggested(plan), draft);
        if (base === draft) assert.equal(suggested(plan), latest);
      }
});
