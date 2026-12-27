import assert from 'node:assert/strict';
import test from 'node:test';
import type { SidechatMessageHit } from '@hi-harness/contracts';
import { readSearchSource } from './sidechat-message-source.js';

const hit: SidechatMessageHit = {
  conversationId: 'side',
  title: 'Draft',
  profileId: 'codex',
  runtimeKind: 'codex',
  folderId: 'project',
  messageId: 'same',
  role: 'user',
  createdAt: '2026-12-25T00:00:00Z',
  seq: 42,
  prefix: 'read ',
  match: '[E.42]',
  suffix: ' now',
};
function fixture(session = {}, snapshot = {}) {
  let reads = 0;
  const client = {
    async sidechats(options: unknown) {
      assert.deepEqual(options, { limit: 1, onlyId: 'side' });
      return { sessions: [{ ...hit, sidechatOrigin: 'hh', archived: false, ...session }] };
    },
    async get(...args: unknown[]) {
      reads++;
      assert.deepEqual(args, ['side', 1, { paged: true, source: 'conversation', beforeSeq: 43 }]);
      return {
        conversationId: 'side',
        purpose: 'history',
        profileId: 'codex',
        messageWindow: { lastSeq: 42 },
        messages: [
          {
            id: 'same',
            role: 'user',
            text: '<system-reminder>[E.42] private</system-reminder>read [E.42] now',
          },
        ],
        ...snapshot,
      };
    },
  } as unknown as Parameters<typeof readSearchSource>[0];
  return { client, reads: () => reads };
}
test('preview reads only the local window ending at the result and highlights visible text', async () => {
  const { client, reads } = fixture();
  assert.deepEqual(await readSearchSource(client, hit), { before: 'read ', after: ' now' });
  assert.equal(reads(), 1);
});
test('changed source scope or dismissed search does not fetch any text', async () => {
  for (const change of [
    { conversationId: 'other' },
    { archived: true },
    { sidechatOrigin: undefined },
    { sidechatOrigin: 'external' },
    { external: true },
    { profileId: 'pi' },
    { folderId: null },
  ]) {
    const { client, reads } = fixture(change);
    assert.equal(await readSearchSource(client, hit), undefined);
    assert.equal(reads(), 0);
  }
  const { client, reads } = fixture();
  const request = new AbortController();
  const pending = readSearchSource(client, hit, request.signal);
  request.abort();
  assert.equal(await pending, undefined);
  assert.equal(reads(), 0);
});
test('preview refuses a different local row even if the message ID was reused', async () => {
  for (const change of [
    { purpose: 'main' },
    { profileId: 'pi' },
    { conversationId: 'other' },
    { messageWindow: { lastSeq: 40 } },
    { messages: [{ id: 'different', role: 'user', text: hit.match }] },
    { messages: [{ id: 'same', role: 'assistant', text: hit.match }] },
    { messages: [{ id: 'same', role: 'user', text: 'updated' }] },
  ]) {
    const { client } = fixture({}, change);
    assert.equal(await readSearchSource(client, hit), undefined);
  }
});
