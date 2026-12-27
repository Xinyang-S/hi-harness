import test from 'node:test';
import assert from 'node:assert/strict';
import { ReplyStyleWriteSchema, replyPresetTraits } from '@hi-harness/contracts/reply-style';
import { changes, editStyle, fields, options, reconcile, valueOf } from '../dist/reply-style.js';
import { runtime } from '../dist/runtime.js';

test('all voice and trait selections round trip, including inherited defaults', () => {
  for (const key of fields)
    for (const option of options(key)) {
      const draft = editStyle({}, key, option);
      assert.equal(valueOf(draft, key), option);
      const updates = changes({ saved: {}, draft });
      if (option === 'default') assert.deepEqual(updates, []);
      else {
        assert.deepEqual(updates, [{ key, value: option }]);
        assert.deepEqual(changes({ saved: draft, draft: {} }), [
          { key, value: key === 'voice' ? 'default' : null },
        ]);
        assert.deepEqual(editStyle(draft, key, 'default'), {});
      }
    }
  assert.equal(replyPresetTraits.efficient.visual, 'minimal');
  assert.throws(() => editStyle({}, 'visual', 'more'));
  assert.throws(() => editStyle({}, 'voice', 'unknown'));
});

test('a review includes only edited fields, even if a value matches the preset', () => {
  const saved = { voice: 'professional', enthusiasm: 'less', emoji: 'less' };
  const draft = editStyle(editStyle(saved, 'voice', 'efficient'), 'emoji', 'default');
  assert.deepEqual(changes({ saved, draft }), [
    { key: 'voice', value: 'efficient' },
    { key: 'emoji', value: null },
  ]);
  assert.deepEqual(changes({ saved: {}, draft: { voice: 'default' } }), []);
  assert.deepEqual(
    changes({
      saved: { voice: 'professional' },
      draft: { voice: 'professional', headings: 'more' },
    }),
    [{ key: 'headings', value: 'more' }],
  );
});

test('readback after a lost response identifies committed, pending and conflicting edits', () => {
  const preview = {
    saved: { voice: 'professional' },
    draft: { voice: 'efficient', visual: 'minimal' },
  };
  const confirmed = { ...preview.draft, headings: 'less' };
  assert.deepEqual(reconcile(preview, confirmed), {
    saved: confirmed,
    draft: confirmed,
    status: 'saved',
  });
  const unchanged = { ...preview.saved, emoji: 'more' };
  assert.deepEqual(reconcile(preview, unchanged), {
    saved: unchanged,
    draft: { ...preview.draft, emoji: 'more' },
    status: 'pending',
  });
  const other = { voice: 'friendly', visual: 'minimal', warmth: 'less' };
  const merged = reconcile(preview, other);
  assert.deepEqual(merged, {
    saved: other,
    draft: { ...other, voice: 'efficient' },
    status: 'conflict',
  });
  assert.deepEqual(changes(merged), [{ key: 'voice', value: 'efficient' }]);
  assert.throws(() => reconcile(preview, { voice: 'unknown' }));
});

test('legacy updates work and batches must be nonempty, strict and unambiguous', () => {
  const voice = { key: 'voice', value: 'candid' };
  const batch = { expected: {}, changes: [voice] };
  for (const ok of [voice, batch]) assert.deepEqual(ReplyStyleWriteSchema.parse(ok), ok);
  for (const bad of [
    { expected: {}, changes: [] },
    { changes: [voice] },
    { ...batch, extra: true },
    { ...batch, ...voice },
    { ...batch, changes: [voice, voice] },
    { ...batch, expected: { unknown: true } },
    { ...batch, changes: [{ key: 'emoji', value: 'candid' }] },
  ])
    assert.equal(ReplyStyleWriteSchema.safeParse(bad).success, false);
});

test('the selected agent gets one scoped batch with the original style as its precondition', async () => {
  const calls = [];
  const saved = { voice: 'friendly', emoji: 'more' };
  const draft = { voice: 'professional', headings: 'more' };
  const api = runtime(
    {
      forAgent: (agent) => ({
        async request(path, method = 'GET', body) {
          calls.push([agent, path, method, body]);
          return body ? draft : saved;
        },
      }),
    },
    'selected',
  );
  const preview = { saved: await api.replyStyle(), draft };
  const update = { expected: preview.saved, changes: changes(preview) };
  assert.deepEqual(await api.changeReplyStyle(update), draft);
  assert.deepEqual(calls, [
    ['selected', '/v1/me/reply-style', 'GET', undefined],
    ['selected', '/v1/me/reply-style', 'POST', update],
  ]);
  assert.deepEqual(update.changes, [
    { key: 'voice', value: 'professional' },
    { key: 'emoji', value: null },
    { key: 'headings', value: 'more' },
  ]);
});
