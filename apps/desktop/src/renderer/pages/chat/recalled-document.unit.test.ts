import assert from 'node:assert/strict';
import test from 'node:test';
import { canInspectRecall, recallRevision } from './recalled-document.js';

const item = {
  source: 'local',
  memoryId: 'a:02',
  path: 'local/generated:a:02',
  documentRevision: 5,
  excerpt: 'Friday…',
};
const current = { memoryId: 'a:02', revision: 5 };

test('only a local document with a consistent path can open from a reply', () => {
  assert.equal(canInspectRecall(item), true);
  assert.equal(canInspectRecall({ source: 'pa', memoryId: 'note', excerpt: 'note' }), true);
  for (const memoryId of ['..', 'a/b']) {
    assert.equal(canInspectRecall({ source: 'local', memoryId, excerpt: 'note' }), false);
  }
  for (const invalid of [
    { source: 'remote' },
    { path: 'local/generated:other' },
    { path: 'remote/test' },
    { memoryId: '' },
  ]) {
    assert.equal(canInspectRecall({ ...item, ...invalid }), false);
  }
});

test('version status survives a title-only edit and makes no inference from older excerpts', () => {
  assert.equal(recallRevision(item, current), 'same');
  assert.equal(recallRevision(item, { ...current, revision: 6 }), 'revised');
  const legacy = { memoryId: item.memoryId, source: item.source, excerpt: item.excerpt };
  assert.equal(recallRevision(legacy, current), 'unversioned');
  assert.equal(
    recallRevision({ ...legacy, excerpt: 'Content not present in the current document.' }, current),
    'unversioned',
  );
});

test('a mismatched document, stale read or invalid revision cannot open the editor', () => {
  assert.equal(recallRevision(item, { ...current, memoryId: 'another' }), 'unavailable');
  assert.equal(recallRevision(item, { ...current, revision: 4 }), 'unavailable');
  for (const revision of [0, -1, 2.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(recallRevision(item, { ...current, revision }), 'unavailable');
    assert.equal(recallRevision({ ...item, documentRevision: revision }, current), 'unavailable');
  }
});
