import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatProfile, RuntimeModelConfiguration, RuntimeModel } from '@hi-harness/contracts';
import { protocolSupport, catalogMatch, checkModelCatalog } from './model-availability.js';

const saved: RuntimeModelConfiguration = {
  id: 'saved',
  revision: 2,
  name: 'Assistant',
  model: 'example',
  protocol: 'responses',
  hasApiKey: true,
};
const exact: RuntimeModel = {
  name: 'Assistant',
  id: 'example',
  configurationId: 'saved',
  source: 'custom',
};

test('protocol support follows the profile declaration even for an unknown driver or a disconnected profile', () => {
  const profile: ChatProfile = {
    profileId: 'lab',
    kind: 'external',
    hostId: 'local',
    availability: 'unavailable',
  };
  assert.equal(protocolSupport(profile, 'responses'), 'unknown');
  assert.equal(protocolSupport({ ...profile, modelProtocols: [] }, 'responses'), 'none');
  assert.equal(
    protocolSupport({ ...profile, modelProtocols: ['chat-completions'] }, 'responses'),
    'other',
  );
  assert.equal(
    protocolSupport({ ...profile, modelProtocols: ['responses'] }, 'responses'),
    'supported',
  );
});

test('catalog evidence requires both the saved source and the selected model', () => {
  const native: RuntimeModel = { name: exact.name, id: exact.id, source: 'native' };
  const account: RuntimeModel = {
    name: exact.name,
    id: exact.id,
    source: 'custom',
    accountProviderId: 'account',
  };
  const different = { ...exact, configurationId: 'alternate' };
  for (const item of [native, account, different])
    assert.equal(catalogMatch(saved, [item]), 'differentSource');
  assert.equal(catalogMatch(saved, [{ ...exact, id: 'another' }]), 'missing');
  assert.equal(catalogMatch(saved, [native, { ...exact, available: false }]), 'unavailable');
  assert.equal(catalogMatch(saved, [account, different, native, exact]), 'listed');
});

test('catalog results are invalidated when the saved model was edited or removed', async () => {
  for (const items of [
    [],
    [{ ...saved, revision: 3 }],
    [{ ...saved, model: 'other' }],
    [{ ...saved, protocol: 'chat-completions' as const }],
  ]) {
    const api = {
      models: async (id: string) => {
        assert.equal(id, 'lab');
        return [exact];
      },
      modelConfigurations: async () => items,
    };
    assert.equal(await checkModelCatalog(api, 'lab', saved, () => true), 'changed');
  }
});

test('closing or changing identity during either read discards late checks', async () => {
  for (const stop of ['models', 'configurations', 'neither']) {
    let active = true;
    let reads = 0;
    const api = {
      models: async () => {
        if (stop === 'models') active = false;
        return [exact];
      },
      modelConfigurations: async () => {
        reads++;
        if (stop === 'configurations') active = false;
        return [saved];
      },
    };
    assert.equal(
      await checkModelCatalog(api, 'lab', saved, () => active),
      stop === 'neither' ? 'listed' : undefined,
    );
    assert.equal(reads, stop === 'models' ? 0 : 1);
  }
});

test('a failed catalog request stays distinct from an empty list', async () => {
  await assert.rejects(
    checkModelCatalog(
      {
        models: async () => {
          throw new Error('offline');
        },
        modelConfigurations: async () => [saved],
      },
      'lab',
      saved,
      () => true,
    ),
    /offline/,
  );
});
