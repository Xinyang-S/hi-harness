import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readHistory, findMessages } from '../dist/history.js';
import { runtime } from '../dist/runtime.js';

const message = (id, text = id, role = 'user') => ({ id, text, role });
const page = (props) => ({ conversationId: 'a', messages: [], hasEarlier: true, ...props });

test('read older pages using one exclusive scoped cursor without fetching run events', async () => {
  const paths = [];
  const api = runtime(
    {
      forAgent(agent) {
        assert.equal(agent, 'agent');
        return {
          async request(path) {
            paths.push(path);
          },
        };
      },
    },
    'agent',
  );
  let state;
  for (const p of [
    { messageWindow: { firstSeq: 44, lastSeq: 83 }, messages: [message('visible')] },
    { messageWindow: { firstSeq: 4, lastSeq: 43 } },
    { messageWindow: { firstSeq: 1, lastSeq: 3 } },
    { nativeWindow: { next: 'x/&?' }, messageWindow: { firstSeq: 1, lastSeq: 3 } },
  ]) {
    state = readHistory(page(p), state);
    assert.ok(state.next);
    await api.snapshot(state.id, state.next);
  }
  const base = '/v1/chat/conversations/a?limit=40&events=0&';
  assert.deepEqual(paths, [
    base + 'beforeSeq=44&paged=1&source=conversation',
    base + 'beforeSeq=4&paged=1&source=conversation',
    base + 'paged=1&source=native',
    base + 'paged=1&nativeCursor=x%2F%26%3F&source=native',
  ]);
  const end = readHistory(page({ hasEarlier: false }), state);
  assert.equal(end.next, undefined);
  assert.equal(end.stalled, false);
});

test('newest text wins across overlap and repeated, missing or foreign cursors cannot keep paging', () => {
  const latest = page({
    messages: [message('2', 'fresh'), message('3')],
    events: [{ id: 'approval' }],
  });
  const first = readHistory(latest);
  assert.deepEqual(first.next, { paged: true, beforeMessageId: '2' });
  latest.messages[0].text = 'changed after opening';
  const second = readHistory(page({ messages: [message('1'), message('2', 'old')] }), first);
  assert.deepEqual(
    second.rows.map((m) => m.text),
    ['3', 'fresh', '1'],
  );
  assert.equal(second.events, undefined);
  assert.equal(first.rows.length, 2);
  const cycled = readHistory(latest, second);
  assert.equal(cycled.stalled, true);
  assert.equal(cycled.next, undefined);
  assert.equal(readHistory(page({})).stalled, true);
  assert.throws(
    () => readHistory(page({ conversationId: 'b' }), first),
    /history_conversation_changed/,
  );
});

test('local literal match uses original text offsets, sender and attachment names', () => {
  const rows = readHistory(
    page({
      messages: [
        message('a', '中文 [x].*?! A'),
        message('b', '𐐀 [X].*?!', 'assistant'),
        {
          ...message('c', ''),
          attachments: [{ name: '报告.pdf', attachmentId: '123', kind: 'file' }],
        },
        message('d', ' '),
      ],
    }),
  ).rows;
  assert.equal(rows.length, 3);
  assert.deepEqual(
    findMessages(rows, ' [x].*?! ', '').map((r) => r.row.id),
    ['b', 'a'],
  );
  const [hit] = findMessages(rows, '[x].*?!', 'assistant');
  assert.equal(hit.row.text.slice(hit.start, hit.start + hit.length), '[X].*?!');
  assert.equal(findMessages(rows, '报告.PDF', 'user')[0].row.id, 'c');
  assert.equal(findMessages(rows, '123', '').length, 0);
  assert.equal(findMessages(rows, '', 'assistant').length, 1);
});
