import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const token = 'cli-test-account-token';

async function serve(t, responses) {
  const remaining = [...responses];
  const server = createServer(async (request, response) => {
    try {
      const [method, path, output, expectedBody] = remaining.shift();
      assert.equal(request.method, method);
      assert.equal(request.url, path);
      assert.equal(request.headers.authorization, 'Bearer ' + token);
      assert.equal(request.headers['x-agent-id'], 'test-agent');
      if (expectedBody) {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        assert.deepEqual(JSON.parse(Buffer.concat(chunks)), expectedBody);
      }
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(output));
    } catch (error) {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: 'unexpected_request' } }));
      t.diagnostic(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env,
    HH_URL: 'http://127.0.0.1:' + server.address().port,
    HH_API_TOKEN: token,
    HH_AGENT_ID: 'test-agent',
  };
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.equal(remaining.length, 0);
  });
  return async (...args) => {
    const { stdout } = await execute(process.execPath, [cli, ...args], { env, timeout: 8000 });
    return JSON.parse(stdout);
  };
}

test('goal and schedule inspection returns one scoped page and preserves opaque cursors', async (t) => {
  const goal = { goalId: 'goal-1', title: 'Release', state: 'active' };
  const schedule = { scheduleId: 'daily', goalId: goal.goalId };
  const page = { items: [goal], nextCursor: 'a+/&=?', version: '3' };
  const runs = {
    items: [
      { plannedAt: '2026-05-01T09:00:00.000Z', conversationId: 'chat-1', state: 'succeeded' },
    ],
  };
  const run = await serve(t, [
    ['GET', '/v1/goals?limit=1', page],
    ['GET', '/v1/goals?limit=100&cursor=a%2B%2F%26%3D%3F', { items: [] }],
    ['GET', '/v1/goals/goal-1', goal],
    ['GET', '/v1/schedules?limit=100&goalId=goal-1', { items: [schedule] }],
    ['GET', '/v1/schedules?limit=100&cursor=a%2B%2F%26%3D%3F', { items: [] }],
    ['GET', '/v1/schedules/daily/runs?cursor=a%2B%2F%26%3D%3F', runs],
  ]);
  const first = await run('goal', 'list', '--limit', '1', '--json');
  assert.deepEqual(first, page);
  assert.deepEqual(await run('goal', 'list', '--cursor', first.nextCursor), { items: [] });
  assert.deepEqual(await run('goal', 'get', goal.goalId), goal);
  assert.deepEqual(await run('schedule', 'list', '--goal', goal.goalId), { items: [schedule] });
  assert.deepEqual(await run('schedule', 'list', '--cursor', page.nextCursor), { items: [] });
  assert.deepEqual(await run('schedule', 'runs', 'daily', '--cursor', page.nextCursor), runs);
});

test('invalid inspection arguments fail before any Gateway request', async (t) => {
  const run = await serve(t, []);
  for (const args of [
    ['goal', 'list', '--limit', '0'],
    ['goal', 'list', '--limit', '101'],
    ['goal', 'list', '--cursor', '  '],
    ['goal', 'get', '..'],
    ['goal', 'get', 'a', 'b'],
    ['schedule', 'list', '--goal', ''],
    ['schedule', 'runs'],
    ['schedule', 'runs', 'a', '--goal', 'b'],
  ]) {
    await assert.rejects(run(...args), (error) => {
      assert.equal(error.code, 1);
      assert.equal(error.stdout, '');
      assert.match(error.stderr, /Usage: hh (goal|schedule)|--limit|--cursor|--goal/);
      return true;
    });
  }
});

const sourcePath = '/v1/chat/conversations/source';
const userMessage = { id: 'message-id', role: 'user', clientMessageId: 'request-id' };
const generated = {
  memoryId: 'generated-record',
  origin: 'memory-compress',
  content: 'Checklist R17',
  evidence: [{ sourceId: 'message:message-id' }],
};

test('generation verifies the exact source message across wiki pages', async (t) => {
  const run = await serve(t, [
    [
      'POST',
      '/v1/chat/history-sessions/create',
      { conversationId: 'source' },
      { profileId: 'codex', clientConversationId: 'request-id' },
    ],
    [
      'POST',
      sourcePath + '/messages',
      { messages: [userMessage] },
      { text: 'My release checklist is R17.', clientMessageId: 'request-id' },
    ],
    [
      'GET',
      '/v1/chat/memory-documents?limit=100',
      {
        items: [{ ...generated, evidence: [{ sourceId: 'message:unrelated' }] }],
        nextCursor: '100',
      },
    ],
    ['GET', '/v1/chat/memory-documents?cursor=100&limit=100', { items: [generated] }],
  ]);
  assert.deepEqual(
    await run(
      'memory',
      'generate',
      '--profile',
      'codex',
      '--request-id',
      'request-id',
      '--text',
      'My release checklist is R17.',
    ),
    {
      status: 'generated',
      conversationId: 'source',
      requestId: 'request-id',
      messageId: 'message-id',
      entries: [generated],
    },
  );
});

test('recall preserves partial results and Chat reads only the run started by its message', async (t) => {
  const recall = {
    partial: true,
    rerank: { state: 'unavailable', reason: 'jev_not_available' },
    items: [{ content: 'Checklist R17' }],
  };
  const run = await serve(t, [
    ['POST', '/v1/memories/recall', recall, { query: 'checklist', mode: 'keyword', topK: 3 }],
    ['GET', '/v1/chat/conversations/main', { conversationId: 'source' }],
    [
      'POST',
      sourcePath + '/messages',
      {
        messages: [
          userMessage,
          {
            role: 'assistant',
            source: { kind: 'speak', conversationId: 'source', runId: 'wanted' },
            text: 'R17',
          },
          { role: 'assistant', runId: 'other', text: 'Unrelated reply' },
        ],
        runs: [
          {
            runId: 'wanted',
            status: 'succeeded',
            trigger: { kind: 'human', messageId: 'message-id' },
          },
          {
            runId: 'other',
            status: 'failed',
            trigger: { kind: 'human', messageId: 'another-user-message' },
          },
        ],
      },
      { text: 'Which checklist?', clientMessageId: 'request-id' },
    ],
    [
      'GET',
      sourcePath + '/runs/wanted',
      {
        status: 'succeeded',
        messages: [
          {
            role: 'assistant',
            phase: 'commentary',
            content: [{ type: 'text', text: 'Checking...' }],
          },
        ],
      },
    ],
  ]);
  assert.deepEqual(
    await run('memory', 'recall', '--mode', 'keyword', '--query', 'checklist', '--top-k', '3'),
    recall,
  );
  assert.deepEqual(
    await run('chat', 'send', '--request-id', 'request-id', '--text', 'Which checklist?'),
    {
      status: 'succeeded',
      conversationId: 'source',
      requestId: 'request-id',
      messageId: 'message-id',
      runId: 'wanted',
      reply: 'R17',
    },
  );
});
