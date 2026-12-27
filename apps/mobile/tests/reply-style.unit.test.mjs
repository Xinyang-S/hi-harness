import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatClient } from '@hi-harness/client-sdk';
import { replyVoices, replyTraits, ReplyStyleChangeSchema } from '@hi-harness/contracts';
import {
  saveStyle,
  styleChange,
  styleFields,
  styleOptions,
  styleValue,
} from '../dist/features/settings/reply-style.js';

test('all supported styles use valid field-specific changes and distinct resets', () => {
  assert.deepEqual(styleFields, ['voice', ...replyTraits]);
  assert.deepEqual(styleOptions('voice'), replyVoices);
  assert.deepEqual(styleOptions('visual'), ['default', 'minimal']);
  assert.ok(styleOptions('emoji').includes('every_sentence'));
  for (const field of styleFields) {
    assert.equal(styleValue({}, field), 'default');
    for (const option of styleOptions(field)) {
      const change = styleChange(field, option);
      assert.deepEqual(ReplyStyleChangeSchema.parse(change), change);
      assert.equal(change.key, field);
      assert.equal(change.value, option === 'default' && field !== 'voice' ? null : option);
    }
  }
  assert.throws(() => styleChange('headings', 'every_sentence'));
});

test('a change preserves updates made to other style preferences and sends one SDK field', async () => {
  const calls = [];
  const client = createChatClient({
    request: async (path, method, body) => {
      calls.push({ path, method, body });
      return method === 'GET'
        ? { voice: 'friendly', emoji: 'less' }
        : { voice: 'efficient', emoji: 'less' };
    },
  });
  const result = await saveStyle(
    client,
    { voice: 'friendly' },
    styleChange('voice', 'efficient'),
    () => true,
  );
  assert.deepEqual(result, { conflict: false, style: { voice: 'efficient', emoji: 'less' } });
  assert.deepEqual(calls, [
    { path: '/v1/me/reply-style', method: 'GET', body: undefined },
    { path: '/v1/me/reply-style', method: 'POST', body: { key: 'voice', value: 'efficient' } },
  ]);
});

test('a competing edit and a lost response are rechecked without overwriting or duplicating writes', async () => {
  let edits = 0;
  let remote = { warmth: 'more' };
  const client = {
    replyStyle: async () => remote,
    changeReplyStyle: async () => {
      edits++;
      remote = {};
      throw Error('lost acknowledgement');
    },
  };
  const reset = styleChange('warmth', 'default');
  const first = await saveStyle(client, { warmth: 'less' }, reset, () => true);
  assert.deepEqual(first, { style: { warmth: 'more' }, conflict: true });
  assert.equal(edits, 0);
  await assert.rejects(
    saveStyle(client, first.style, reset, () => true),
    /lost acknowledgement/,
  );
  const retry = await saveStyle(client, first.style, reset, () => true);
  assert.deepEqual(retry, { style: {}, conflict: false });
  assert.equal(edits, 1);
});

test('unknown response data or an assistant switch cannot silently apply the previous setting', async () => {
  let active = true;
  let writes = 0;
  const change = styleChange('voice', 'quirky');
  const client = {
    replyStyle: async () => {
      active = false;
      return {};
    },
    changeReplyStyle: async () => {
      writes++;
      active = false;
      return { voice: 'quirky' };
    },
  };
  assert.equal(await saveStyle(client, {}, change, () => active), undefined);
  assert.equal(writes, 0);
  client.replyStyle = async () => ({ voice: 'unknown' });
  await assert.rejects(saveStyle(client, {}, change, () => true));
  assert.equal(writes, 0);
  active = true;
  client.replyStyle = async () => ({});
  assert.equal(await saveStyle(client, {}, change, () => active), undefined);
  assert.equal(writes, 1);
});
