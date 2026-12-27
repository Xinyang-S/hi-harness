import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSkillText } from '../dist/skill-comparison.js';

test('identical documents, insertion into an empty document and deletion to EOF', () => {
  assert.deepEqual(compareSkillText('same', 'same'), {
    identical: true,
    detail: 'lines',
    changes: [],
  });
  assert.deepEqual(compareSkillText('', 'hello\r\n').changes, [
    { fromLine: 1, toLine: 1, removed: [], added: ['hello\r\n'] },
  ]);
  assert.deepEqual(compareSkillText('one\ntwo', 'one\n').changes, [
    { fromLine: 2, toLine: 2, removed: ['two'], added: [] },
  ]);
});

test('line edits reconstruct both versions with repeated lines and mixed endings', () => {
  const versions = [[]];
  for (const line of ['a\n', 'b\r\n', 'a\n', '\n', 'a\n', '最后']) {
    versions.push(...versions.map((lines) => [...lines, line]));
  }
  for (const before of versions)
    for (const after of versions) {
      const { changes } = compareSkillText(before.join(''), after.join(''));
      const result = before.slice();
      for (const { fromLine, toLine, removed, added } of changes) {
        assert.deepEqual(removed, before.slice(fromLine - 1, fromLine - 1 + removed.length));
        assert.deepEqual(added, after.slice(toLine - 1, toLine - 1 + added.length));
        assert.deepEqual(result.splice(toLine - 1, removed.length, ...added), removed);
      }
      assert.deepEqual(result, after);
    }
});

test('large rewrites preserve the whole changed range without an unbounded diff matrix', () => {
  const left = 'before\n'.repeat(800);
  const right = 'after\n'.repeat(800);
  const { detail, changes } = compareSkillText(
    'header\n' + left + 'footer',
    'header\n' + right + 'footer',
  );
  assert.equal(detail, 'range');
  assert.equal(changes.length, 1);
  assert.equal(changes[0].fromLine, 2);
  assert.equal(changes[0].removed.join(''), left);
  assert.equal(changes[0].added.join(''), right);
  assert.throws(() => compareSkillText('', '文'.repeat(350000)), /1 MiB/);
});
