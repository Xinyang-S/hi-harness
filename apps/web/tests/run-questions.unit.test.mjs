import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from '../dist/runtime.js';
import {
  pendingQuestions,
  buildAnswers,
  answerRequest,
  requestKey,
} from '../dist/run-questions.js';

const request = {
  runId: 'run',
  id: 'ask',
  callId: 'tool',
  questions: [
    {
      id: 'first',
      header: 'Review',
      question: 'Which layout?',
      options: [
        { label: 'Desktop', description: 'Wide' },
        { label: 'Mobile', description: 'Narrow' },
      ],
    },
    { id: 'second', header: 'Notes', question: 'Anything else?' },
  ],
};
const snapshot = {
  conversationId: 'chat',
  runId: 'run',
  status: 'running',
  events: [],
  messages: [],
  userInputRequests: [request],
};
const answers = {
  first: { answers: ['Mobile'] },
  second: { answers: ['Keep line 1\n and line 2.'] },
};
const saved = (status = 'accepted', values = answers) => ({
  ...snapshot,
  messages: [
    { userInputReply: { runId: 'run', requestId: 'ask', receipt: { status }, answers: values } },
  ],
});
const current = () => true;
const perform = (api, action = 'send', alive = current) =>
  answerRequest(api, 'chat', request, answers, action, alive);

test('only active, well-formed questions with distinct IDs on the current run can be answered', () => {
  assert.deepEqual(pendingQuestions(snapshot), [request]);
  assert.deepEqual(pendingQuestions({ ...snapshot, status: 'awaiting_approval' }), [request]);
  for (const row of [
    { ...snapshot, status: 'succeeded' },
    { ...snapshot, runId: 'different' },
    saved('unknown'),
    { ...snapshot, userInputRequests: [request, request] },
    { ...snapshot, userInputRequests: [{ ...request, questions: [] }] },
    {
      ...snapshot,
      userInputRequests: [{ ...request, questions: [request.questions[0], request.questions[0]] }],
    },
  ])
    assert.deepEqual(pendingQuestions(row), []);
  assert.equal(
    pendingQuestions({ ...snapshot, userInputRequests: [request, { ...request, id: 'second' }] })
      .length,
    2,
  );
});

test('explicit choices, exact free text and skips produce distinct SDK answer values', () => {
  const picked = { choice: 1, text: 'typed first' };
  const free = { choice: 'text', text: answers.second.answers[0] };
  const skip = { choice: 'skip', text: 'hidden' };
  assert.deepEqual(buildAnswers(request, [picked, free]), answers);
  assert.deepEqual(buildAnswers(request, [picked, skip]), {
    first: answers.first,
    second: { answers: [] },
  });
  for (const list of [
    [],
    [picked],
    [{ ...picked, choice: 2 }, free],
    [picked, { ...free, text: '  ' }],
    [picked, { ...free, text: 'x'.repeat(32001) }],
  ]) {
    assert.equal(buildAnswers(request, list), null);
  }
  assert.equal(
    buildAnswers(request, [picked, { ...free, text: 'x'.repeat(32000) }]).second.answers[0].length,
    32000,
  );
  const special = buildAnswers(
    { ...request, questions: [{ ...request.questions[0], id: '__proto__' }] },
    [picked],
  );
  assert.ok(Object.hasOwn(special, '__proto__'));
  assert.deepEqual(special.__proto__, answers.first);
});

test('verify the exact prompt, options, run and conversation before sending', async () => {
  const changed = {
    ...request,
    questions: [
      { ...request.questions[0], options: [{ label: 'Mobile', description: 'Different' }] },
      request.questions[1],
    ],
  };
  assert.notEqual(requestKey(request), requestKey(changed));
  for (const fresh of [
    { ...snapshot, conversationId: 'other' },
    { ...snapshot, runId: 'old' },
    { ...snapshot, status: 'failed' },
    { ...snapshot, userInputRequests: [changed] },
    saved('accepted', { first: { answers: [] }, second: answers.second }),
  ]) {
    const api = {
      snapshot: async () => fresh,
      respondUserInput: () => assert.fail('stale submission'),
    };
    assert.equal(await perform(api), 'changed');
  }
  let active = true;
  const api = {
    snapshot: async () => {
      active = false;
      return snapshot;
    },
    respondUserInput: () => assert.fail('sent after switch'),
  };
  assert.equal(await perform(api, 'send', () => active), 'cancelled');
});

test('Web runtime posts the reviewed payload exactly once in the selected scope', async () => {
  const calls = [];
  const api = runtime(
    {
      forAgent: (agent) => ({
        request: async (path, method = 'GET', body) => {
          calls.push([agent, path, method, body]);
          return method === 'GET' ? snapshot : saved();
        },
      }),
    },
    'blue',
  );
  assert.equal(await perform(api), 'accepted');
  assert.deepEqual(calls, [
    ['blue', '/v1/chat/conversations/chat?limit=40&paged=1', 'GET', undefined],
    [
      'blue',
      '/v1/chat/conversations/chat/user-input',
      'POST',
      { runId: 'run', requestId: 'ask', answers },
    ],
  ]);
});

test('a lost response requires a read-only check and never repeats a saved answer', async () => {
  let latest = snapshot;
  let writes = 0;
  const api = {
    snapshot: async () => latest,
    respondUserInput: async () => {
      writes++;
      latest = saved('unknown');
      throw Error('offline');
    },
  };
  assert.equal(await perform(api), 'uncertain');
  assert.equal(await perform(api, 'check'), 'recorded');
  assert.equal(await perform(api), 'recorded');
  latest = saved();
  assert.equal(await perform(api, 'check'), 'accepted');
  latest = snapshot;
  assert.equal(await perform(api, 'check'), 'pending');
  assert.equal(writes, 1);
});

test('an unavailable initial read and an inconclusive submission stay distinct', async () => {
  const offline = {
    snapshot: async () => {
      throw Error('offline');
    },
    respondUserInput: () => assert.fail(),
  };
  assert.equal(await perform(offline), 'verifyFailed');
  const missing = {
    snapshot: async () => snapshot,
    respondUserInput: async () => ({ ...snapshot, userInputRequests: [] }),
  };
  assert.equal(await perform(missing), 'uncertain');
});
