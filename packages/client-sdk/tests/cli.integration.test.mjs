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

test('output settings use a single scoped request and only write supplied rules', async (t) => {
  const path = '/v1/outputs/settings';
  const rules = {
    dailyLimit: 0,
    cooldownMinutes: 1440,
    quietEnabled: true,
    quietStart: 22,
    quietStartMinute: 35,
    quietEnd: 6,
    quietEndMinute: 5,
  };
  const saved = { ...rules, mutedItems: ['private-topic'], reviewModel: null };
  const run = await serve(t, [
    ['GET', path, saved],
    ['POST', path, saved, rules],
    ['POST', path, { ...saved, quietEnabled: false }, { quietEnabled: false }],
    ['POST', path, { ...saved, dailyLimit: 100 }, { dailyLimit: 100 }],
  ]);
  assert.deepEqual(await run('settings', 'output', 'get', '--json'), rules);
  assert.deepEqual(
    await run(
      'settings',
      'output',
      'set',
      '--daily-limit',
      '0',
      '--cooldown-minutes',
      '1440',
      '--quiet-hours',
      '22:35-06:05',
    ),
    rules,
  );
  assert.deepEqual(await run('settings', 'output', 'set', '--quiet-hours=off', '--json'), {
    ...rules,
    quietEnabled: false,
  });
  assert.deepEqual(await run('settings', 'output', 'set', '--daily-limit=100'), {
    ...rules,
    dailyLimit: 100,
  });
});

test('invalid output settings fail before sending any request', async (t) => {
  const run = await serve(t, []);
  for (const args of [
    [],
    ['get', '--daily-limit=1'],
    ['set', '--json'],
    ['set', '--daily-limit=101'],
    ['set', '--daily-limit=-1'],
    ['set', '--daily-limit=5', '--daily-limit=6'],
    ['set', '--cooldown-minutes=1441'],
    ['set', '--cooldown-minutes=1.5'],
    ['set', '--quiet-hours=00:00-00:00'],
    ['set', '--quiet-hours=24:30-05:00'],
    ['set', '--quiet-hours=02:60-08:00'],
    ['set', '--quiet-hours=01:00-12:00', '--bad'],
  ]) {
    await assert.rejects(run('settings', 'output', ...args), {
      code: 1,
      stdout: '',
      stderr: /settings output|--daily-limit|--cooldown-minutes|--quiet-hours|Unknown option/,
    });
  }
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

test('event processing reads and saves only the selected agent processing settings', async (t) => {
  const path = '/v1/decision-settings';
  const original = { mode: 'main', intervalMinutes: 5, revision: null };
  const update = { mode: 'collect', intervalMinutes: 15, revision: 7 };
  const next = { mode: 'dedicated', intervalMinutes: 60, revision: 8 };
  const run = await serve(t, [
    ['GET', path, { processing: original, revision: 22, endpoint: 'private' }],
    [
      'POST',
      path,
      { processing: update, revision: 22 },
      { mode: 'collect', intervalMinutes: 15, expectedRevision: null },
    ],
    [
      'POST',
      path,
      { processing: next, revision: 22 },
      { mode: 'dedicated', intervalMinutes: 60, expectedRevision: 7 },
    ],
  ]);
  assert.deepEqual(await run('settings', 'events', 'get', '--json'), original);
  assert.deepEqual(
    await run(
      'settings',
      'events',
      'set',
      '--mode',
      'collect',
      '--interval-minutes',
      '15',
      '--revision',
      'new',
    ),
    update,
  );
  assert.deepEqual(
    await run(
      'settings',
      'events',
      'set',
      '--revision',
      '7',
      '--mode',
      'dedicated',
      '--interval-minutes',
      '60',
      '--json',
    ),
    next,
  );
});

test('event processing rejects malformed changes and unsupported responses', async (t) => {
  const run = await serve(t, [
    ['GET', '/v1/decision-settings', { revision: 20, provider: 'private' }],
  ]);
  const set = ['set', '--mode', 'main', '--interval-minutes', '30', '--revision', '1'];
  for (const args of [
    ['get', '--mode', 'main'],
    ['get', '--json', '--json'],
    ['set', '--mode', 'main'],
    [...set, '--mode', 'collect'],
    [...set, '--other'],
    [...set, 'extra'],
    set.with(2, 'auto'),
    set.with(4, '10'),
    set.with(6, '0'),
    set.with(6, '9007199254740992'),
    ['get'],
  ]) {
    await assert.rejects(run('settings', 'events', ...args), (error) => {
      assert.equal(error.code, 1);
      assert.equal(error.stdout, '');
      assert.match(
        error.stderr,
        /Usage: hh settings events|Event processing settings unavailable|Unknown option|Unexpected argument/,
      );
      assert.doesNotMatch(error.stderr, /private/);
      return true;
    });
  }
});
