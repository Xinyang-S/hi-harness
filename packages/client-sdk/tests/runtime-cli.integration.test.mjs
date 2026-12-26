import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);

test('runtime inspection separates configured profiles from live checks and model discovery', async (t) => {
  const calls = [];
  const profile = { profileId: '-lab', kind: 'local-tool', hostId: 'worker' };
  const model = {
    id: 'fast',
    name: 'Fast',
    source: 'native',
    provider: 'local',
    isDefault: true,
    reasoningEffort: 'high',
    reasoningEfforts: ['medium', 'high'],
    defaultReasoningEffort: 'medium',
  };
  const server = createServer((req, res) => {
    calls.push([req.method, req.url, req.headers.authorization, req.headers['x-agent-id']]);
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/runtime-profiles/-lab/models') {
      res.end(
        JSON.stringify([
          { ...model, unavailableJumpUrl: 'omitted' },
          { ...model, configurationId: 'second', source: 'custom', available: false },
        ]),
      );
    } else if (req.url === '/v1/runtime-profiles/missing/models') {
      res.writeHead(404);
      res.end(JSON.stringify({ error: { code: 'not_found', message: 'omitted' } }));
    } else {
      res.end(
        JSON.stringify([
          {
            ...profile,
            availability: 'unavailable',
            recovering: true,
            unavailableReason: 'omitted',
            capabilities: {},
          },
        ]),
      );
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const env = {
    ...process.env,
    HH_URL: 'http://127.0.0.1:' + server.address().port,
    HH_API_TOKEN: 'test',
    HH_AGENT_ID: 'lab',
  };
  const run = async (...args) => {
    const { stdout } = await execute(process.execPath, [cli, 'runtime', ...args], {
      env,
      timeout: 8000,
    });
    return JSON.parse(stdout);
  };
  assert.deepEqual(await run('list'), [profile]);
  assert.deepEqual(await run('list', '--kind', 'local-tool', '--json'), [profile]);
  assert.deepEqual(await run('list', '--probe', '--kind=local-tool'), [
    { ...profile, availability: 'unavailable', recovering: true },
  ]);
  assert.deepEqual(await run('models', '--profile=-lab', '--json'), [
    model,
    { ...model, configurationId: 'second', source: 'custom', available: false },
  ]);
  await assert.rejects(run('models', '--profile', 'missing'), (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, '');
    assert.match(error.stderr, /404/);
    assert.doesNotMatch(error.stderr, /omitted/);
    return true;
  });
  assert.deepEqual(
    calls,
    [
      '/v1/runtime-profiles?view=selection',
      '/v1/runtime-profiles?kind=local-tool&view=selection',
      '/v1/runtime-profiles?kind=local-tool',
      '/v1/runtime-profiles/-lab/models',
      '/v1/runtime-profiles/missing/models',
    ].map((url) => ['GET', url, 'Bearer test', 'lab']),
  );
});

test('invalid runtime options fail before loading a Gateway connection', async () => {
  for (const args of [
    [],
    ['list', '--kind', 'bad kind'],
    ['list', '--kind=pi', '--kind=codex'],
    ['list', '--probe', '--probe'],
    ['list', 'extra'],
    ['list', '--profile=local'],
    ['models'],
    ['models', '--kind=pi'],
    ['models', '--profile=..'],
    ['models', '--profile=a/b'],
    ['models', '--profile=a', '--profile=b'],
    ['models', '--profile=a', '--probe'],
    ['list', '--json', '--json'],
  ]) {
    await assert.rejects(
      execute(process.execPath, [cli, 'runtime', ...args], { env: {}, timeout: 8000 }),
      { code: 1, stdout: '', stderr: /Usage: hh runtime/ },
    );
  }
});
