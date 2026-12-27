import test from 'node:test';
import assert from 'node:assert/strict';
import { messageSource, readSource } from '../dist/message-source.js';
import { runtime } from '../dist/runtime.js';

const source = { kind: 'goal', conversationId: 'goal Ω', goalId: 'project', runId: 'run #1' };
const chat = {
  purpose: 'goal',
  title: 'Launch',
  conversationId: source.conversationId,
  goalId: source.goalId,
};
const progress = { role: 'assistant', runId: 'unrelated', source };
const previous = { kind: 'session', conversationId: 'main', runId: 'recap' };
const run = {
  conversationId: source.conversationId,
  runId: source.runId,
  status: 'succeeded',
  startedAt: '2026-12-08T00:00:01Z',
  trigger: { ...previous, summary: '  Launch review  ' },
  messages: [],
};
const read = (record, path = [source]) =>
  readSource(
    { conversations: async () => [chat], sourceRun: async () => record },
    path,
    new AbortController().signal,
  );

test('only explicit assistant sources link, even when ordinary run IDs are present', () => {
  assert.deepEqual(messageSource(progress, 'main'), source);
  const speak = { kind: 'speak', conversationId: 'main', runId: 'r' };
  assert.deepEqual(messageSource({ ...progress, source: speak }, 'main'), speak);
  assert.equal(messageSource({ ...progress, source: speak }, 'other'), undefined);
  assert.equal(messageSource(progress, source.conversationId), undefined);
  assert.equal(messageSource({ ...progress, role: 'user' }, 'main'), undefined);
  for (const bad of [
    undefined,
    { ...source, kind: 'event' },
    { ...source, kind: 'session' },
    { ...source, goalId: '' },
    { ...source, runId: ' ' },
    { ...source, conversationId: '..' },
  ])
    assert.equal(messageSource({ ...progress, source: bad }, 'main'), undefined);
});

test('source lookup uses only the selected agent and exact IDs, including when titles match', async () => {
  const requests = [];
  const api = runtime(
    {
      forAgent: (agent) => ({
        async request(path, method = 'GET') {
          requests.push([agent, method, path]);
          return path === '/v1/conversations'
            ? { items: [{ ...chat, conversationId: 'other', goalId: 'other' }, chat] }
            : run;
        },
      }),
    },
    'owner',
  );
  const result = await readSource(api, [source], new AbortController().signal);
  assert.equal(result.title, 'Launch');
  assert.equal(result.summary, 'Launch review');
  assert.deepEqual(result.previous, previous);
  assert.deepEqual(requests, [
    ['owner', 'GET', '/v1/conversations'],
    ['owner', 'GET', '/v1/chat/conversations/goal%20%CE%A9/runs/run%20%231'],
  ]);
});

test('a missing, reassigned, archived or ambiguous source cannot read a run', async () => {
  for (const items of [
    [],
    [chat, chat],
    [{ ...chat, goalId: 'new' }],
    [{ ...chat, purpose: 'main' }],
    [{ ...chat, sidechatArchived: true }],
  ]) {
    const api = runtime(
      {
        forAgent: () => ({
          async request(path) {
            assert.equal(path, '/v1/conversations');
            return { items };
          },
        }),
      },
      'owner',
    );
    assert.equal(await readSource(api, [source], new AbortController().signal), undefined);
  }
  const stop = new AbortController();
  assert.equal(
    await readSource(
      {
        conversations: async () => {
          stop.abort();
          return [chat];
        },
        sourceRun: assert.fail,
      },
      [source],
      stop.signal,
    ),
    undefined,
  );
  for (const mismatch of [{ conversationId: 'other' }, { runId: 'other' }])
    assert.equal(await read({ ...run, ...mismatch }), undefined);
});

test('only explicit session links extend a trace, up to four different runs', async () => {
  assert.equal((await read(run, [previous, source])).previous, 'cycle');
  assert.equal(
    (
      await read(run, [
        { ...source, runId: 'a' },
        { ...source, runId: 'b' },
        { ...source, runId: 'c' },
        source,
      ])
    ).previous,
    'limit',
  );
  assert.deepEqual(
    (await read(run, [{ ...source, runId: previous.runId }, source])).previous,
    previous,
  );
  for (const trigger of [
    { kind: 'event', summary: 'Received' },
    { kind: 'platform', summary: 'Review' },
    { kind: 'session', summary: 'No link', conversationId: 'other' },
  ]) {
    const result = await read({ ...run, trigger });
    assert.equal(result.previous, undefined);
    assert.equal(result.summary, trigger.summary);
  }
});

test('the summary pairs results by call, marks missing outcomes and omits private payloads', async () => {
  const call = { type: 'tool_call', callId: 'one', name: 'Read', arguments: 'private arguments' };
  const result = {
    type: 'tool_result',
    callId: 'one',
    name: 'Read',
    content: 'private result',
    isError: true,
  };
  const detail = await read({
    ...run,
    trigger: { kind: 'human', messageId: 'private id' },
    recalledMemories: [{ summary: 'private memory' }],
    messages: [
      { content: [{ type: 'text', text: 'private prompt' }, call, { ...call, callId: 'two' }] },
      { content: [result, result, { ...result, callId: 'three', isError: false }] },
    ],
  });
  assert.equal(detail.summary, '');
  assert.deepEqual(detail.tools, {
    items: [{ name: 'Read', count: 3, failed: 1, unconfirmed: 1 }],
    omitted: 0,
  });
  assert.doesNotMatch(JSON.stringify(detail), /private/);
  const many = await read({
    ...run,
    messages: [
      {
        content: Array.from({ length: 30 }, (_, i) => ({
          ...call,
          name: 'tool ' + i,
          callId: String(i),
        })),
      },
    ],
  });
  assert.equal(many.tools.items.length, 12);
  assert.equal(many.tools.omitted, 18);
});
