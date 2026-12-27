import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultReading,
  parseReading,
  readingAttributes,
  saveChatReading,
  type ChatReading,
} from './chat-reading.js';

const custom: ChatReading = { size: 20, width: 'focused', spacing: 'roomy', wrap: true };

test('default typography adds no attributes and invalid persisted data is ignored field by field', () => {
  assert.deepEqual(readingAttributes(defaultReading), {});
  for (const bad of [
    null,
    '',
    'null',
    '[]',
    '42',
    'invalid',
    '{"size":999,"width":"unknown","spacing":"open","wrap":"true"}',
  ])
    assert.deepEqual(parseReading(bad), defaultReading);
  assert.deepEqual(parseReading('{"size":20,"spacing":2,"width":"full","wrap":true}'), {
    ...defaultReading,
    size: 20,
    wrap: true,
  });
  assert.deepEqual(readingAttributes(custom), {
    'data-reading-size': 20,
    'data-reading-width': 'focused',
    'data-reading-spacing': 'roomy',
    'data-reading-wrap': '',
  });
});

function fixture(t: test.TestContext) {
  const old = Object.getOwnPropertyDescriptors(globalThis);
  const state = { raw: null as string | null, notifications: 0, blocked: false };
  const scope = new EventTarget();
  scope.addEventListener('hh-chat-reading-change', () => state.notifications++);
  const storage = {
    getItem() {
      return state.raw;
    },
    setItem(name: string, value: string) {
      assert.equal(name, 'hh.desktop.chatReading');
      if (state.blocked) throw new Error('Storage full');
      state.raw = value;
    },
    removeItem(name: string) {
      assert.equal(name, 'hh.desktop.chatReading');
      state.raw = null;
    },
  };
  for (const [key, value] of Object.entries({ window: scope, localStorage: storage }))
    Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    for (const key of ['window', 'localStorage']) {
      const descriptor = old[key];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  return state;
}

test('save projects only the supported preferences and reset restores inherited message styles', (t) => {
  const state = fixture(t);
  const input = { ...custom, exampleText: 'private text', account: 'test' };
  assert.equal(saveChatReading(input, defaultReading), 'saved');
  assert.deepEqual(JSON.parse(state.raw!), custom);
  assert.equal(state.notifications, 1);
  assert.equal(saveChatReading(defaultReading, custom), 'saved');
  assert.equal(state.raw, null);
  assert.equal(state.notifications, 2);
});

test('a newer window wins over a stale draft, and failed storage writes preserve the applied values', (t) => {
  const state = fixture(t);
  state.raw = JSON.stringify(custom);
  const other: ChatReading = { ...defaultReading, size: 18 };
  assert.equal(saveChatReading(other, defaultReading), 'changed');
  assert.deepEqual(parseReading(state.raw), custom);
  assert.equal(state.notifications, 1);
  state.blocked = true;
  assert.equal(saveChatReading(other, custom), 'failed');
  assert.deepEqual(parseReading(state.raw), custom);
  assert.equal(state.notifications, 1);
});
