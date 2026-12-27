import assert from 'node:assert/strict';
import test from 'node:test';
import type { EventRecord } from '@hi-harness/contracts';
import {
  eventFields,
  linkedEventId,
  quoteExcerpt,
  quoteMatches,
  maxMatches,
  type MemorySource,
} from './event-evidence.js';

const id = 'a'.repeat(64);
const now = '2026-10-08T13:25:10Z';
const separator = '\n\n前文（背景）：\n';
const chat = { app: 'example', id: 'thread', connectionId: 'feed' };
type Content = EventRecord['received']['event']['body'];
function fixture(body: Content, context?: Content) {
  const record: EventRecord = {
    eventId: id,
    evaluation: null,
    received: {
      receive_timestamp: now,
      event: {
        request_id: 'request',
        timestamp: now,
        client: {
          app: 'example',
          os: 'service',
          detail: {
            source_conversation: chat,
            source_conversation_id: chat.id,
            connection_id: chat.connectionId,
          },
        },
        body,
        ...(context !== undefined ? { context } : {}),
        decision_preview: { body: 'Different excerpt' },
      },
    },
  };
  const encode = (field: Content) => (typeof field === 'string' ? field : JSON.stringify(field));
  const source: MemorySource = {
    role: 'event',
    origin: 'event',
    sourceId: 'event:' + id,
    receivedAt: now,
    text: encode(body) + (context === undefined ? '' : separator + encode(context)),
    sourceConversation: chat,
  };
  return { record, source };
}

test('only a stored event reference can select an event for this check', () => {
  const { source } = fixture('passage');
  assert.equal(linkedEventId(source), id);
  for (const sourceId of ['event:..', 'event:' + id + '/request', 'message:' + id, 'event:']) {
    assert.equal(linkedEventId({ ...source, sourceId }), undefined);
  }
  assert.equal(linkedEventId({ ...source, role: 'user' }), undefined);
  assert.equal(linkedEventId({ ...source, origin: 'session' }), undefined);
});

test('finds repeated text in both fields of a long original and ignores the decision preview', () => {
  const body = '开头'.repeat(20000) + '暂停转账，等确认。' + '尾部'.repeat(5000) + '暂停转账';
  const context = '之前说过暂停转账。';
  const { record, source } = fixture(body, context);
  const fields = eventFields(source, record)!;
  assert.deepEqual(fields, { body, context });
  const { matches, limited } = quoteMatches(fields, '暂停转账');
  assert.equal(limited, false);
  assert.deepEqual(
    matches.map(({ field, start, end }) => [field, start, end]),
    [
      ['body', 40000, 40004],
      ['body', body.length - 4, body.length],
      ['context', 4, 8],
    ],
  );
  assert.equal(quoteExcerpt(fields, matches[0]!).quote, '暂停转账');
  assert.equal(quoteMatches(fields, 'Different excerpt').matches.length, 0);
});

test('a delimiter inside the body is ordinary text, and no match may span the actual boundary', () => {
  const body = 'line 1' + separator + 'line 2';
  const context = 'line 3' + separator + 'line 4';
  const { record, source } = fixture(body, context);
  const fields = eventFields(source, record)!;
  assert.deepEqual(fields, { body, context });
  assert.equal(quoteMatches(fields, 'line 2' + separator + 'line 3').matches.length, 0);
  assert.equal(quoteMatches(fields, 'line 3' + separator + 'line 4').matches[0]?.field, 'context');
  assert.equal(eventFields({ ...source, text: body + '\n' + context }, record), undefined);
});

test('structured event field order may change during transit, but values and stored quote positions must agree', () => {
  const { record, source } = fixture({ z: 'last', a: [null, 1] }, { old: 3, time: 42 });
  record.received.event.body = { a: [null, 1], z: 'last' };
  record.received.event.context = { time: 42, old: 3 };
  assert.deepEqual(eventFields(source, record), {
    body: '{"z":"last","a":[null,1]}',
    context: '{"old":3,"time":42}',
  });
  record.received.event.body = { a: [null, 2], z: 'last' };
  assert.equal(eventFields(source, record), undefined);
  const empty = fixture('', null);
  assert.deepEqual(eventFields(empty.source, empty.record), { body: '', context: 'null' });
});

test('unrelated, stale, edited and incomplete source records cannot confirm an old quote', () => {
  const { record, source } = fixture('invoice', 'earlier text');
  for (const change of [
    { eventId: 'b'.repeat(64) },
    { received: { ...record.received, receive_timestamp: '2026-10-09T17:00:00Z' } },
  ])
    assert.equal(eventFields(source, { ...record, ...change }), undefined);
  for (const change of [{ app: 'other' }, { id: 'elsewhere' }, { connectionId: 'other' }]) {
    assert.equal(
      eventFields({ ...source, sourceConversation: { ...chat, ...change } }, record),
      undefined,
    );
  }
  assert.equal(eventFields({ ...source, text: 'invoice' }, record), undefined);
  record.received.event.context = 'updated text';
  assert.equal(eventFields(source, record), undefined);
  const noContext = fixture('invoice');
  const detail = noContext.record.received.event.client.detail;
  delete detail.source_conversation;
  assert.deepEqual(eventFields(noContext.source, noContext.record), { body: 'invoice' });
  assert.equal(eventFields(source, noContext.record), undefined);
});

test('overlapping occurrences are bounded and surrounding text never cuts a surrogate pair', () => {
  assert.deepEqual(
    quoteMatches({ body: 'aaa' }, 'aa').matches.map((match) => match.start),
    [0, 1],
  );
  assert.equal(quoteMatches({ body: '  ' }, ' ').matches.length, 0);
  const repeated = quoteMatches({ body: 'x'.repeat(maxMatches + 1) }, 'x');
  assert.equal(repeated.matches.length, maxMatches);
  assert.equal(repeated.limited, true);
  assert.equal(quoteMatches({ body: 'x'.repeat(maxMatches) }, 'x').limited, false);
  const fields = { body: '🙂' + 'a'.repeat(179) + 'line' + 'b'.repeat(179) + '🙂' };
  const excerpt = quoteExcerpt(fields, quoteMatches(fields, 'line').matches[0]!);
  assert.deepEqual(excerpt, {
    before: '…' + 'a'.repeat(179),
    quote: 'line',
    after: 'b'.repeat(179) + '…',
  });
});
