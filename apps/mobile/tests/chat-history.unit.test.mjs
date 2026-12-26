import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MobileAppStateStore } from '../dist/state/app-state.js';
import { installTestStorage } from './connection-fixtures.mjs';

function page(conversationId, firstSeq, length = 40) {
  const lastSeq = firstSeq + length - 1;
  return {
    conversationId,
    purpose: conversationId === 'home' ? 'main' : 'history',
    cursor: String(lastSeq),
    messages: Array.from({ length }, (_, i) => ({
      id: conversationId + '-' + (firstSeq + i),
      role: 'assistant',
      text: 'Reply ' + (firstSeq + i),
    })),
    messageWindow: { firstSeq, lastSeq },
    hasEarlier: firstSeq > 1,
    events: [],
  };
}

test('mobile history paging follows the selected conversation and its current window', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  installTestStorage(t, db);
  const reads = [];
  const latest = new Map();
  let latestLimit;
  const transport = {
    connect: () => ({ close() {} }),
    async request(path) {
      const { pathname, searchParams } = new URL(path, 'https://example.test');
      if (pathname === '/v1/runtime-profiles') return [];
      if (pathname === '/v1/chat/sidechats') return { sessions: [] };
      if (pathname === '/v1/notifications' || pathname === '/v1/goals') return { items: [] };
      if (pathname === '/v1/chat/conversations/main') return { conversationId: 'home' };
      assert.ok(pathname.startsWith('/v1/chat/conversations/'));
      const id = pathname.split('/').at(-1);
      const before = searchParams.get('beforeSeq');
      if (!before) {
        latestLimit = Number(searchParams.get('limit'));
        if (latestLimit > 200) throw new Error('Invalid history cursor');
        const end = latest.get(id) ?? 5000;
        return typeof end === 'number' ? page(id, end - latestLimit + 1, latestLimit) : end;
      }
      const pending = Promise.withResolvers();
      reads.push({ id, before: Number(before), ...pending });
      return pending.promise;
    },
  };
  const appState = new MobileAppStateStore();
  const profile = { profileId: 'local', runtimeId: 'local', accountId: 'test' };
  const { epoch } = appState.activateScope(profile, 'agent');
  globalThis.mobileChatConnection = {
    session: { profile, epoch, agentId: 'agent', transport },
    appState,
    foregroundCount: 0,
  };
  const hooks = registerHooks({
    resolve(id, context, next) {
      if (id !== './connection-manager') return next(id, context);
      const source =
        'export const useConnection=()=>globalThis.mobileChatConnection, isAuthError=()=>false';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) };
    },
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = { HTMLIFrameElement: class {}, document: {} };
  const root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  t.after(async () => {
    await act(async () => root.unmount());
    hooks.deregister();
    delete globalThis.window;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    delete globalThis.mobileChatConnection;
  });

  const { ChatCoordinatorProvider, useChatCoordinator } = await import(
    '../dist/session/chat-coordinator.js'
  );
  let chat;
  function Probe() {
    chat = useChatCoordinator();
    return null;
  }
  await act(async () =>
    root.render(createElement(ChatCoordinatorProvider, null, createElement(Probe))),
  );
  const open = (id) => act(async () => chat.openConversation(id));
  const load = () =>
    act(async () => {
      void chat.loadEarlierMessages();
    });

  await t.test(
    'repeated taps before the next render request a single page and allow retries',
    async () => {
      await open('long');
      await act(async () => {
        for (let i = 0; i < 5; i++) void chat.loadEarlierMessages();
      });
      const requests = reads.filter((read) => read.id === 'long');
      assert.equal(requests.length, 1);
      assert.equal(chat.loadingEarlier, true);
      await act(async () => requests[0].reject(new Error('offline')));
      assert.equal(chat.loadingEarlier, false);
      await load();
      assert.equal(reads.at(-1).before, 4961);
      await act(async () => reads.at(-1).resolve(page('long', 4921)));
      assert.equal(chat.snapshot.messages.length, 80);
      assert.equal(chat.snapshot.messages[0].id, 'long-4921');
    },
  );

  await t.test('a previous chat cannot start or finish paging in the current chat', async () => {
    await open('first');
    const retained = chat.loadEarlierMessages;
    await load();
    const old = reads.at(-1);
    const count = reads.length;
    await open('second');
    await act(async () => {
      void retained();
    });
    assert.equal(reads.length, count);
    await load();
    const current = reads.at(-1);
    assert.equal(current.id, 'second');
    await act(async () => old.resolve(page('first', 4921)));
    assert.equal(chat.loadingEarlier, true);
    assert.equal(chat.snapshot.messages[0].id, 'second-4961');
    await act(async () => current.resolve(page('second', 4921)));
    assert.equal(chat.snapshot.messages[0].id, 'second-4921');
    assert.equal(chat.loadingEarlier, false);
  });

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const refresh = () =>
    act(async () => {
      await chat.refreshCurrentChat();
      t.mock.timers.tick(100);
    });
  for (const width of [40, 80]) {
    for (const [first, batched] of [
      ['window', false],
      ['window', true],
      ['page', false],
      ['page', true],
    ]) {
      const timing = batched ? 'one batch' : 'separate batches';
      await t.test(
        `a stale page cannot extend a new window (${width} cached, ${first} first, ${timing})`,
        async () => {
          const id = `cached-${width}-${first}-${batched}`;
          await open(id);
          if (width === 80) {
            await load();
            await act(async () => reads.at(-1).resolve(page(id, 4921)));
            await refresh();
          }
          await open('other');
          const fresh = Promise.withResolvers();
          latest.set(id, fresh.promise);
          await open(id);
          assert.equal(chat.snapshot.messages.length, width);
          assert.equal(chat.snapshot.messages[0].id, id + '-' + (5001 - width));
          await load();
          const old = reads.at(-1);
          assert.equal(old.id, id);
          const update = () => fresh.resolve(page(id, 5041));
          const finish = () => old.resolve(page(id, old.before - 40));
          const [firstRead, secondRead] = first === 'window' ? [update, finish] : [finish, update];
          if (batched) {
            await act(async () => {
              firstRead();
              secondRead();
            });
          } else {
            await act(async () => firstRead());
            await act(async () => secondRead());
          }
          assert.equal(chat.snapshot.messages[0].id, id + '-5041');
          assert.equal(chat.snapshot.messages.length, 40);
          assert.equal(chat.loadingEarlier, false);

          for (let before = 5041; before >= 4921; before -= 40) {
            await load();
            assert.equal(reads.at(-1).before, before);
            await act(async () => reads.at(-1).resolve(page(id, before - 40)));
            assert.equal(chat.snapshot.messages[0].id, id + '-' + (before - 40));
            assert.equal(chat.snapshot.messages.length, 5081 - (before - 40));
          }
          latest.set(id, 5081);
          await refresh();
          assert.ok(
            latestLimit <= 200,
            `Requested ${latestLimit} messages after four earlier pages`,
          );
          assert.equal(chat.snapshot.messages.at(-1).id, id + '-5081');
        },
      );
    }
  }

  for (const first of ['window', 'page']) {
    await t.test(
      `a matching cursor keeps the requested page and the newest reply (${first} first)`,
      async () => {
        const id = 'stable-' + first;
        await open(id);
        await open('other');
        const fresh = Promise.withResolvers();
        latest.set(id, fresh.promise);
        await open(id);
        assert.equal(chat.snapshot.messages.at(-1).text, 'Reply 5000');
        await load();
        const updated = page(id, 4961);
        updated.messages.at(-1).text = 'Edited';
        const finish = () => reads.at(-1).resolve(page(id, 4921));
        if (first === 'page') await act(async () => finish());
        await act(async () => fresh.resolve(updated));
        if (first === 'window') await act(async () => finish());
        assert.equal(chat.snapshot.messages.length, 80);
        assert.equal(chat.snapshot.messages.at(-1).text, 'Edited');
        assert.equal(chat.snapshot.messageWindow.firstSeq, 4921);
      },
    );
  }

  await t.test('retrying a failed open releases the previous page request', async () => {
    await open('retry');
    await open('other');
    const failed = Promise.withResolvers();
    latest.set('retry', failed.promise);
    await open('retry');
    await act(async () => failed.reject(new Error('unavailable')));
    assert.equal(chat.chatError, 'unavailable');
    await load();
    const old = reads.at(-1);
    latest.delete('retry');
    await act(async () => chat.refreshCurrentChat());
    assert.equal(chat.loadingEarlier, false);
    await load();
    const current = reads.at(-1);
    assert.notEqual(current, old);
    await act(async () => old.reject(new Error('late failure')));
    assert.equal(chat.loadingEarlier, true);
    await act(async () => current.resolve(page('retry', 4921)));
    assert.equal(chat.snapshot.messages[0].id, 'retry-4921');
    assert.equal(chat.loadingEarlier, false);
  });
});
