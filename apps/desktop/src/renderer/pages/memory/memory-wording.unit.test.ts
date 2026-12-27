import assert from 'node:assert/strict';
import test from 'node:test';
import { changedRegion, reviewWording, wordingPatch } from './memory-wording.js';

const current = { memoryId: 'work', revision: 3, title: 'Delivery', content: 'Friday' };
const change = { at: '2026-10-15T00:00:00Z', previousTitle: 'Delivery', previousContent: 'Monday' };

test('legacy previews at the retention boundary never become editable drafts', () => {
  const boundary = { ...change, previousContent: 'x'.repeat(1200) };
  assert.equal(reviewWording(current, boundary).state, 'preview');
  assert.equal(
    reviewWording(current, { ...boundary, previousContentComplete: false }).state,
    'preview',
  );
  assert.equal(
    reviewWording(current, { ...boundary, previousContentComplete: true }).state,
    'available',
  );
  assert.equal(
    reviewWording(current, { ...change, previousContentComplete: false }).state,
    'preview',
  );
  assert.equal(
    reviewWording(current, { ...change, previousContent: 'x'.repeat(1201) }).state,
    'available',
  );
});

test('unchanged and invalid history stay read-only', () => {
  assert.equal(reviewWording(current, { ...change, previousContent: 'Friday' }).state, 'same');
  for (const fields of [
    { previousContent: ' ' },
    { previousTitle: '' },
    { previousTitle: 'x'.repeat(301) },
    { previousContent: 'x'.repeat(12001) },
  ])
    assert.equal(reviewWording(current, { ...change, ...fields }).state, 'invalid');
});

test('the reviewed revision accepts edited wording without carrying older metadata', () => {
  const result = reviewWording(current, change);
  assert.equal(result.state, 'available');
  const draft = result.draft;
  assert.equal(draft.content, 'Monday');
  assert.deepEqual(wordingPatch(current, draft, draft), { content: 'Monday' });
  assert.deepEqual(wordingPatch(current, draft, { ...draft, content: 'Tuesday' }), {
    content: 'Tuesday',
  });
  assert.deepEqual(wordingPatch(current, draft, { ...current, title: 'Plan' }), { title: 'Plan' });
  for (const newer of [
    { ...current, revision: 4 },
    { ...current, memoryId: 'another' },
  ])
    assert.throws(() => wordingPatch(newer, draft, draft), /conflict/);
});

test('the highlighted region keeps both texts intact for repeated words, emoji and insertions', () => {
  assert.deepEqual(changedRegion('🚀 Atlas 🚀', '🚀 Atlas 🌏'), {
    prefix: '🚀 Atlas ',
    current: '🚀',
    earlier: '🌏',
    suffix: '',
  });
  for (const [present, past] of [
    ['same', 'same'],
    ['', '中'],
    ['ab abc', 'ab ac'],
    ['雨🌧️\n明天', '雪❄️\n明天'],
    ['aAa', 'aa'],
  ] as const) {
    const diff = changedRegion(present, past);
    assert.equal(diff.prefix + diff.current + diff.suffix, present);
    assert.equal(diff.prefix + diff.earlier + diff.suffix, past);
  }
});
