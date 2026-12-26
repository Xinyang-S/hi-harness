import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const run = (env, ...args) =>
  execute(process.execPath, [cli, 'sidechat', ...args], { env, timeout: 8000 });

test('sidechat list reads one scoped page, omits chat content and keeps the Gateway cursor', async (t) => {
  const draft = {
    conversationId: 'draft',
    profileId: 'work',
    createdAt: '2026-01-01T12:00:00Z',
    archived: false,
  };
  const pending = { ...draft, conversationId: 'new', handoff: { status: 'pending' } };
  const received = {
    ...draft,
    conversationId: 'received',
    handoff: { status: 'received', turnId: 'recent', receivedAt: '2026-01-01T12:03:00Z' },
  };
  const reported = {
    ...draft,
    conversationId: 'worker',
    archived: true,
    status: 'review',
    updatedAt: '2026-01-01T12:10:00Z',
    handoff: {
      status: 'reported',
      turnId: 'earlier',
      receivedAt: '2026-01-01T12:05:00Z',
      reportedAt: '2026-01-01T12:06:00Z',
    },
  };
  const first = { sessions: [], pendingOrigins: 1, nextCursor: '-a+/&=?' };
  const pages = [
    { sessions: [{ ...draft, title: 'private draft' }, pending, received], pendingOrigins: 0 },
    first,
    {
      folders: [{ name: 'private folder' }],
      sources: [{ profileId: 'unrelated' }],
      sessions: [
        {
          ...reported,
          title: 'private title',
          summaryLine: 'private prompt',
          repo: '/private/path',
          handoff: { ...reported.handoff, text: 'private result' },
        },
      ],
      pendingOrigins: 0,
    },
  ];
  const requests = [];
  const server = createServer((request, response) => {
    requests.push([
      request.method,
      request.url,
      request.headers['x-agent-id'],
      request.headers.authorization,
    ]);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(pages.shift()));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const env = {
    ...process.env,
    HH_URL: 'http://127.0.0.1:' + server.address().port,
    HH_API_TOKEN: 'test-token',
    HH_AGENT_ID: 'lab',
  };
  const list = async (...args) => JSON.parse((await run(env, 'list', ...args)).stdout);
  assert.deepEqual(await list(), { sessions: [draft, pending, received], pendingOrigins: 0 });
  const empty = await list('--archived', '--limit', '1', '--json');
  assert.deepEqual(empty, first);
  assert.deepEqual(await list('--archived', '--before=' + empty.nextCursor, '--limit=100'), {
    sessions: [reported],
    pendingOrigins: 0,
  });
  assert.deepEqual(requests, [
    ['GET', '/v1/chat/sidechats?limit=20', 'lab', 'Bearer test-token'],
    ['GET', '/v1/chat/sidechats?limit=1&archived=1', 'lab', 'Bearer test-token'],
    [
      'GET',
      '/v1/chat/sidechats?limit=100&before=-a%2B%2F%26%3D%3F&archived=1',
      'lab',
      'Bearer test-token',
    ],
  ]);
});

test('sidechat list validates arguments and shows help without a Gateway', async () => {
  const env = { ...process.env, HH_URL: '', HH_API_TOKEN: '' };
  for (const args of [
    ['list', '--limit=0'],
    ['list', '--limit=101'],
    ['list', '--limit=1.5'],
    ['list', '--limit=1', '--limit=2'],
    ['list', '--before', '  '],
    ['list', '--before=' + 'x'.repeat(161)],
    ['list', '--archived', '--archived'],
    ['list', '--json', '--json'],
    ['list', '--unknown'],
    ['list', 'extra'],
    ['archive'],
  ]) {
    await assert.rejects(run(env, ...args), {
      code: 1,
      stdout: '',
      stderr: /hh sidechat list|--limit|--before|Unknown option|positional argument/i,
    });
  }
  const { stdout } = await run(env, 'list', '--help');
  assert.match(stdout, /hh sidechat list .*--limit .*--before .*--archived.*--json/);
});
