import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const catalog = '/v1/chat/skills';
const name = 'release-checks';
const builtin = { name, description: 'Release steps', source: 'builtin', enabled: false };
const workspace = {
  ...builtin,
  description: 'Team release notes',
  source: 'workspace',
  overridden: true,
};
const synced = {
  name: '团队 Skill',
  description: 'Review',
  displayName: '工作流程',
  source: 'company+sync',
  enabled: true,
};
const items = [builtin, workspace, synced];

async function fixture(t, responses) {
  const paths = [];
  const server = createServer((req, res) => {
    paths.push([req.method, req.url, req.headers.authorization, req.headers['x-agent-id']]);
    const [, body, code = 200] = responses[paths.length - 1] ?? ['', {}, 500];
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.deepEqual(
      paths,
      responses.map(([path]) => ['GET', path, 'Bearer demo-account', 'demo-agent']),
    );
  });
  const env = {
    ...process.env,
    HH_URL: 'http://127.0.0.1:' + server.address().port,
    HH_AGENT_ID: 'demo-agent',
    HH_API_TOKEN: 'demo-account',
  };
  return (...args) => execute(process.execPath, [cli, 'skill', ...args], { env, timeout: 12000 });
}

test('list counts duplicate names before filtering, keeping the winner and disabled state separate', async (t) => {
  const run = await fixture(t, [
    [catalog, { items: [builtin, { ...workspace, internal: 'omit this' }, synced] }],
    [catalog, { items }],
    [catalog, { items }],
    [catalog, { items: [] }],
  ]);
  const list = async (...args) => JSON.parse((await run('list', ...args)).stdout).items;
  assert.deepEqual(
    await list(
      '--duplicates',
      '--source',
      'workspace',
      '--state',
      'overridden',
      '--query',
      'RELEASE',
    ),
    [
      {
        name,
        description: workspace.description,
        source: 'workspace',
        state: 'overridden',
        copies: 2,
        preferredSource: 'builtin',
      },
    ],
  );
  assert.deepEqual(
    (await list('--state', 'disabled')).map((x) => x.source),
    ['builtin'],
  );
  assert.deepEqual(
    (await list('--query', '流程')).map((x) => x.name),
    [synced.name],
  );
  assert.deepEqual(await list(), []);
});

test('show pins the catalog source and emits lossless single-line JSON without terminal controls', async (t) => {
  const text = 'Original 中文\r\n\u001b[31mwarning\u009b2J\u202e\u2068\u2028\u2029';
  const run = await fixture(t, [
    [catalog, { items }],
    [
      catalog + '/' + encodeURIComponent(synced.name) + '?source=company%2Bsync',
      { name: synced.name, text, root: 'private' },
    ],
    [catalog, { items }],
    [catalog + '/' + name + '?source=workspace', { name, text }],
  ]);
  const { stdout } = await run('show', synced.name);
  assert.doesNotMatch(stdout.trimEnd(), /[\r\n\u001b\u009b\u202e\u2068\u2028\u2029]/u);
  assert.deepEqual(JSON.parse(stdout), {
    name: synced.name,
    source: synced.source,
    state: 'enabled',
    text,
  });
  const copy = JSON.parse((await run('show', name, '--source', 'workspace')).stdout);
  assert.equal(copy.state, 'overridden');
  assert.equal(copy.text, text);
});

test('compare reads exactly the requested copies in order without printing unchanged text', async (t) => {
  const run = await fixture(t, [
    [catalog, { items }],
    [catalog + '/' + name + '?source=workspace', { name, text: 'Common\nFirst\nKeep\nEnd' }],
    [catalog + '/' + name + '?source=builtin', { name, text: 'Common\nSecond\nKeep\nEnd\n' }],
  ]);
  const { stdout } = await run('compare', name, '--from', 'workspace', '--to', 'builtin');
  assert.deepEqual(JSON.parse(stdout), {
    name,
    from: { source: 'workspace', state: 'overridden' },
    to: { source: 'builtin', state: 'disabled' },
    identical: false,
    detail: 'lines',
    changes: [
      { fromLine: 2, toLine: 2, removed: ['First\n'], added: ['Second\n'] },
      { fromLine: 4, toLine: 4, removed: ['End'], added: ['End\n'] },
    ],
  });
});

test('ambiguous names, missing copies and invalid metadata never fall back to a document read', async (t) => {
  const run = await fixture(t, [
    [catalog, { items }],
    [catalog, { items }],
    [catalog, { items }],
    [catalog, { items: [{ ...builtin, source: '' }] }],
  ]);
  await assert.rejects(run('show', name), /--source/);
  await assert.rejects(run('show', 'unmanaged'), /not found/);
  await assert.rejects(run('compare', name, '--from', 'workspace', '--to', 'unknown'), /not found/);
  await assert.rejects(run('show', name), /Unexpected skill catalog/);
});

test('disappearing or mismatched sources do not leak partial results, server messages or paths', async (t) => {
  const secret = 'private copy\u001b[31m';
  const run = await fixture(t, [
    [catalog, { items }],
    [catalog + '/' + name + '?source=builtin', { name, text: secret }],
    [
      catalog + '/' + name + '?source=workspace',
      { error: { message: secret, code: secret, requestId: secret } },
      404,
    ],
    [catalog, { items }],
    [catalog + '/' + name + '?source=workspace', { name: 'other', text: secret }],
    [catalog, secret, 500],
  ]);
  for (const args of [
    ['compare', name, '--from', 'builtin', '--to', 'workspace'],
    ['show', name, '--source', 'workspace'],
    ['list'],
  ])
    await assert.rejects(run(...args), (error) => {
      assert.equal(error.code, 1);
      assert.equal(error.stdout, '');
      assert.doesNotMatch(error.stderr, /private|demo-account|\u001b/u);
      assert.match(error.stderr, /failed|Unexpected/);
      return true;
    });
});

test('malformed options, unsupported operations and path-like names fail before any request', async (t) => {
  const run = await fixture(t, []);
  for (const args of [
    ['install', name],
    ['list', 'extra'],
    ['list', '--state', 'missing'],
    ['list', '--query', ' '],
    ['show', name, '--source', 'a', '--source', 'b'],
    ['show', '../SKILL.md'],
    ['show', 'C:\\Folder\\SKILL.md'],
    ['show', name, '--duplicates'],
    ['compare', name, '--from', 'a'],
    ['compare', name, '--from', 'a', '--to', 'a'],
  ])
    await assert.rejects(run(...args), { code: 1 });
});
