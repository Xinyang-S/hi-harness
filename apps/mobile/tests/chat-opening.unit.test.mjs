import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MobileAppStateStore } from '../dist/state/app-state.js';
import { installTestStorage } from './connection-fixtures.mjs';

test('chat recovery keeps Runtime selection explicit and resumes live replies', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  installTestStorage(t, db);
  const appState = new MobileAppStateStore();
  const profile = { runtimeId: 'local', accountId: 'reader', lastAgentId: 'assistant' };
  const { epoch } = appState.activateScope(profile);
  const main = '/v1/chat/conversations/main';
  const goal = '/v1/goals/g1/conversation';
  const writes = [];
  const watches = new Set();
  const reads = [];
  let writeResult;
  let delayedRead;
  let historyTail;
  let failConnect = false;
  let failPath;
  let revision = 1;
  const snapshot = (conversationId, profileId = 'selected') => ({
    conversationId,
    ...(conversationId === 'a' ? { purpose: 'main' } : { purpose: 'goal', goalId: 'g1' }),
    cursor: String(revision),
    profileId,
    messages: [{ id: String(revision), text: 'Latest reply', role: 'assistant' }],
    events: [],
  });
  function historyPage(id, limit, before = historyTail + 1) {
    const firstSeq = Math.max(1, before - limit);
    return {
      ...snapshot(id),
      messageWindow: { firstSeq, lastSeq: before - 1 },
      hasEarlier: firstSeq > 1,
      messages: Array.from({ length: before - firstSeq }, (_, i) => ({
        id: String(firstSeq + i),
        role: 'assistant',
        text: 'Reply',
      })),
    };
  }
  const transport = {
    async request(path, method, body) {
      const [route] = path.split('?');
      if (method === 'POST') {
        writes.push({ path, body });
        if (writeResult) return writeResult;
        throw new Error('Unexpected Runtime change');
      }
      if (route.startsWith('/v1/chat/conversations/') || route === goal) reads.push(path);
      if (route === failPath) throw new Error('Temporary read failure');
      if (route === '/v1/runtime-profiles') return [{ profileId: 'first', availability: 'ready' }];
      if (route.endsWith('/models')) return [];
      if (route === '/v1/chat/sidechats') return { sessions: [], folders: [] };
      if (route === '/v1/goals' || route === '/v1/notifications') return { items: [] };
      if (route === main || route === goal)
        return { conversationId: route === main ? 'a' : 'b', runtimeProfileId: 'selected' };
      if (route === '/v1/chat/conversations/a' || route === '/v1/chat/conversations/b') {
        if (!historyTail) return delayedRead ? delayedRead.promise : snapshot(route.at(-1));
        const params = new URLSearchParams(path.split('?')[1]);
        const result = historyPage(
          route.at(-1),
          Number(params.get('limit')),
          Number(params.get('beforeSeq')) || undefined,
        );
        if (delayedRead) await delayedRead.promise;
        return result;
      }
      throw new Error('Unexpected request: ' + path);
    },
    connect(options) {
      if (failConnect) throw new Error('Sync unavailable');
      watches.add(options);
      options.onState('connected');
      return { close: () => watches.delete(options) };
    },
  };
  globalThis.chatConnection = {
    session: { epoch, profile, agentId: profile.lastAgentId, transport },
    appState,
    foregroundCount: 0,
  };
  const mocks = {
    './connection-manager':
      'export const useConnection=()=>globalThis.chatConnection, isAuthError=()=>false',
    './push-inbox': 'export const syncDelivered=()=>{}',
  };
  const hooks = registerHooks({
    resolve(id, context, next) {
      return Object.hasOwn(mocks, id)
        ? { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mocks[id]) }
        : next(id, context);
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
    delete globalThis.chatConnection;
    delete globalThis.window;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  const { ChatCoordinatorProvider, useChatCoordinator } = await import(
    '../dist/session/chat-coordinator.js'
  );
  let chat;
  function Probe() {
    chat = useChatCoordinator();
    return null;
  }
  const render = () =>
    act(async () =>
      root.render(createElement(ChatCoordinatorProvider, null, createElement(Probe))),
    );
  await render();
  for (const [name, metadata, id, open] of [
    ['main', main, 'a', () => chat.openMainChat()],
    ['goal', goal, 'b', () => chat.openGoalChat('g1')],
  ]) {
    for (const [stage, path] of [
      ['metadata', metadata],
      ['history', '/v1/chat/conversations/' + id],
    ]) {
      await t.test(name + ' ' + stage, async () => {
        writes.length = 0;
        failPath = undefined;
        await act(async () => open());
        assert.equal(chat.snapshot.conversationId, id);
        const cached = String(revision++);
        failPath = path;
        await act(async () => open());
        assert.deepEqual(writes, []);
        assert.equal(chat.chatError, 'Temporary read failure');
        assert.equal(chat.syncState, 'disconnected');
        assert.equal(chat.snapshot.messages[0].id, cached);
        failPath = undefined;
        await act(async () => chat.refreshCurrentChat());
        assert.equal(chat.chatError, null);
        assert.equal(chat.syncState, 'connected');
        assert.equal(chat.snapshot.profileId, 'selected');
        assert.equal(chat.snapshot.messages[0].id, String(revision));
        assert.deepEqual(writes, []);
      });
    }
  }

  async function failedOpen(id, cached = false) {
    const open = () => (id === 'a' ? chat.openMainChat() : chat.openGoalChat('g1'));
    failPath = undefined;
    writeResult = undefined;
    failConnect = false;
    delayedRead = undefined;
    if (cached) await act(async () => open());
    else db.exec('DELETE FROM scoped_snapshots');
    writes.length = 0;
    failPath = '/v1/chat/conversations/' + id;
    await act(async () => open());
    failPath = undefined;
    assert.equal(watches.size, 0);
    assert.equal(chat.snapshot?.conversationId, cached ? id : undefined);
    assert.equal(chat.chatError, 'Temporary read failure');
    assert.deepEqual(writes, []);
  }

  for (const [name, id] of [
    ['main', 'a'],
    ['goal', 'b'],
  ]) {
    await t.test(
      name + ' chat can replace a missing Runtime explicitly without a cached snapshot',
      async () => {
        await failedOpen(id);
        writeResult = snapshot(id, 'first');
        await act(async () => assert.equal(await chat.selectRuntime({ profileId: 'first' }), true));
        assert.deepEqual(writes, [
          { path: '/v1/chat/conversations/' + id + '/runtime', body: { profileId: 'first' } },
        ]);
        assert.equal(chat.snapshot.profileId, 'first');
        assert.equal(chat.chatError, null);
        assert.equal(chat.syncState, 'connected');
        assert.equal(watches.size, 1);
      },
    );
  }

  await t.test(
    'a send from cache resumes live replies from the receipt cursor only once',
    async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      await failedOpen('a', true);
      revision++;
      writeResult = snapshot('a');
      await act(async () => assert.equal(await chat.sendMessage({ text: 'Hello' }), true));
      assert.equal(chat.chatError, null);
      assert.equal(watches.size, 1);
      const [watch] = watches;
      assert.equal(watch.cursor, writeResult.cursor);
      revision++;
      await act(async () => {
        watch.onEvent({ type: 'invalidate', conversationIds: ['a'] });
        t.mock.timers.tick(50);
      });
      assert.equal(chat.snapshot.messages[0].id, String(revision));
      writeResult = snapshot('a');
      await act(async () => assert.equal(await chat.sendMessage({ text: 'Thanks' }), true));
      assert.deepEqual([...watches], [watch]);
      assert.deepEqual(
        writes.map((w) => w.path),
        Array(2).fill('/v1/chat/conversations/a/messages'),
      );
    },
  );

  async function foreground() {
    globalThis.chatConnection.foregroundCount++;
    await render();
  }

  for (const afterSend of [true, false]) {
    await t.test(
      afterSend
        ? 'a late send receipt cannot replace a reply already recovered from the server'
        : 'a send accepted after recovery is reconciled without another post',
      async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        await failedOpen('a', true);
        const gate = Promise.withResolvers();
        writeResult = gate.promise;
        let sent;
        await act(async () => {
          sent = chat.sendMessage({ text: 'Hello' });
        });
        if (!afterSend) await foreground();
        revision++;
        const receipt = snapshot('a');
        revision++;
        if (afterSend) await foreground();
        assert.equal(watches.size, 1);
        const [watch] = watches;
        const cache = () =>
          JSON.parse(
            db
              .prepare("SELECT snapshot_json FROM scoped_snapshots WHERE conversation_id = 'main'")
              .get().snapshot_json,
          );
        await act(async () => {
          gate.resolve(receipt);
          assert.equal(await sent, true);
        });
        if (afterSend) {
          assert.equal(chat.snapshot.cursor, String(revision));
          assert.equal(cache().cursor, String(revision));
        }
        await act(async () => t.mock.timers.tick(50));
        assert.equal(chat.snapshot.cursor, String(revision));
        assert.equal(cache().cursor, String(revision));
        assert.deepEqual(chat.optimisticSends, []);
        assert.deepEqual([...watches], [watch]);
        assert.equal(writes.length, 1);
      },
    );
  }

  for (const delayed of [false, true]) {
    await t.test(
      'a recovered history window supersedes ' + (delayed ? 'pending' : 'loaded') + ' pages',
      async (t) => {
        t.after(() => {
          delayedRead = undefined;
          historyTail = undefined;
        });
        historyTail = 100;
        await failedOpen('a', true);
        const gate = Promise.withResolvers();
        if (delayed) delayedRead = gate;
        let page;
        await act(async () => {
          page = chat.loadEarlierMessages();
        });
        delayedRead = undefined;
        assert.equal(chat.loadingEarlier, delayed);
        if (!delayed) assert.equal(chat.snapshot.messages[0].id, '21');
        historyTail += delayed ? 41 : 1;
        await act(async () => chat.refreshCurrentChat());
        assert.equal(chat.loadingEarlier, false);
        if (delayed) {
          await act(async () => {
            gate.resolve();
            await page;
          });
        }
        for (let i = 0; i < 4 && chat.snapshot.hasEarlier; ++i) {
          await act(async () => chat.loadEarlierMessages());
        }
        assert.deepEqual(
          chat.snapshot.messages.map((m) => m.id),
          Array.from({ length: historyTail }, (_, i) => String(i + 1)),
        );
        assert.equal(watches.size, 1);
        assert.deepEqual(writes, []);
      },
    );
  }

  for (const scenario of ['pending', 'failed', 'same start', 'broken', 'disjoint']) {
    await t.test('live history after a wider send receipt (' + scenario + ')', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      t.after(() => {
        delayedRead = undefined;
        historyTail = undefined;
      });
      historyTail = scenario === 'same start' ? 80 : 5000;
      const gate = Promise.withResolvers();
      if (scenario === 'pending') {
        await act(async () => chat.openMainChat());
        writes.length = 0;
        delayedRead = gate;
        await act(async () => chat.openMainChat());
        delayedRead = undefined;
        assert.equal(chat.loading, true);
      } else {
        await failedOpen('a', true);
      }
      await act(async () => chat.loadEarlierMessages());
      assert.equal(chat.snapshot.messages.length, 80);
      historyTail += scenario === 'disjoint' ? 300 : 1;
      writeResult = historyPage('a', 200);
      if (scenario === 'broken') writeResult.messages.at(-10).id = 'replacement';
      await act(async () => assert.equal(await chat.sendMessage({ text: 'Hello' }), true));
      if (scenario === 'pending') await act(async () => gate.resolve());
      assert.equal(watches.size, 1);
      const [watch] = watches;
      historyTail++;
      await act(async () => {
        watch.onEvent({ type: 'invalidate', conversationIds: ['a'] });
        t.mock.timers.tick(50);
      });
      const covered = scenario !== 'broken' && scenario !== 'disjoint';
      const params = new URLSearchParams(reads.at(-1).split('?')[1]);
      assert.equal(params.get('limit'), covered ? '80' : '40');
      const first = covered ? writeResult.messageWindow.firstSeq : historyTail - 39;
      const ids = Array.from({ length: historyTail - first + 1 }, (_, i) => String(first + i));
      assert.deepEqual(
        chat.snapshot.messages.map((m) => m.id),
        ids,
      );
      for (const key of ['a', 'main']) {
        const row = db
          .prepare('SELECT snapshot_json FROM scoped_snapshots WHERE conversation_id = ?')
          .get(key);
        assert.deepEqual(JSON.parse(row.snapshot_json).messages, chat.snapshot.messages);
      }
      if (first > 1) {
        await act(async () => chat.loadEarlierMessages());
        assert.equal(chat.snapshot.messages[0].id, String(first - 40));
        assert.equal(chat.snapshot.messages.length, ids.length + 40);
      }
      assert.deepEqual([...watches], [watch]);
      assert.equal(writes.length, 1);
    });
  }

  for (const recover of ['retry', 'approval']) {
    await t.test(
      recover + ' keeps overlapping history through the next live update and cache write',
      async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        t.after(() => {
          historyTail = undefined;
        });
        historyTail = 100;
        await failedOpen('a', true);
        await act(async () => chat.loadEarlierMessages());
        const check = (first) => {
          const expected = Array.from({ length: historyTail - first + 1 }, (_, i) =>
            String(first + i),
          );
          assert.deepEqual(
            chat.snapshot.messages.map((m) => m.id),
            expected,
          );
          for (const key of ['a', 'main']) {
            const row = db
              .prepare('SELECT snapshot_json FROM scoped_snapshots WHERE conversation_id = ?')
              .get(key);
            assert.deepEqual(
              JSON.parse(row.snapshot_json).messages.map((m) => m.id),
              expected,
            );
          }
        };
        historyTail++;
        writeResult = { ok: true };
        await act(async () =>
          recover === 'retry' ? chat.refreshCurrentChat() : chat.respondApproval('review', 'allow'),
        );
        check(21);
        assert.equal(watches.size, 1);
        const [watch] = watches;
        historyTail++;
        await foreground();
        await act(async () => t.mock.timers.tick(50));
        check(21);
        assert.deepEqual([...watches], [watch]);
        assert.equal(writes.length, recover === 'retry' ? 0 : 1);
        await act(async () => chat.loadEarlierMessages());
        assert.equal(chat.snapshot.messages.length, 102);
      },
    );
  }

  for (const live of [false, true]) {
    await t.test(
      (live ? 'a new live window' : 'a failed retry') + ' releases only its old page request',
      async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        t.after(() => {
          delayedRead = undefined;
          historyTail = undefined;
          failPath = undefined;
        });
        historyTail = 100;
        if (live) {
          writes.length = 0;
          await act(async () => chat.openMainChat());
        } else {
          await failedOpen('a', true);
        }
        const old = Promise.withResolvers();
        delayedRead = old;
        await act(async () => {
          void chat.loadEarlierMessages();
        });
        assert.equal(chat.loadingEarlier, true);
        delayedRead = undefined;
        if (live) {
          historyTail = 141;
          await foreground();
          await act(async () => t.mock.timers.tick(50));
        } else {
          failPath = '/v1/chat/conversations/a';
          await act(async () => chat.refreshCurrentChat());
          assert.equal(chat.chatError, 'Temporary read failure');
          failPath = undefined;
        }
        assert.equal(chat.loadingEarlier, false);
        const fresh = Promise.withResolvers();
        delayedRead = fresh;
        await act(async () => {
          void chat.loadEarlierMessages();
        });
        await act(async () => old.resolve());
        assert.equal(chat.loadingEarlier, true);
        assert.equal(chat.snapshot.messages[0].id, live ? '102' : '61');
        await act(async () => fresh.resolve());
        assert.equal(chat.snapshot.messages[0].id, live ? '62' : '21');
        assert.equal(chat.loadingEarlier, false);
        assert.deepEqual(writes, []);
      },
    );
  }

  for (const [id, action, command] of [
    ['a', 'approval', () => chat.respondApproval('review', 'allow')],
    ['b', 'interrupt', () => chat.interruptRun()],
  ]) {
    await t.test(action + ' recovers a failed open and reuses the watch on resume', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      await failedOpen(id, true);
      writeResult = { ok: true };
      revision++;
      await act(command);
      assert.equal(chat.snapshot.cursor, String(revision));
      assert.equal(chat.chatError, null);
      assert.equal(watches.size, 1);
      const [watch] = watches;
      assert.equal(watch.cursor, String(revision));
      revision++;
      await foreground();
      await act(async () => t.mock.timers.tick(50));
      assert.equal(chat.snapshot.cursor, String(revision));
      assert.deepEqual([...watches], [watch]);
      assert.deepEqual(
        writes.map((w) => w.path),
        ['/v1/chat/conversations/' + id + (action === 'approval' ? '/approvals' : '/interrupt')],
      );
    });

    await t.test(action + ' is not replayed when the recovery read fails again', async () => {
      await failedOpen(id, true);
      writeResult = { ok: true };
      failPath = '/v1/chat/conversations/' + id;
      const before = reads.length;
      await act(command);
      assert.ok(reads.length > before);
      assert.equal(chat.chatError, 'Temporary read failure');
      assert.equal(watches.size, 0);
      failPath = undefined;
      revision++;
      await foreground();
      assert.equal(chat.snapshot.cursor, String(revision));
      assert.equal(chat.chatError, null);
      assert.equal(watches.size, 1);
      assert.equal(writes.length, 1);
    });
  }

  await t.test(
    'foreground recovery cannot invalidate a pending command for this visit',
    async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      await failedOpen('a', true);
      const gate = Promise.withResolvers();
      writeResult = gate.promise;
      let approval;
      await act(async () => {
        approval = chat.respondApproval('review', 'deny');
      });
      await foreground();
      assert.equal(watches.size, 1);
      const [watch] = watches;
      revision++;
      await act(async () => {
        gate.resolve({ ok: true });
        await approval;
        t.mock.timers.tick(50);
      });
      assert.equal(chat.snapshot.cursor, String(revision));
      assert.deepEqual([...watches], [watch]);
      assert.equal(writes.length, 1);
    },
  );

  await t.test('a late approval refresh cannot restore a previous chat', async () => {
    await failedOpen('a', true);
    writeResult = { ok: true };
    const gate = Promise.withResolvers();
    delayedRead = gate;
    await act(async () => chat.respondApproval('review', 'allow'));
    assert.equal(chat.loading, true);
    delayedRead = undefined;
    await act(async () => chat.openGoalChat('g1'));
    const [watch] = watches;
    await act(async () => gate.resolve(snapshot('a')));
    assert.equal(chat.snapshot.conversationId, 'b');
    assert.equal(chat.chatError, null);
    assert.equal(writes.length, 1);
    assert.deepEqual([...watches], [watch]);
  });

  for (const revisit of [false, true]) {
    await t.test(
      'a delayed stop cannot refresh ' + (revisit ? 'a later visit' : 'another chat'),
      async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        await failedOpen('a', true);
        const stop = chat.interruptRun;
        const gate = Promise.withResolvers();
        writeResult = gate.promise;
        let pending;
        await act(async () => {
          pending = stop();
        });
        await act(async () => chat.openGoalChat('g1'));
        if (revisit) await act(async () => chat.openMainChat());
        const before = reads.length;
        const [watch] = watches;
        await act(async () => {
          gate.resolve({ ok: true });
          await pending;
          await stop();
          t.mock.timers.tick(50);
        });
        assert.equal(reads.length, before);
        assert.deepEqual([...watches], [watch]);
        assert.deepEqual(
          writes.map((w) => w.path),
          ['/v1/chat/conversations/a/interrupt'],
        );
      },
    );
  }

  await t.test(
    'a failed subscription never turns an accepted send into a failed message',
    async () => {
      await failedOpen('a', true);
      writeResult = snapshot('a');
      failConnect = true;
      await act(async () => assert.equal(await chat.sendMessage({ text: 'Hello' }), true));
      failConnect = false;
      assert.equal(chat.chatError, 'Sync unavailable');
      assert.deepEqual(chat.failedSends, []);
      await act(async () => chat.refreshCurrentChat());
      assert.equal(watches.size, 1);
      assert.equal(writes.length, 1);
    },
  );

  for (const outcome of ['response', 'error']) {
    await t.test(
      'a late opening ' + outcome + ' cannot replace a send receipt or its subscription',
      async () => {
        await failedOpen('a', true);
        delayedRead = Promise.withResolvers();
        const stale = snapshot('a');
        await act(async () => chat.openMainChat());
        assert.equal(chat.loading, true);
        revision++;
        writeResult = snapshot('a');
        await act(async () => assert.equal(await chat.sendMessage({ text: 'Hello' }), true));
        await act(async () => {
          if (outcome === 'response') delayedRead.resolve(stale);
          else delayedRead.reject(new Error('Late read error'));
        });
        assert.equal(chat.chatError, null);
        delayedRead = undefined;
        assert.equal(chat.snapshot.cursor, writeResult.cursor);
        assert.equal(watches.size, 1);
        assert.equal(chat.loading, false);
      },
    );
  }

  await t.test('a retained picker and its late response cannot change another chat', async () => {
    await failedOpen('b');
    const select = chat.selectRuntime;
    const gate = Promise.withResolvers();
    writeResult = gate.promise;
    let result;
    await act(async () => {
      result = select({ profileId: 'first' });
    });
    await act(async () => chat.openMainChat());
    const [watch] = watches;
    await act(async () => gate.resolve(snapshot('b', 'first')));
    assert.equal(await result, false);
    let retained;
    await act(async () => {
      retained = await select({ profileId: 'first' });
    });
    assert.equal(retained, false);
    assert.deepEqual(
      writes.map((w) => w.path),
      ['/v1/chat/conversations/b/runtime'],
    );
    assert.deepEqual([...watches], [watch]);
    assert.equal(chat.snapshot.conversationId, 'a');
    assert.equal(chat.snapshot.profileId, 'selected');
  });

  await t.test('a late send cannot restore the watch of a previous visit', async () => {
    await failedOpen('a', true);
    const gate = Promise.withResolvers();
    writeResult = gate.promise;
    let sent;
    await act(async () => {
      sent = chat.sendMessage({ text: 'Hello' });
    });
    await act(async () => chat.openGoalChat('g1'));
    failPath = main;
    await act(async () => chat.openMainChat());
    const cached = chat.snapshot.cursor;
    revision++;
    await act(async () => gate.resolve(snapshot('a')));
    assert.equal(await sent, true);
    assert.equal(chat.snapshot.cursor, cached);
    assert.equal(chat.chatError, 'Temporary read failure');
    assert.equal(watches.size, 0);
  });

  await t.test('a failed metadata read cannot reuse an ID from the previous visit', async () => {
    await failedOpen('a');
    failPath = goal;
    await act(async () => chat.openGoalChat('g1'));
    assert.equal(chat.snapshot, null);
    await act(async () => assert.equal(await chat.selectRuntime({ profileId: 'first' }), false));
    assert.deepEqual(writes, []);
  });

  await t.test(
    'a late Runtime switch cannot replace the chat or subscription after an account switch',
    async () => {
      await failedOpen('a');
      const gate = Promise.withResolvers();
      writeResult = gate.promise;
      let result;
      await act(async () => {
        result = chat.selectRuntime({ profileId: 'first' });
      });
      const other = { ...profile, accountId: 'other' };
      globalThis.chatConnection.session = {
        profile: other,
        epoch: appState.activateScope(other).epoch,
        agentId: other.lastAgentId,
        transport,
      };
      await render();
      const [watch] = watches;
      await act(async () => gate.resolve(snapshot('a', 'first')));
      assert.equal(await result, false);
      assert.equal(writes.length, 1);
      assert.equal(chat.snapshot.profileId, 'selected');
      assert.equal(chat.syncState, 'connected');
      assert.deepEqual([...watches], [watch]);
    },
  );
});
