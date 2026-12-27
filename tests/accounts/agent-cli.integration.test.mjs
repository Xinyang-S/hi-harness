import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readConfig, startRuntimeService } from '../../apps/runtime-service/dist/index.js';
import { createGatewayClient } from '../../packages/client-sdk/dist/index.js';
import { testDirectory } from '../support/test-directory.mjs';

const cli = fileURLToPath(new URL('../../packages/client-sdk/dist/cli.js', import.meta.url));
const execute = promisify(execFile);

test('hh agent lists, creates, retries and renames within the signed-in account', async (t) => {
  const root = await testDirectory('hh-agent-cli-');
  const accounts = ['owner', 'other'].map((accountId) => ({
    tenantId: 'test',
    accountId,
    token: randomUUID(),
  }));
  const config = readConfig(
    {},
    {
      version: 1,
      logLevel: 'silent',
      storage: { dataRoot: root },
      gateway: { port: 0 },
      accounts,
    },
    { cwd: root },
  );
  let service = await startRuntimeService(config);
  t.after(async () => service.stop());
  function agent(account, agentId = '') {
    return async (...args) => {
      const { stdout } = await execute(process.execPath, [cli, 'agent', ...args], {
        env: {
          ...process.env,
          HH_URL: service.url,
          HH_API_TOKEN: account.token,
          HH_AGENT_ID: agentId,
        },
        timeout: 20000,
      });
      return JSON.parse(stdout);
    };
  }
  const owner = agent(accounts[0]);
  const other = agent(accounts[1]);
  const initial = await owner('list');
  assert.equal(initial.selectedAgentId, 'default');
  assert.deepEqual(
    initial.items.map((item) => item.agentId),
    ['default'],
  );
  const create = ['create', '--name', '发布复核', '--request-id', 'review.release-01'];
  const [first, second] = await Promise.all([owner(...create), owner(...create)]);
  assert.equal(first.agentId, second.agentId);
  assert.equal(first.requestId, 'review.release-01');
  assert.equal(first.name, '发布复核');
  const selected = agent(accounts[0], first.agentId);
  const directory = await selected('list');
  assert.equal(directory.selectedAgentId, first.agentId);
  assert.deepEqual(
    directory.items.map((item) => item.agentId),
    ['default', first.agentId],
  );
  assert.equal((await owner('list')).selectedAgentId, 'default');

  const gateway = createGatewayClient({
    baseUrl: service.url,
    token: accounts[0].token,
    agentId: first.agentId,
  });
  const main = await gateway.main();
  const renamed = await owner('rename', first.agentId, '--name', 'Release review');
  assert.equal(renamed.agentId, first.agentId);
  assert.equal(renamed.name, 'Release review');
  assert.equal((await gateway.main()).conversationId, main.conversationId);
  await assert.rejects(other('rename', first.agentId, '--name', 'Other'), /HTTP 404/);
  assert.equal((await other('list')).items.length, 1);
  assert.notEqual((await other(...create)).agentId, first.agentId);

  await service.stop();
  service = await startRuntimeService(config);
  const retried = await owner(...create);
  assert.equal(retried.agentId, first.agentId);
  assert.equal(retried.name, 'Release review');
  await assert.rejects(
    owner('create', '--name', 'Different', '--request-id', first.requestId),
    /HTTP 409/,
  );
  assert.equal((await owner('list')).items.length, 2);
  await assert.rejects(agent(accounts[0], 'unknown')('list'), /HTTP 404/);
});
