import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readConfig, startRuntimeService } from '../../apps/runtime-service/dist/index.js';
import { createChatClient, createGatewayClient } from '../../packages/client-sdk/dist/index.js';
import { isDirectAccessRouteAllowed } from '../../packages/gateway/dist/index.js';

test('the Skills client reviews the current assistant only and rejects stale or injected switches', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hh-skill-presets-'));
  const accounts = ['alice', 'bob'].map((accountId) => ({
    accountId,
    tenantId: 'default',
    token: randomUUID(),
  }));
  const runtimeConfigPath = join(root, 'profiles.json');
  await writeFile(
    runtimeConfigPath,
    JSON.stringify({
      profiles: [{ profileId: 'test', kind: 'qwen-code', cwd: root }],
    }),
  );
  const config = readConfig(
    {},
    {
      version: 1,
      runtimeConfigPath,
      logLevel: 'silent',
      storage: { dataRoot: root },
      gateway: { port: 0 },
      agent: { config: { workspaceRoot: join(root, 'agents') } },
      accounts,
    },
  );
  let service;
  t.after(async () => {
    await service?.stop();
    await rm(root, { recursive: true, force: true });
  });
  service = await startRuntimeService(config);
  const connect = (account) => {
    const gateway = createGatewayClient({ baseUrl: service.url, token: account.token });
    const chat = createChatClient({
      request: (path, method, body) => gateway.request(method, path, body),
    });
    return { chat, gateway };
  };
  const { chat, gateway } = connect(accounts[0]);
  const { chat: other } = connect(accounts[1]);
  const route = '/v1/chat/skills/presets';
  assert.equal(isDirectAccessRouteAllowed('POST', route), false);
  await chat.installSkill({
    files: [
      { path: 'SKILL.md', text: '---\nname: presets\ndescription: Personal skill\n---\n# Demo' },
    ],
  });
  assert.match((await chat.skill('presets')).text, /# Demo/);
  const {
    items: [saved],
  } = await chat.saveSkillPreset('Writing');
  assert.deepEqual(await other.skillPresets(), { items: [] });
  await assert.rejects(other.previewSkillPreset(saved.id));
  await chat.setSkillEnabled('presets', false);
  const review = await chat.previewSkillPreset(saved.id);
  assert.deepEqual(review.changes, [{ name: 'presets', source: 'workspace', enabled: true }]);
  for (const input of [
    { action: 'apply', id: saved.id },
    { action: 'apply', id: saved.id, revision: review.revision, changes: [] },
    { action: 'save', name: '  ' },
    { action: 'list', workspace: root },
  ])
    await assert.rejects(gateway.request('POST', route, input));
  assert.deepEqual(await chat.applySkillPreset(saved.id, review.revision), { status: 'ok' });
  await assert.rejects(chat.applySkillPreset(saved.id, review.revision));
  assert.equal((await chat.skills()).items.find((item) => item.name === 'presets').enabled, true);
  await service.stop();
  service = await startRuntimeService(config);
  const { chat: restarted } = connect(accounts[0]);
  assert.deepEqual(await restarted.skillPresets(), { items: [saved] });
  assert.deepEqual(await restarted.removeSkillPreset(saved.id), { items: [] });
  assert.match((await restarted.skill('presets')).text, /# Demo/);
});
