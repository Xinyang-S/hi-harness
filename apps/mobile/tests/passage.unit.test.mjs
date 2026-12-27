import assert from 'node:assert/strict';
import test from 'node:test';
import { MessageQuoteInputSchema } from '@hi-harness/contracts';
import { createChatClient } from '@hi-harness/client-sdk';
import { resolveComposerAction } from '../dist/features/chat/composer-action.js';
import {
  copyMessageText,
  currentMessageAction,
  indexPassage,
  passagePages,
  selectLine,
} from '../dist/features/chat/passage.js';

const message = {
  id: 'reply',
  text: 'Introduction\r\n  MARK 🧭  \r\n\r\n<literal>\n\tmark\r尾声\n',
  role: 'assistant',
  createdAt: '2026-01-01T00:00:00Z',
};
const snapshot = { conversationId: 'main', messages: [message], status: 'succeeded' };
const action = { conversationId: 'main', message };

test('large previews preserve paired surrogates and CRLF while bounding native text nodes', () => {
  const text = 'a'.repeat(4095) + '🧭' + 'b'.repeat(4093) + '\r\nfinal';
  const pages = passagePages(text);
  assert.equal(pages.join(''), text);
  assert.ok(pages.every((page) => page.length <= 4096));
  assert.ok(pages[1].startsWith('🧭'));
  assert.equal(pages[2], '\r\nfinal');
});

test('quote delivery requires a reply and keeps the full selection out of the visible draft text', async () => {
  const input = {
    hasAttachments: true,
    hasQuote: true,
    isRunning: false,
    uploading: false,
    offline: false,
    hasReferences: false,
  };
  assert.equal(resolveComposerAction({ ...input, text: '  ' }).disabled, true);
  assert.equal(resolveComposerAction({ ...input, hasQuote: false, text: '' }).kind, 'send');
  assert.equal(resolveComposerAction({ ...input, text: 'Why?' }).kind, 'send');
  const calls = [];
  const chat = createChatClient({
    request: async (path, method, body) => {
      calls.push({ path, method, body });
      return {};
    },
  });
  const quote = {
    mode: 'selection',
    messageId: message.id,
    text: indexPassage(message.text).read(1, 4),
  };
  await chat.send('main', 'Why?', 'request-one', undefined, undefined, quote);
  assert.deepEqual(calls, [
    {
      path: '/v1/chat/conversations/main/messages',
      method: 'POST',
      body: { text: 'Why?', clientMessageId: 'request-one', quote },
    },
  ]);
});

test('selecting filtered lines in either direction preserves every intervening source character', () => {
  const index = indexPassage(message.text);
  assert.equal(index.count, 7);
  assert.equal(index.read(0, 6), message.text);
  assert.equal(index.read(5), '尾声');
  assert.equal(index.read(2), '');
  assert.equal(index.read(6), '');
  assert.equal(index.search('  '), undefined);
  assert.deepEqual(index.search('absent'), []);
  const [a, b] = index.search(' Mark ');
  assert.deepEqual([a, b], [1, 4]);
  const start = selectLine(undefined, b);
  assert.equal(index.read(start.first, start.last), '\tmark');
  const range = selectLine(start, a);
  assert.deepEqual(range, selectLine(selectLine(undefined, a), b));
  assert.equal(index.read(range.first, range.last), '  MARK 🧭  \r\n\r\n<literal>\n\tmark');
  assert.deepEqual(selectLine(range, 3), { first: 3 });
});

test('a passage exceeding the quote limit is still copied whole, without reformatting it', async () => {
  const large = indexPassage('x\n'.repeat(20_000) + 'last');
  const selected = (last) => ({
    mode: 'selection',
    messageId: message.id,
    text: large.read(0, last),
  });
  assert.ok(MessageQuoteInputSchema.safeParse(selected(15_999)).success);
  assert.equal(MessageQuoteInputSchema.safeParse(selected(16_000)).success, false);
  assert.deepEqual(large.search('last'), [20_000]);
  const text = selected(20_000).text;
  const copies = [];
  assert.equal(
    await copyMessageText(text, async () => {
      throw Error('denied');
    }),
    false,
  );
  assert.equal(await copyMessageText(text, async () => false), false);
  assert.equal(
    await copyMessageText(text, async (value) => {
      copies.push(value);
      return true;
    }),
    true,
  );
  assert.deepEqual(copies, [text]);
});

test('actions expire on conversation or source changes and respect Runtime quote eligibility', () => {
  assert.equal(currentMessageAction(snapshot, action).quotable, true);
  assert.equal(currentMessageAction(null, action), undefined);
  assert.equal(currentMessageAction({ ...snapshot, conversationId: 'other' }, action), undefined);
  assert.equal(currentMessageAction({ ...snapshot, messages: [] }, action), undefined);
  assert.equal(
    currentMessageAction({ ...snapshot, messages: [{ ...message, text: 'edited' }] }, action),
    undefined,
  );
  for (const changes of [{ origin: 'event' }, { source: { kind: 'goal' } }, { runId: 'running' }]) {
    const current = { ...message, ...changes };
    const live = { ...snapshot, messages: [current], status: 'running', runId: 'running' };
    assert.equal(currentMessageAction(live, { ...action, message: current }).quotable, false);
  }
});
