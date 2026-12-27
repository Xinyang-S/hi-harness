import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readConfig, startRuntimeService } from '../../apps/runtime-service/dist/index.js';
import { testDirectory } from '../support/test-directory.mjs';

const execute = promisify(execFile);
const cli = fileURLToPath(new URL('../../packages/client-sdk/dist/cli.js', import.meta.url));
const peer = fileURLToPath(
  new URL('../../packages/harness-adapter/tests/fixtures/acp-agent.mjs', import.meta.url),
);

test('the CLI finds a second-page DSH session and opens one reusable summary-only side chat', async (t) => {
  const root = await testDirectory('history-cli-');
  const runtimeConfigPath = join(root, 'profiles.json');
  const profileId = 'fixture-dsh';
  const token = 'history-cli-local-test-token';
  const profiles = [
    {
      profileId,
      kind: 'dsh',
      cwd: root,
      command: process.execPath,
      commandArgs: [peer, 'deepseek-harness-acp'],
    },
  ];
  await writeFile(runtimeConfigPath, JSON.stringify({ profiles }));
  const service = await startRuntimeService(
    readConfig(
      {},
      {
        version: 1,
        logLevel: 'silent',
        gateway: { port: 0 },
        runtimeConfigPath,
        storage: { dataRoot: root },
        agent: { config: { workspaceRoot: join(root, 'agents') } },
        accounts: [{ tenantId: 'test', accountId: 'owner', token }],
      },
    ),
  );
  t.after(() => service.stop());
  async function run(...args) {
    const { stdout } = await execute(process.execPath, [cli, 'history', ...args], {
      env: { ...process.env, HH_URL: service.url, HH_API_TOKEN: token, HH_AGENT_ID: '' },
      timeout: 15000,
    });
    return JSON.parse(stdout);
  }
  assert.ok((await run('sources')).sources.some((s) => s.profileId === profileId));
  const first = await run('list', '--profile', profileId, '--query', 'Second');
  assert.equal(first.pages[0].items.length, 0);
  assert.equal(first.pages[0].nextCursor, 'page-2');
  const filters = ['--profile', profileId, '--query', 'Second', '--cursor', 'page-2'];
  const second = await run('list', ...filters);
  const item = second.pages[0].items[0];
  assert.equal(item.title, 'Second page DSH session');
  assert.equal(item.cwd, undefined);
  assert.equal(second.pages[0].supportsTranscript, false);
  const args = ['open', ...filters, '--selection', item.selection];
  const opened = await run(...args);
  assert.equal(opened.status, 'opened');
  assert.equal(opened.summaryOnly, true);
  assert.deepEqual(await run(...args), opened);
  const saved = await fetch(
    service.url + '/v1/chat/conversations/' + encodeURIComponent(opened.conversationId),
    { headers: { authorization: 'Bearer ' + token } },
  );
  assert.equal(saved.status, 200);
  const snapshot = await saved.json();
  assert.equal(snapshot.nativeSessionId, 'history-page-2-session');
  assert.equal(snapshot.messages.length, 0);
  assert.equal(snapshot.runId, undefined);
});
