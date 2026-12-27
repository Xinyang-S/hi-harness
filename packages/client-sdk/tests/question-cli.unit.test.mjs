import assert from 'node:assert/strict';
import test from 'node:test';
import { questionCommand } from '../dist/question-cli.js';
import { GatewayClientError } from '../dist/client.js';

const list = ['--conversation', 'conversation'];
const target = [...list, '--run', 'run', '--request', 'question'];
const answer = [...target, '--answers-stdin'];
const request = {
  runId: 'run',
  id: 'question',
  callId: 'internal-only',
  questions: [
    {
      id: 'plan',
      header: 'Which plan?',
      question: 'Review \x1b[2J\u009b\u202e\nthis?',
      options: [{ label: 'A', description: 'First', extra: 'secret' }],
    },
    { id: 'scope', header: 'Scope', question: 'Any notes?', options: null },
  ],
};
const pending = {
  conversationId: 'conversation',
  userInputRequests: [request],
  messages: [{ role: 'assistant', text: 'private' }],
};
const data = JSON.stringify([
  { id: 'scope', skip: true },
  { id: 'plan', answer: '选 A\nwith a note' },
]);
const answers = { plan: { answers: ['选 A\nwith a note'] }, scope: { answers: [] } };
const empty = { ...pending, userInputRequests: [] };
function reply(status = 'accepted', value = answers) {
  return {
    ...empty,
    messages: [
      {
        role: 'user',
        text: 'private',
        userInputReply: {
          runId: 'run',
          requestId: 'question',
          answers: value,
          receipt: { status, reason: 'private' },
        },
      },
    ],
  };
}
async function* stdin(text) {
  const chunk = Buffer.from(text);
  yield chunk.subarray(0, 3);
  yield chunk.subarray(3);
}
function fixture(reads = [pending], send = async () => reply()) {
  const calls = [];
  const client = {
    async get(...args) {
      calls.push(['get', ...args]);
      const next = reads.shift();
      if (!next) throw new Error('private');
      return next;
    },
    async respondUserInput(...args) {
      calls.push(['respond', ...args]);
      return send(...args);
    },
  };
  return {
    calls,
    run: (cmd = 'answer', args = answer, input = data) =>
      questionCommand(cmd, args, () => client, stdin(input)),
  };
}

test('list only current question fields with terminal-safe JSON and no implicit answer', async () => {
  const f = fixture();
  const { ok, output } = await f.run('questions', list);
  assert.equal(ok, true);
  assert.doesNotMatch(output, /private|secret|internal-only|[\u0000-\u001f\u007f-\u009f\u202e]/);
  const { requests } = JSON.parse(output);
  assert.equal(requests[0].requestId, 'question');
  assert.equal(requests[0].questions[0].question, request.questions[0].question);
  assert.deepEqual(requests[0].questions[1].options, []);
  assert.deepEqual(f.calls, [
    ['get', 'conversation', 200, { paged: true, source: 'conversation' }],
  ]);
  assert.deepEqual(JSON.parse((await fixture([empty]).run('questions', list)).output).requests, []);
});

test('answers and skips form one bound operation and only a matching receipt succeeds', async () => {
  const f = fixture();
  const { ok, output } = await f.run();
  assert.equal(ok, true);
  assert.deepEqual(f.calls[1], ['respond', 'conversation', 'run', 'question', answers]);
  assert.deepEqual(JSON.parse(output), {
    conversationId: 'conversation',
    runId: 'run',
    requestId: 'question',
    status: 'accepted',
  });
  const skipped = { plan: { answers: [] }, scope: { answers: [] } };
  const all = fixture([pending], async () => reply('accepted', skipped));
  assert.equal((await all.run('answer', [...target, '--skip'])).ok, true);
  assert.deepEqual(all.calls[1].at(-1), skipped);
  const incomplete = fixture([pending], async () => reply('accepted', { plan: { answers: [] } }));
  assert.equal((await incomplete.run('answer', [...target, '--skip'])).ok, false);
});

