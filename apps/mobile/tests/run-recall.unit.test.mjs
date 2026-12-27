import test from 'node:test';
import assert from 'node:assert/strict';
import {
  memoryItems,
  memoryLabel,
  matchingItems,
  correctionText,
  appendCorrection,
  sameRecall,
} from '../dist/features/chat/run-recall.js';

const t = (key) => key;
const local = {
  source: 'pa',
  title: ' Project ',
  memoryId: 'private',
  path: 'hidden',
  occurredAt: '2024-02-29',
  excerpt: 'Follow up\r\n> another line',
};
const remote = { source: 'remote', occurredAt: '2025-02-29', excerpt: '项目纪要' };
const message = {
  id: 'm',
  role: 'assistant',
  runId: 'r',
  text: 'Summary',
  recalledMemories: [local, remote],
};
test('reads reply-time excerpts only and leaves out raw paths, memory IDs and invalid dates', () => {
  const [a, b] = memoryItems(message);
  assert.deepEqual(a, {
    source: 'local',
    title: 'Project',
    date: '2024-02-29',
    excerpt: local.excerpt,
  });
  assert.deepEqual(b, { source: 'remote', title: '', excerpt: '项目纪要' });
  assert.equal(memoryLabel(a, t), 'recall.local · 2024-02-29');
  assert.equal(memoryLabel(b, t), 'recall.remote');
  assert.deepEqual(
    memoryItems({
      ...message,
      recalledMemories: [
        null,
        {},
        { excerpt: '  ' },
        { source: 'private/path', excerpt: 'Reported' },
      ],
    }),
    [{ source: 'other', title: '', excerpt: 'Reported' }],
  );
});
test('excludes non-reply surfaces and stale selections', () => {
  for (const fields of [
    { role: 'user' },
    { card: {} },
    { userInputRequest: {} },
    { source: { kind: 'goal' } },
    { recalledMemories: undefined },
  ])
    assert.deepEqual(memoryItems({ ...message, ...fields }), []);
  assert.ok(sameRecall(message, structuredClone(message)));
  for (const next of [
    undefined,
    { id: 'other' },
    { runId: 'next' },
    { text: 'changed' },
    { recalledMemories: [remote, local] },
  ])
    assert.equal(sameRecall(message, next && { ...message, ...next }), false);
});
test('search keeps duplicate titles separate and searches only visible fields', () => {
  const items = memoryItems({
    ...message,
    recalledMemories: [local, { ...remote, title: 'Project' }],
  });
  const ids = (query) => matchingItems(items, query, t).map((result) => result.index);
  assert.deepEqual(ids(' project '), [0, 1]);
  assert.deepEqual(ids('2024-02 local up'), [0]);
  assert.deepEqual(ids('REMOTE 纪要'), [1]);
  assert.deepEqual(ids('hidden'), []);
  assert.deepEqual(ids('private'), []);
  assert.deepEqual(ids(''), [0, 1]);
});
test('a correction adds only previewed text, preserves the latest message and never silently includes the source', () => {
  const [item] = memoryItems(message);
  assert.equal(correctionText(item, '   ', true, t), '');
  const safe = correctionText(item, ' New facts ', false, t);
  assert.equal(safe, 'recall.preface\n\nNew facts');
  assert.equal(appendCorrection('', safe), safe);
  assert.equal(appendCorrection('Existing\n  draft ', safe), 'Existing\n  draft \n\n' + safe);
  assert.equal(
    correctionText(item, 'Updated', true, t),
    'recall.preface\n\n> Follow up\n> > another line\n\nUpdated',
  );
  const long = 'x'.repeat(5000) + 'tail';
  assert.ok(correctionText({ ...item, excerpt: long }, 'New', true, t).includes(long));
});
