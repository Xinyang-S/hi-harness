import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

function event() {
  return {
    addListener(listener) {
      this.emit = listener;
    },
  };
}

test('renewing a shared temporary chat watch on first send', async (t) => {
  const requests = [];
  const binding = { instance: 'desktop', scope: 'agent', grant: 'fixture' };
  globalThis.chrome = {
    storage: { local: { get: async () => ({ binding }) }, session: { set: async () => {} } },
    runtime: {
      connectNative() {
        return {
          onMessage: event(),
          onDisconnect: event(),
          postMessage({ id, op }) {
            assert.equal(op, 'watch');
            requests.push({
              port: this,
              reply: (data, update = true) => this.onMessage.emit({ id, ok: true, update, data }),
            });
          },
          disconnect() {
            this.closed = true;
          },
        };
      },
    },
  };
  const { watchPanel, refreshPendingSidechat, clearPanelWatches } = await import(
    '../src/panel-watches.js'
  );
  t.after(() => {
    clearPanelWatches();
    delete globalThis.chrome;
  });
  const dest = { kind: 'temporary', key: '11111111-1111-4111-8111-111111111111' };
  function panel() {
    const messages = [];
    const onMessage = event(),
      onDisconnect = event();
    watchPanel({ onMessage, onDisconnect, postMessage: (m) => messages.push(m) }, () => true);
    return {
      messages,
      watch: (generation) =>
        onMessage.emit({ type: 'watch', owner: 'desktop/agent', dest, generation }),
      close: () => onDisconnect.emit(),
    };
  }
  const empty = { messages: [], hasEarlier: false, sidechat: { profileId: 'test' } };
  for (const beforeSnapshot of [true, false]) {
    await t.test(
      beforeSnapshot ? 'before the empty snapshot' : 'between the empty snapshot and completion',
      async () => {
        const first = panel(),
          second = panel();
        await first.watch(1);
        await second.watch(1);
        assert.equal(requests.length, 1);
        const initial = requests.shift();
        if (!beforeSnapshot) initial.reply(empty);
        // The worker invalidates the snapshot before notifying both panels.
        refreshPendingSidechat(binding, dest);
        await first.watch(2);
        await second.watch(2);
        if (beforeSnapshot) initial.reply(empty);
        initial.reply(empty, false);
        await setImmediate();
        assert.equal(requests.length, 1, 'both panels should share a fresh live watch');
        const live = requests.shift();
        const page = {
          ...empty,
          sidechat: { conversationId: 'created' },
          messages: [{ id: 'question' }],
        };
        live.reply(page);
        for (const { messages } of [first, second]) {
          assert.deepEqual(
            messages.filter((m) => m.generation === 2),
            [{ type: 'snapshot', generation: 2, data: page }],
          );
        }
        first.close();
        const updated = { ...page, messages: [...page.messages, { id: 'reply' }] };
        live.reply(updated);
        assert.deepEqual(second.messages.at(-1).data, updated);
        second.close();
        assert.equal(live.port.closed, true);
      },
    );
  }
  await t.test('a panel still joining takes over when the original panel closes', async (t) => {
    const first = panel(),
      second = panel();
    await first.watch(1);
    const initial = requests.shift();
    initial.reply(empty);
    const joining = second.watch(1);
    refreshPendingSidechat(binding, dest);
    const renewed = second.watch(2);
    const pending = Promise.withResolvers();
    t.mock.method(chrome.storage.local, 'get', () => pending.promise, { times: 1 });
    const closing = first.watch(2);
    await Promise.all([joining, renewed]);
    first.close();
    pending.resolve({ binding });
    await closing;
    initial.reply(empty, false);
    await setImmediate();
    assert.equal(requests.length, 1, 'the remaining panel should renew the watch once');
    assert.deepEqual(second.messages, []);
    const live = requests.shift();
    const page = { ...empty, sidechat: { conversationId: 'created' } };
    live.reply(page);
    const reply = { ...page, messages: [{ id: 'reply' }] };
    live.reply(reply);
    assert.deepEqual(second.messages, [
      { type: 'snapshot', generation: 2, data: page },
      { type: 'snapshot', generation: 2, data: reply },
    ]);
    second.close();
    assert.equal(live.port.closed, true);
  });
  await t.test(
    'a receipt for another chat or binding leaves the shared snapshot intact',
    async () => {
      const first = panel(),
        second = panel();
      await first.watch(1);
      const initial = requests.shift();
      initial.reply(empty);
      refreshPendingSidechat(binding, { ...dest, key: '22222222-2222-4222-8222-222222222222' });
      refreshPendingSidechat({ ...binding, grant: 'previous' }, dest);
      await second.watch(1);
      assert.deepEqual(second.messages, [{ type: 'snapshot', generation: 1, data: empty }]);
      initial.reply(empty, false);
      await setImmediate();
      assert.equal(requests.length, 0);
      assert.equal(initial.port.closed, true);
      first.close();
      second.close();
    },
  );
  await t.test('closing the last panel cancels a pending renewal', async () => {
    const last = panel();
    await last.watch(1);
    refreshPendingSidechat(binding, dest);
    await last.watch(2);
    const initial = requests.shift();
    initial.reply(empty);
    initial.reply(empty, false);
    last.close();
    await setImmediate();
    assert.equal(initial.port.closed, true);
    assert.equal(requests.length, 0);
  });
});
