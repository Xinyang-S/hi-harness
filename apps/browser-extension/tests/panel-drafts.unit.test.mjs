import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';

const html = await readFile(new URL('../panel.html', import.meta.url), 'utf8');
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/panel.js', import.meta.url))],
  bundle: true,
  write: false,
});
const panel = new Script(bundle.outputFiles[0].text);
const dest = { kind: 'temporary', key: 'chat' };
const binding = { instance: 'fixture', scope: 'agent' };
const slot = 'draft:fixture/agent/temporary/chat';
const receipt = (id) => 'send:fixture/agent:' + id;
const accepted = { receipt: { accepted: true } };

class Observer {
  observe() {}
  disconnect() {}
}

function profile() {
  const saved = {};
  const listeners = [];
  const send = Promise.withResolvers();
  const locks = new Map();
  function request(key, run) {
    const next = (locks.get(key) ?? Promise.resolve()).then(run);
    locks.set(key, next);
    return next;
  }
  const session = {
    async get(keys) {
      return structuredClone(Object.fromEntries([keys].flat().map((key) => [key, saved[key]])));
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) {
        const oldValue = saved[key];
        saved[key] = structuredClone(value);
        for (const listener of listeners)
          listener({ [key]: { oldValue, newValue: value } }, 'session');
      }
    },
    async remove(key) {
      delete saved[key];
    },
  };
  const unused = { addListener() {} };
  const chrome = {
    storage: { session, onChanged: { addListener: (f) => listeners.push(f) } },
    tabs: { onActivated: unused, onUpdated: unused },
    windows: { getCurrent: async () => ({ id: listeners.length }), onFocusChanged: unused },
    i18n: { getUILanguage: () => 'en' },
    runtime: {
      async sendMessage({ op }) {
        if (op === 'send') return send.promise;
        if (op === 'prefs')
          return { ok: true, data: { binding, dest, temporary: dest, lang: 'en' } };
        assert.equal(op, 'currentPage');
        return { ok: true };
      },
      connect() {
        let receive;
        return {
          onDisconnect: unused,
          onMessage: { addListener: (fn) => (receive = fn) },
          postMessage: ({ generation }) =>
            receive({ type: 'snapshot', generation, data: { messages: [] } }),
        };
      },
    },
  };
  async function open() {
    const { window, document } = parseHTML(html);
    // linkedom exposes a read-only value on select elements.
    for (const select of document.querySelectorAll('select'))
      Object.defineProperty(select, 'value', { writable: true });
    panel.runInNewContext({
      window,
      document,
      chrome,
      crypto,
      structuredClone,
      URL,
      navigator: { locks: { request } },
      HTMLElement: window.HTMLElement,
      customElements: window.customElements,
      ResizeObserver: Observer,
      IntersectionObserver: Observer,
      clearTimeout,
      clearInterval,
      setTimeout,
      __HI_MESSAGES__: { en: {} },
    });
    await tick();
    return (id) => document.getElementById(id);
  }
  return { open, saved, session, send, closePanels: () => listeners.splice(0) };
}

function type(panel, text) {
  const input = panel('text');
  input.value = text;
  input.oninput({ target: input });
}

async function sending(context = profile()) {
  const first = await context.open();
  type(first, 'question');
  const submitted = first('composer').onsubmit({ preventDefault() {} });
  await tick();
  const id = context.saved[slot].pending.data.payload.id;
  return { ...context, submitted, id };
}

test('a panel opened during delivery unlocks only for the matching receipt even if the sender closes', async () => {
  const { open, session, saved, id, closePanels } = await sending();
  closePanels();
  const second = await open();
  await session.set({
    [receipt('another')]: accepted,
    ['send:other/agent:' + id]: accepted,
    [receipt(id)]: { id, destination: dest },
  });
  assert.equal(second('text').value, 'question');
  assert.equal(second('text').disabled, true);
  assert.equal(second('modelPicker').disabled, true);
  assert.equal(second('discard').hidden, false);
  assert.equal(second('submit').title, 'retry');
  await session.set({ [receipt(id)]: accepted });
  await tick();
  assert.equal(second('text').value, '');
  assert.equal(second('text').disabled, false);
  assert.equal(second('modelPicker').disabled, false);
  assert.equal(second('discard').hidden, true);
  assert.equal(second('submit').title, 'send');
  assert.equal(saved[slot]?.pending, undefined);
});

test('reopening after delivery reconciles a receipt saved while no panel was listening', async () => {
  const { open, session, id, closePanels } = await sending();
  closePanels();
  await session.set({ [receipt(id)]: accepted });
  const reopened = await open();
  assert.equal(reopened('text').value, '');
  assert.equal(reopened('text').disabled, false);
});

test('a late success cannot overwrite the replacement draft from another panel', async () => {
  const { open, session, send, submitted, id } = await sending();
  const second = await open();
  second('discard').onclick();
  type(second, 'replacement');
  await tick();
  await session.set({ [receipt(id)]: accepted });
  send.resolve({ ok: true, data: { accepted: true } });
  await submitted;
  assert.equal(second('text').value, 'replacement');
  assert.equal((await open())('text').value, 'replacement');
});

test('an edit made while another panel clears an accepted request survives reopening', async () => {
  const context = profile();
  const sibling = await context.open();
  const { session, send, submitted, open, id } = await sending(context);
  await session.set({ [receipt(id)]: accepted });
  const resume = Promise.withResolvers();
  const get = session.get;
  session.get = async (keys) => {
    const result = await get(keys);
    if (keys === slot) await resume.promise;
    return result;
  };
  send.resolve({ ok: true, data: { accepted: true } });
  await tick();
  type(sibling, 'next message');
  await tick();
  resume.resolve();
  await submitted;
  await tick();
  assert.equal((await open())('text').value, 'next message');
});
