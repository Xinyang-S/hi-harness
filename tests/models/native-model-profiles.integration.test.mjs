import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readConfig, startRuntimeService } from '../../apps/runtime-service/dist/index.js';
import { createGatewayClient, createChatClient } from '../../packages/client-sdk/dist/index.js';
import { createRuntimeHost } from '../../packages/runtime/dist/index.js';

test('only the mixed Codex profile gets service providers, saved models and account catalogs', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hh-native-profiles-'));
  const token = randomUUID();
  const runtimeConfigPath = join(root, 'profiles.json');
  const script = join(root, 'codex.mjs');
  let service;
  t.after(async () => {
    await service?.stop();
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(
    script,
    `import {writeFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
writeFileSync(process.argv[2],JSON.stringify({
  provider:process.argv.some(arg=>arg.includes('model_providers.hh-fixture.')),
  key:Object.entries(process.env).some(([k,v])=>k.startsWith('HH_CUSTOM_MODEL_')&&v==='synthetic-key')
}))
createInterface({input:process.stdin}).on('line',line=>{
 const {id,method}=JSON.parse(line)
 if(id===undefined)return
 const result=method==='initialize'?{userAgent:'codex/0.171.0'}:
 method==='model/list'?{data:[{model:'local',displayName:'Local',isDefault:true}]}:
 method==='account/read'?{requiresOpenaiAuth:false}:{config:{}}
 console.log(JSON.stringify({id,result}))
})`,
  );
  const profile = (profileId) => ({
    kind: 'codex',
    profileId,
    cwd: root,
    command: process.execPath,
    commandArgs: [script, join(root, profileId + '.json')],
  });
  const configure = async (nativeModelsOnly) =>
    writeFile(
      runtimeConfigPath,
      JSON.stringify({ profiles: [{ ...profile('work'), nativeModelsOnly }, profile('mixed')] }),
    );
  await configure(true);
  const config = readConfig(
    {},
    {
      version: 1,
      logLevel: 'silent',
      storage: { dataRoot: root },
      gateway: { port: 0 },
      accounts: [{ tenantId: 'test', accountId: 'owner', token }],
      runtimeConfigPath,
      models: {
        providers: {
          fixture: {
            model: 'static',
            apiKey: 'synthetic-key',
            protocol: 'responses',
            baseUrl: 'https://fixture.invalid/v1',
          },
        },
      },
    },
  );
  let catalogs = 0;
  const start = async () => {
    service = await startRuntimeService(config, {
      accountModelProviders: [
        {
          id: 'team',
          name: 'Team',
          runtimes: { codex: ['responses'] },
          async models() {
            catalogs++;
            return [{ id: 'account', name: 'Account', source: 'custom' }];
          },
        },
      ],
    });
    const gateway = createGatewayClient({ baseUrl: service.url, token });
    return createChatClient({
      request: (path, method = 'GET', body) => gateway.request(method, path, body),
    });
  };
  const client = await start();
  const saved = await client.saveModelConfiguration({
    id: randomUUID(),
    name: 'Saved',
    expectedRevision: null,
    model: 'saved',
    protocol: 'responses',
    baseUrl: 'https://saved.invalid/v1',
  });
  const profiles = await client.profiles('codex', 'selection');
  const work = profiles.find((p) => p.profileId === 'work');
  assert.equal(work.nativeModelsOnly, true);
  assert.deepEqual(work.modelProtocols, []);
  assert.equal(profiles.find((p) => p.profileId === 'mixed').nativeModelsOnly, undefined);
  const before = catalogs;
  assert.deepEqual(
    (await client.models('work')).map((m) => m.id),
    ['local'],
  );
  assert.equal(catalogs, before);
  const all = ['account', 'local', 'saved', 'static'];
  const models = await client.models('mixed');
  assert.deepEqual(models.map((m) => m.id).sort(), all);
  assert.ok(models.some((m) => m.configurationId === saved.id));
  assert.ok(catalogs > before);
  const { conversationId } = await client.mainConversation();
  for (const { id, provider, configurationId, accountProviderId } of models.filter(
    (m) => m.id !== 'local',
  )) {
    await assert.rejects(
      client.selectRuntime(conversationId, {
        profileId: 'work',
        model: { id, provider, configurationId, accountProviderId },
      }),
      { status: 400 },
    );
  }
  const received = async (id) => JSON.parse(await readFile(join(root, id + '.json'), 'utf8'));
  assert.deepEqual(await received('work'), { provider: false, key: false });
  assert.deepEqual(await received('mixed'), { provider: true, key: true });
  await service.stop();
  service = undefined;
  await configure(false);
  const restored = await start();
  assert.deepEqual((await restored.models('work')).map((m) => m.id).sort(), all);
  assert.equal((await restored.modelConfigurations())[0].id, saved.id);
});

test('stale model selections never reach the registry, driver or inference on a native-only profile', async (t) => {
  const context = {
    scope: { tenantId: 'local', accountId: 'account', agentId: 'agent' },
    principalId: 'owner',
    requestId: 'request',
    traceId: 'trace',
  };
  const profile = { profileId: 'work', hostId: 'local', kind: 'codex' };
  const unexpected = () => assert.fail('managed model reached a provider');
  const local = { source: 'native', id: 'local', provider: 'vendor', name: 'Local' };
  const host = createRuntimeHost({ modelRegistry: { resolve: unexpected, list: unexpected } }, [
    {
      ...profile,
      nativeModelsOnly: true,
      modelProtocols: ['responses'],
      create: unexpected,
      sidechatTitleInference: async (_, input) => input.model.id,
      inference: {
        models: async () => [
          local,
          { ...local, source: 'custom' },
          { ...local, provider: 'hh-fixture' },
        ],
        complete: unexpected,
      },
    },
  ]);
  t.after(() => host.close());
  const input = { conversationId: 'chat', signal: AbortSignal.timeout(5000), prompt: 'Summarize' };
  assert.deepEqual(await host.nativeInferenceModels(context, 'work'), [local]);
  for (const model of [
    { id: 'saved', configurationId: randomUUID() },
    { id: 'team', accountProviderId: 'account' },
    { id: 'stale', provider: 'hh-user-old' },
    { id: 'static', provider: 'hh-fixture' },
  ]) {
    const rejected = { code: 'forbidden' };
    await assert.rejects(
      host.acquire(context, profile, { ...input, model, nativeSession: true }),
      rejected,
    );
    await assert.rejects(
      host.runEventDispatch(context, { ...input, profileId: 'work', model }),
      rejected,
    );
    await assert.rejects(
      host.completeSidechatTitle(context, 'work', { ...input, model }),
      rejected,
    );
  }
  await assert.rejects(
    host.complete(context, 'work', { ...input, provider: 'hh-fixture', model: 'static' }),
    { code: 'forbidden' },
  );
  assert.equal(
    await host.completeSidechatTitle(context, 'work', { ...input, model: local }),
    'local',
  );
});
