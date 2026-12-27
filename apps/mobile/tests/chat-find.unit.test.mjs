import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleChatMessages } from '../dist/features/chat/chat-projection.js';
import { findMessages, matchExcerpt, matchIndex } from '../dist/features/chat/find-messages.js';

test('find searches only loaded message bodies and counts one result per displayed message', () => {
  const messages = visibleChatMessages({
    messages: [
      { id: 'input', role: 'user', text: '[a]+ [a]+' },
      { id: 'event', role: 'user', text: '[a]+', origin: 'event' },
      { id: 'session', role: 'assistant', text: '[a]+', source: { kind: 'session' } },
      { id: 'attachment', role: 'user', text: '', attachments: [{ name: '[a]+' }] },
      { id: 'quote', role: 'user', text: 'aaa', quote: { text: '[a]+' } },
      { id: 'reply', role: 'assistant', text: 'In code: **[A]+**' },
    ],
  });
  assert.deepEqual(findMessages(messages, '  '), []);
  const hits = findMessages(messages, ' [a]+ ');
  assert.deepEqual(
    hits.map((hit) => hit.message.id),
    ['input', 'reply'],
  );
  assert.deepEqual(matchExcerpt(hits[1]), { before: 'In code: **', hit: '[A]+', after: '**' });
  assert.equal(findMessages(messages, '.*').length, 0);
});

test('a pinned message survives earlier pages and new replies, and falls back after removal', () => {
  const hits = (...ids) =>
    findMessages(
      ids.map((id) => ({ id, text: '报告' })),
      '报告',
    );
  assert.equal(matchIndex([], null), -1);
  assert.equal(matchIndex(hits('a', 'b'), null), 1);
  assert.equal(matchIndex(hits('older', 'a', 'b', 'new'), 'a'), 1);
  assert.equal(matchIndex(hits('older', 'b'), 'a'), 1);
});

test('excerpts preserve source offsets and whole emoji at both edges', () => {
  const prefix = 'İ…📌' + 'a'.repeat(15);
  const suffix = 'b'.repeat(35) + '🔍…';
  const [first] = findMessages([{ text: prefix + 'ReVieW' + suffix }], 'review');
  assert.deepEqual(matchExcerpt(first), {
    before: '…📌' + 'a'.repeat(15),
    hit: 'ReVieW',
    after: 'b'.repeat(35) + '🔍…',
  });
  const [second] = findMessages([{ text: '📌\n查找\n笔记' }], '查找');
  assert.deepEqual(matchExcerpt(second), { before: '📌 ', hit: '查找', after: ' 笔记' });
});
