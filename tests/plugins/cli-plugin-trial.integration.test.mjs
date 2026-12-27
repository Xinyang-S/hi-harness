import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, appendFile, cp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { pnpmCommand } from '../../scripts/dev/workspaces.mjs';
import { runtime, token, other } from '../support/npm-runtime.mjs';
import { testDirectory } from '../support/test-directory.mjs';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../../packages/client-sdk/dist/cli.js', import.meta.url));
function commands(cwd, url, credential = token, agentId = '') {
  return async (...args) => {
    const env = { ...process.env, HH_URL: url, HH_API_TOKEN: credential, HH_AGENT_ID: agentId };
    const { stdout } = await exec(process.execPath, [cli, 'plugin', ...args], { cwd, env });
    assert.ok(!stdout.includes(credential));
    return JSON.parse(stdout);
  };
}

test('review a relative module locally, bind trust to its bytes and account, and stop only the selected instance', async (t) => {
  const root = await testDirectory('trial-cli-');
  await cp(new URL('../fixtures/clock/', import.meta.url), root, { recursive: true });
  const marker = join(root, 'loaded');
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  pkg.files.push('helper.js', 'unused.txt');
  await writeFile(join(root, 'package.json'), JSON.stringify(pkg));
  await writeFile(join(root, 'unused.txt'), 'outside the module graph');
  const helper = join(root, 'helper.js');
  await writeFile(
    helper,
    "import {writeFileSync} from 'node:fs';writeFileSync(" +
      JSON.stringify(marker) +
      ",'executed');",
  );
  await appendFile(join(root, 'index.js'), "\nimport './helper.js';\n");
  const service = await runtime(t, () => assert.fail('No registry installation'));
  const run = commands(root, service.url);
  const review = await run('trial', 'review', '.');
  assert.deepEqual(
    review.files.map((f) => f.path),
    ['helper.js', 'index.js', 'package.json', 'ui/index.js', 'ui/style.css'],
  );
  assert.deepEqual(review.permissions, ['tools:register', 'http:register']);
  assert.equal(review.target.accountId, 'owner');
  assert.equal(review.target.agentId, 'default');
  assert.ok(!JSON.stringify(review).includes(marker));
  const start = ['trial', 'start', '.', '--trust', review.reviewId];
  const member = commands(root, service.url, other);
  await assert.rejects(member(...start), /target changed/);
  const memberReview = await member('trial', 'review', '.');
  await assert.rejects(
    member('trial', 'start', '.', '--trust', memberReview.reviewId),
    /403 forbidden/,
  );
  await appendFile(helper, '\n// updated');
  await assert.rejects(run(...start), /target changed/);
  await assert.rejects(access(marker), { code: 'ENOENT' });
  const next = await run('trial', 'review', '.');
  const startUpdated = ['trial', 'start', '.', '--trust', next.reviewId];
  const installed = await run(...startUpdated);
  assert.equal(installed.state, 'enabled');
  assert.equal(await readFile(marker, 'utf8'), 'executed');
  const { pluginId } = installed;
  const info = await run('info', pluginId);
  assert.equal(info.trial.sourceFingerprint, next.sourceFingerprint);
  assert.ok(info.installationId);
  const stop = ['trial', 'stop', pluginId, info.installationId];
  await assert.rejects(run('trial', 'stop', pluginId), /Usage/);
  assert.equal((await run(...stop)).stopped, true);
  await run(...startUpdated);
  await assert.rejects(run(...stop), /Gateway request failed/);
  const replacement = await run('info', pluginId);
  assert.notEqual(replacement.installationId, info.installationId);
  assert.equal(replacement.state, 'enabled');
  await run('trial', 'stop', pluginId, replacement.installationId);
  assert.equal(
    (await run('list')).some((p) => p.id === pluginId),
    false,
  );
});

test('review reads only the target, scopes uploads and stops before activation on review disagreement', async (t) => {
  const root = fileURLToPath(new URL('../fixtures/clock/', import.meta.url));
  const calls = [];
  let selected = 'first';
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const body = parts.length ? JSON.parse(Buffer.concat(parts)) : undefined;
    calls.push({ method: req.method, path: req.url, agent: req.headers['x-agent-id'], body });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/status')
      res.end(
        JSON.stringify({ scope: { tenantId: 'test', accountId: 'owner', agentId: selected } }),
      );
    else
      res.end(
        JSON.stringify({
          name: '@example/clock',
          version: '1.2.3',
          pluginId: 'test-clock',
          kind: 'extension',
          permissions: ['different'],
        }),
      );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const run = commands(root, 'http://127.0.0.1:' + server.address().port);
  const { reviewId } = await run('trial', 'review', '.');
  assert.deepEqual(
    calls.map((c) => [c.method, c.path]),
    [['GET', '/v1/status']],
  );
  const start = ['trial', 'start', '.', '--trust', reviewId];
  selected = 'second';
  await assert.rejects(run(...start), /target changed/);
  assert.equal(calls.filter((c) => c.body).length, 0);
  selected = 'first';
  await assert.rejects(run(...start), /review differs/);
  const posts = calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].agent, 'first');
  assert.equal(posts[0].path, '/v1/plugins/install');
  assert.equal(posts[0].body.inspect, true);
  assert.equal(posts[0].body.trial.files.length, 4);
});

test('trial review of a packed archive omits unreferenced entries and runs a generated extension', async (t) => {
  const root = await testDirectory('trial-archive-');
  const service = await runtime(t, () => assert.fail('No registry installation'));
  const run = commands(root, service.url);
  const { pluginId, version } = await run('create', '@example/cli-panel');
  const project = join(root, pluginId);
  await writeFile(join(project, 'README.md'), 'not for upload');
  const [cmd, args] = pnpmCommand(['pack', '--pack-destination', root]);
  await exec(cmd, args, { cwd: project });
  const archive = 'example-cli-panel-' + version + '.tgz';
  const preview = await run('trial', 'review', archive);
  assert.equal(preview.pluginId, pluginId);
  assert.ok(!preview.files.some((f) => f.path === 'README.md'));
  assert.equal(
    (await run('trial', 'start', archive, '--trust', preview.reviewId)).pluginId,
    pluginId,
  );
  assert.ok((await service.chat().pluginUi('desktop')).items.some((i) => i.pluginId === pluginId));
  await run('trial', 'stop', pluginId, (await run('info', pluginId)).installationId);
});
