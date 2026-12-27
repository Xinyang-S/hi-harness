import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activityNotice,
  activityMessage,
  isActivityMain,
  selectedExcerpt,
  excerptLimit,
} from '../dist/activity-reference.js';
import { runtime } from '../dist/runtime.js';

const reference = { eventId: 'evt', batchId: 'first_1', title: 'Calendar' };
const question = {
  mainId: 'main-a',
  clientMessageId: 'one',
  text: activityMessage(reference.title, '2026-01-01', 'Friday', 'Which deadline changed?'),
  reference,
};
function fixture(overrides = {}) {
  const record = { ...overrides };
  const calls = [];
  const api = runtime(
    {
      forAgent(agent) {
        return {
          async request(path, method = 'GET', body) {
            calls.push({ agent, path, method, body });
            switch (path) {
              case '/v1/chat/conversations/main':
                return { conversationId: 'main-a', purpose: 'main', ...record.main };
              case '/v1/chat/conversations/main-a?limit=1&paged=1':
                return {
                  purpose: 'main',
                  conversationId: 'main-a',
                  status: 'idle',
                  canSend: true,
                  ...record.snapshot,
                };
              case '/v1/chat/conversations/main-a/messages?response=receipt':
                if (record.offline) throw Error('connection lost');
                return { messageId: record.missingReceipt ? '' : 'saved' };
              default:
                throw Error(path);
            }
          },
        };
      },
    },
    'chosen',
  );
  const controller = new AbortController();
  return {
    api: api.activity,
    controller,
    record,
    calls,
    posts: () => calls.filter((c) => c.method === 'POST'),
  };
}

test('matching summaries do not replace the event or decision identity', () => {
  const event = {
    eventId: 'evt',
    received: {
      receive_timestamp: '2026-01-01',
      event: { client: { app: 'Calendar' }, body: { title: 'Release' } },
    },
    evaluation: { batchId: 'first_1' },
  };
  const item = activityNotice(event);
  assert.equal(item.summary, '{"title":"Release"}');
  assert.deepEqual(item.reference, reference);
  assert.deepEqual(activityNotice({ ...event, eventId: 'other' }).reference, {
    ...reference,
    eventId: 'other',
  });
  assert.deepEqual(activityNotice({ ...event, evaluation: { batchId: 'second' } }).reference, {
    ...reference,
    batchId: 'second',
  });
  assert.deepEqual(activityNotice({ ...event, evaluation: null }).reference, {
    eventId: 'evt',
    title: 'Calendar',
  });
  assert.equal(activityNotice({ ...event, eventId: '../evt' }).reference, undefined);
});

test('quote selection uses exact offsets and rejects partial characters and oversized ranges', () => {
  const value = 'private 🔔\nFriday\nprivate';
  const start = value.indexOf('🔔'),
    end = value.lastIndexOf('\n');
  assert.equal(selectedExcerpt(value, start, end), '🔔\nFriday');
  assert.equal(selectedExcerpt(value, start + 1, end), '');
  assert.equal(selectedExcerpt(value, start, start + 1), '');
  assert.equal(selectedExcerpt(value, -1, end), '');
  assert.equal(selectedExcerpt(value, start, value.length + 1), '');
  assert.equal(selectedExcerpt(value, 2, 1), '');
  const long = 'x'.repeat(excerptLimit + 1);
  assert.equal(selectedExcerpt(long, 0, long.length), '');
  assert.equal(selectedExcerpt(long, 1, long.length), long.slice(1));
});

test('the complete user-visible preview includes only selected lines and the question', () => {
  const question = 'Does this affect my meeting?';
  const source = 'outside\nFriday\n> 10 AM\nprivate';
  const excerpt = selectedExcerpt(source, 8, source.lastIndexOf('\n'));
  assert.equal(
    activityMessage('Calendar', 'Friday', excerpt, question),
    'Calendar · Friday\n> Friday\n> > 10 AM\n\n' + question,
  );
  assert.equal(activityMessage('Calendar', 'Friday', excerpt, '  '), '');
  assert.equal(activityMessage('Calendar', 'Friday', '', question), '');
});

test('the authorized Main chat must still be ready and match the reviewed destination', async () => {
  for (const invalid of [
    { main: { purpose: 'history' } },
    { main: { conversationId: 'main-b' } },
    { snapshot: { purpose: 'goal' } },
    { snapshot: { conversationId: 'other' } },
    { snapshot: { canSend: false } },
    { snapshot: { status: 'running' } },
    { snapshot: { status: 'awaiting_approval' } },
  ]) {
    const { api, controller, posts } = fixture(invalid);
    assert.equal(await api.ask(question, controller.signal), 'unavailable');
    assert.deepEqual(posts(), []);
  }
});

test('Main can omit purpose in durable views without allowing goals or history', async () => {
  const views = [
    { purpose: 'history' },
    { purpose: 'goal' },
    { goalId: 'g' },
    { conversationId: 'main-a' },
  ];
  assert.equal(views.find(isActivityMain)?.conversationId, 'main-a');
  const { api, controller, posts } = fixture({
    main: { purpose: undefined },
    snapshot: { purpose: undefined },
  });
  assert.equal(await api.ask(question, controller.signal), 'sent');
  assert.equal(posts().length, 1);
});

test('cancelling during review does not start a turn', async () => {
  const { api, controller, posts, calls } = fixture();
  assert.equal(await api.ask({ ...question, text: '  ' }, controller.signal), 'unavailable');
  assert.deepEqual(calls, []);
  const run = api.ask(question, controller.signal);
  controller.abort();
  assert.equal(await run, 'unavailable');
  assert.deepEqual(posts(), []);
});

test('a retry reuses the original question and reference without copying raw decision content into the message', async () => {
  const { api, controller, record, posts } = fixture({ offline: true });
  assert.equal(await api.ask(question, controller.signal), 'unconfirmed');
  assert.equal(posts().length, 1);
  record.offline = false;
  record.missingReceipt = true;
  assert.equal(await api.ask(question, controller.signal), 'unconfirmed');
  record.missingReceipt = false;
  assert.equal(await api.ask(question, controller.signal), 'sent');
  assert.equal(posts().length, 3);
  for (const post of posts())
    assert.deepEqual(post, {
      agent: 'chosen',
      method: 'POST',
      path: '/v1/chat/conversations/main-a/messages?response=receipt',
      body: {
        text: question.text,
        clientMessageId: 'one',
        eventReference: { eventId: reference.eventId, title: reference.title },
      },
    });
});