test('reject ambiguous options and malformed or oversized UTF-8 without exposing private input', async () => {
  const f = fixture();
  for (const args of [
    target,
    [...answer, '--skip'],
    [...answer, '--run', 'private'],
    [...answer, '--answers-stdin'],
    [...target, '--skip', '--skip'],
    ['--conversation', '..', ...answer.slice(2)],
    [...answer, '--private'],
    [...answer, 'private'],
  ]) {
    await assert.rejects(f.run('answer', args), (e) => !e.message.includes('private'));
  }
  await assert.rejects(f.run('questions', answer), /Usage/);
  for (const value of [
    '',
    '[]',
    'private{',
    Buffer.from([0xc3, 0x28]),
    ' '.repeat(256 * 1024) + data,
    JSON.stringify([{ id: 'plan', answer: 'a'.repeat(32001) }]),
    JSON.stringify([{ id: 'a', skip: false }]),
    JSON.stringify([{ id: 'a', answer: '  ' }]),
    JSON.stringify([{ id: 'a', answer: 'private', skip: true }]),
    JSON.stringify([
      { id: 'a', answer: 'private' },
      { id: 'a', skip: true },
    ]),
  ]) {
    await assert.rejects(
      f.run('answer', answer, value),
      (e) => e.message.includes('UTF-8') && !e.message.includes('private'),
    );
  }
  assert.equal(f.calls.length, 0);
});

test('never dispatch on a changed conversation, request, run, duplicate ID or incomplete set', async () => {
  for (const snapshot of [
    { ...pending, conversationId: 'wrong' },
    {
      ...pending,
      userInputRequests: [{ ...request, questions: [request.questions[0], request.questions[0]] }],
    },
    { ...pending, userInputRequests: [{ ...request, questions: [] }] },
  ]) {
    const f = fixture([snapshot]);
    await assert.rejects(f.run(), /Could not read/);
    assert.equal(f.calls.length, 1);
  }
  for (const snapshot of [
    empty,
    { ...pending, userInputRequests: [request, request] },
    ...['runId', 'id'].map((k) => ({
      ...pending,
      userInputRequests: [{ ...request, [k]: 'other' }],
    })),
  ]) {
    const f = fixture([snapshot]);
    const result = await f.run();
    assert.equal(result.ok, false);
    assert.equal(JSON.parse(result.output).status, 'not_pending');
    assert.equal(f.calls.length, 1);
  }
  for (const value of [
    [{ id: 'plan', answer: 'x' }],
    [
      { id: 'plan', answer: 'x' },
      { id: 'different', skip: true },
    ],
  ]) {
    const f = fixture();
    await assert.rejects(f.run('answer', answer, JSON.stringify(value)), /every question ID/);
    assert.equal(f.calls.length, 1);
  }
});

test('saved replies are never sent again, including rejected and uncertain receipts', async () => {
  for (const status of ['accepted', 'unknown', 'not_supported', 'unrecognized']) {
    const f = fixture([reply(status)]);
    const result = await f.run();
    assert.equal(result.ok, status === 'accepted');
    assert.equal(
      JSON.parse(result.output).status,
      status === 'unrecognized' ? 'unconfirmed' : status,
    );
    assert.doesNotMatch(result.output, /private|选 A/);
    assert.equal(f.calls.length, 1);
  }
  const different = fixture([reply('accepted', { ...answers, scope: { answers: ['different'] } })]);
  assert.equal(JSON.parse((await different.run()).output).status, 'conflict');
  assert.equal(different.calls.length, 1);
});

test('a lost response gets a single read, without replay or trusting an unrelated receipt', async () => {
  const unrelated = reply();
  unrelated.messages[0].userInputReply.requestId = 'different';
  for (const [next, status] of [
    [reply(), 'accepted'],
    [unrelated, 'unconfirmed'],
    [undefined, 'unconfirmed'],
    [reply('unknown'), 'unknown'],
    [pending, 'unconfirmed'],
  ]) {
    const f = fixture([pending, next], async () => {
      throw Error('private');
    });
    const result = await f.run();
    assert.equal(JSON.parse(result.output).status, status);
    assert.equal(result.ok, status === 'accepted');
    assert.deepEqual(
      f.calls.map((call) => call[0]),
      ['get', 'respond', 'get'],
    );
  }
  const wrong = fixture([pending, empty], async () => ({ ...reply(), conversationId: 'another' }));
  assert.equal(JSON.parse((await wrong.run()).output).status, 'unconfirmed');
  const refused = fixture([pending], async () => {
    throw new GatewayClientError(403, 'private', 'private', 'private');
  });
  await assert.rejects(
    refused.run(),
    (e) => e.message.includes('403') && !e.message.includes('private'),
  );
  assert.equal(refused.calls.length, 2);
});
