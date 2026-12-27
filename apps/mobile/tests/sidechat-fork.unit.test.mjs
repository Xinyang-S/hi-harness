import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createChatClient } from '@hi-harness/client-sdk';
import { ForkSidechatSchema } from '@hi-harness/contracts';
import { installTestStorage } from './connection-fixtures.mjs';

test('forking a saved reply requires an eligible thread and reuses a scoped request until confirmed', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  installTestStorage(t, db);
  const { canForkReply, forkReply, forkFailure } = await import(
    '../dist/features/chat/sidechat-fork.js'
  );
  const { clearScopedStorageForAccount } = await import('../dist/storage/profiles.js');

  const message = { id: 'reply', role: 'assistant', canFork: true, text: 'Private reply' };
  const chat = { purpose: 'history', profileId: 'p', messages: [message] };
  const profiles = [{ profileId: 'p', availability: 'ready' }];
  assert.equal(canForkReply(chat, 'reply', profiles), true);
  for (const invalid of [
    null,
    { ...chat, purpose: 'main' },
    { ...chat, purpose: 'goal' },
    { ...chat, extensions: { externalCodex: true } },
    { ...chat, messages: [{ ...message, role: 'user' }] },
    { ...chat, messages: [{ ...message, canFork: undefined }] },
    { ...chat, messages: [] },
  ])
    assert.equal(canForkReply(invalid, 'reply', profiles), false);
  assert.equal(
    canForkReply(chat, 'reply', [{ profileId: 'p', availability: 'unavailable' }]),
    false,
  );
  assert.equal(
    canForkReply(chat, 'reply', [
      { profileId: 'p', capabilities: { actions: { forkConversation: { available: false } } } },
    ]),
    false,
  );

  const copies = new Map();
  const calls = [];
  const connect = () =>
    createChatClient({
      async request(path, method, raw) {
        assert.equal(path, '/v1/chat/sidechats');
        assert.equal(method, 'POST');
        const body = ForkSidechatSchema.parse(raw);
        assert.equal(body.messageId, 'reply');
        assert.equal(body.conversationId, 'source');
        calls.push(body.requestId);
        if (!copies.has(body.requestId)) copies.set(body.requestId, 'copy-' + copies.size);
        if (calls.length === 1) throw new Error('Response lost after dispatch');
        return { purpose: 'history', conversationId: copies.get(body.requestId) };
      },
    });
  const send = (scope, active = true) =>
    forkReply(connect(), scope, 'source', 'reply', () => active);
  const owner = 'one::account::agent';
  const other = 'one::account2::agent';
  await assert.rejects(send(owner), /Response lost/);
  assert.equal((await send(other, false)).conversationId, 'copy-1');
  assert.equal((await send('one::account::other-agent', false)).conversationId, 'copy-2');
  assert.equal((await send(owner, false)).conversationId, 'copy-0');
  assert.equal((await send(owner)).conversationId, 'copy-0');
  assert.equal((await send(owner)).conversationId, 'copy-3');
  assert.equal(new Set(calls).size, 4);
  const pending = () => db.prepare('SELECT * FROM scoped_pending_forks').all();
  assert.equal(pending().length, 2);
  assert.ok(!JSON.stringify(pending()).includes('Private reply'));
  clearScopedStorageForAccount('one', 'account');
  assert.deepEqual(
    pending().map((entry) => entry.scope_key),
    [other],
  );
  assert.equal((await send(other)).conversationId, 'copy-1');
  assert.equal(pending().length, 0);
  db.exec('DROP TABLE scoped_pending_forks');
  const before = calls.length;
  assert.equal((await send(owner)).kind, 'storage');
  assert.equal(calls.length, before);
  assert.equal(
    forkFailure(Object.assign(new Error(), { code: 'sidechat_history_mismatch' })).kind,
    'history',
  );
  assert.equal(
    forkFailure(Object.assign(new Error(), { code: 'unknown_outcome' })).kind,
    'uncertain',
  );
});
