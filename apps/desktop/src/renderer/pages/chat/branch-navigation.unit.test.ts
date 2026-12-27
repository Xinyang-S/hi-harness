import test from 'node:test';
import assert from 'node:assert/strict';
import type { SidechatBranch, ChatSnapshot } from '@hi-harness/contracts';
import { createNavigationIntentGuard } from './conversation-search.js';
import { openBranch } from './branch-navigation.js';

const target: SidechatBranch = {
  conversationId: 'source',
  runtimeKind: 'codex',
  profileId: 'first',
  title: 'Original',
  createdAt: '2025-11-12T00:00:00Z',
};
function fixture(
  options: {
    current?: Partial<SidechatBranch>;
    view?: Partial<ChatSnapshot>;
    wait?: Promise<void>;
  } = {},
) {
  const navigation = createNavigationIntentGuard();
  const request = new AbortController();
  const opened: unknown[] = [];
  let reads = 0;
  const client = {
    async sidechatBranches(input: unknown, signal?: AbortSignal) {
      assert.deepEqual(input, { conversationId: 'source' });
      assert.equal(signal, request.signal);
      await options.wait;
      return { current: { ...target, ...options.current } };
    },
    async get(...args: unknown[]) {
      reads++;
      assert.deepEqual(args, ['source', 200, { paged: true, source: 'conversation' }]);
      return {
        conversationId: 'source',
        purpose: 'history',
        profileId: 'first',
        kind: 'codex',
        messages: [{ id: 'answer', role: 'assistant' }],
        ...options.view,
      };
    },
  } as unknown as Parameters<typeof openBranch>[0];
  return {
    navigation,
    request,
    opened,
    reads: () => reads,
    open: (anchor?: string) =>
      openBranch(client, navigation, request.signal, target, anchor, (snapshot, id) =>
        opened.push([snapshot.conversationId, id]),
      ),
  };
}

test('opening a branch only anchors an assistant reply present in the local opening page', async () => {
  const f = fixture();
  await f.open('answer');
  await f.open('older');
  await f.open();
  assert.deepEqual(f.opened, [
    ['source', 'answer'],
    ['source', undefined],
    ['source', undefined],
  ]);
});
test('a changed branch, profile or scope cannot open a stale snapshot', async () => {
  for (const current of [
    { conversationId: 'other' },
    { runtimeKind: 'pi' as const },
    { profileId: 'removed' },
  ]) {
    const f = fixture({ current });
    await assert.rejects(f.open(), /unavailable/);
    assert.equal(f.reads(), 0);
    assert.deepEqual(f.opened, []);
  }
  for (const view of [
    { conversationId: 'other' },
    { purpose: 'main' as const },
    { kind: 'pi' as const },
    { profileId: 'new' },
  ]) {
    const f = fixture({ view });
    await assert.rejects(f.open(), /unavailable/);
    assert.deepEqual(f.opened, []);
  }
});
test('a dismissed browser or later navigation wins over a delayed branch request', async () => {
  for (const dismiss of [true, false]) {
    let complete!: () => void;
    const wait = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const f = fixture({ wait });
    const task = f.open('answer');
    if (dismiss) f.request.abort();
    else f.navigation.advance();
    complete();
    await task;
    assert.deepEqual(f.opened, []);
    if (dismiss) assert.equal(f.reads(), 0);
  }
});
