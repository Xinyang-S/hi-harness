import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const run = (env, ...args) =>
  execute(process.execPath, [cli, 'attention', ...args], { env, timeout: 8000 });

test('attention lists scoped identifiers and counts without marking messages read', async (t) => {
  const base = { conversationId: 'side', createdAt: '2026-11-16T10:00:00Z', requiresAction: false };
  const result = { ...base, kind: 'result', messageId: 'message', runId: 'run' };
  const approval = { ...base, kind: 'approval', approvalId: 'request', requiresAction: true };
  const failure = { ...base, kind: 'failed', goalId: 'goal', requiresAction: true };
  const requests = [];
  const server = createServer((req, res) => {
    requests.push([req.method, req.url, req.headers['x-agent-id'], req.headers.authorization]);
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        runningCount: 3,
        queuedCount: 2,
        activeWork: [{ id: 'work', title: 'private title' }],
        items: [
          { ...result, summary: 'private reply' },
          { ...result, messageId: 'read', seen: true },
          { ...base, kind: 'result' },
          { ...approval, title: 'private question' },
          failure,
        ],
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const env = {
    HH_URL: 'http://127.0.0.1:' + server.address().port,
    HH_API_TOKEN: 'local-fixture',
    HH_AGENT_ID: 'reviewer',
  };
  const counts = {
    runningCount: 3,
    queuedCount: 2,
    actionCount: 2,
    approvalCount: 1,
    resultsWithoutReceipt: 1,
  };
  const page = await run(env, 'list', '--limit', '1', '--action-required', '--json');
  assert.deepEqual(JSON.parse(page.stdout), { ...counts, matchedCount: 2, items: [approval] });
  const all = await run(env, 'list');
  assert.deepEqual(JSON.parse(all.stdout), {
    ...counts,
    matchedCount: 5,
    items: [
      result,
      { ...result, messageId: 'read', seen: true },
      { ...base, kind: 'result' },
      approval,
      failure,
    ],
  });
  const get = ['GET', '/v1/notifications', 'reviewer', 'Bearer local-fixture'];
  assert.deepEqual(requests, [get, get]);
});

test('attention validates options before connecting and documents the command', async () => {
  const { stdout } = await run({}, '--help');
  assert.match(stdout, /hh attention list/);
  for (const args of [
    [],
    ['clear'],
    ['list', 'extra'],
    ['list', '--limit'],
    ['list', '--limit', '0'],
    ['list', '--limit', '101'],
    ['list', '--limit', '1.5'],
    ['list', '--limit', '1', '--limit', '2'],
    ['list', '--json', '--json'],
    ['list', '--action-required=false'],
    ['list', '--unknown'],
  ]) {
    await assert.rejects(run({}, ...args), (err) => {
      assert.equal(err.code, 1);
      assert.equal(err.stdout, '');
      assert.doesNotMatch(err.stderr, /HH_URL|HH_API_TOKEN/);
      return true;
    });
  }
});
