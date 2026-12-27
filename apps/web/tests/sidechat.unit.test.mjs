import assert from 'node:assert/strict';
import test from 'node:test';
import { runtime } from '../dist/runtime.js';
import {
  sidechatProfiles,
  sidechatClient,
  folderOptions,
  createdSidechat,
} from '../dist/sidechat.js';

const source = { profileId: 'test', kind: 'codex' };
const ready = { ...source, availability: 'ready' };
const existing = {
  conversationId: 'created',
  purpose: 'history',
  profileId: 'test',
  title: 'Saved',
  permission: 'ask',
};

test('folder names retain ancestry and disambiguate equal labels without following cycles', () => {
  assert.deepEqual(
    folderOptions([
      { id: 'parent', name: 'Work', parentId: null },
      { id: 'red', name: 'Team', parentId: 'parent' },
      { id: 'blue', name: 'Team', parentId: 'parent' },
      { id: 'loop', name: 'Loop', parentId: 'loop' },
      { id: 'orphan', name: 'Missing', parentId: 'removed' },
    ]),
    [
      { id: 'parent', label: 'Work' },
      { id: 'blue', label: 'Work / Team · blue' },
      { id: 'red', label: 'Work / Team · red' },
    ],
  );
  const other = { ...source, profileId: 'second' };
  assert.deepEqual(sidechatProfiles([source, other]), [source, other]);
  assert.deepEqual(sidechatProfiles([source, other, source]), [other]);
});

test('profile checks fail closed for missing, unavailable, recovering and ambiguous runtimes', async () => {
  for (const rows of [
    [],
    [ready, ready],
    [{ ...ready, availability: 'unavailable' }],
    [{ ...ready, recovering: true }],
    [{ ...ready, kind: 'other' }],
    [{ ...ready, profileId: 'other' }],
  ]) {
    const api = sidechatClient({
      profiles: async () => rows,
      sidechatPermission: assert.fail,
      models: assert.fail,
    });
    assert.equal((await api.inspect(source)).ready, false);
  }
});

test('OpenClaw needs create, continue and turn start while Pi and Antigravity need a usable model', async () => {
  for (const kind of ['openclaw', 'pi', 'antigravity']) {
    const profile = { ...ready, kind };
    let models = [];
    const api = sidechatClient({
      profiles: async () => [profile],
      sidechatPermission: async () => ({ permission: 'auto' }),
      models: async () => models,
    });
    assert.equal((await api.inspect(profile)).ready, false);
    if (kind === 'openclaw') {
      const available = { available: true };
      profile.capabilities = {
        actions: { createConversation: available, continueConversation: available },
      };
      assert.equal((await api.inspect(profile)).ready, false);
      profile.capabilities.supportsTurnStart = true;
    } else {
      models.push({ id: 'locked', available: false });
      assert.equal((await api.inspect(profile)).ready, false);
      models.push({ id: 'ready' });
    }
    assert.deepEqual(await api.inspect(profile), { permission: 'auto', ready: true });
  }
});

test('a scoped creation has one atomic write and a targeted lookup before opening', async () => {
  const calls = [];
  const input = {
    profileId: 'test',
    clientConversationId: 'request',
    draft: { title: 'Saved', folderId: 'folder' },
  };
  const api = runtime(
    {
      forAgent: (agent) => ({
        async request(path, method = 'GET', body) {
          calls.push([agent, path, method, body]);
          if (path === '/v1/chat/sidechats?limit=1')
            return { sources: [source], folders: [], sessions: [] };
          if (path === '/v1/runtime-profiles?kind=codex') return [ready];
          if (path === '/v1/runtime-profiles/test/sidechat-permission')
            return { permission: 'full' };
          if (path === '/v1/chat/history-sessions/create') return existing;
          if (path === '/v1/chat/sidechats?limit=1&id=created') return { sessions: [existing] };
          assert.fail('Unexpected operation ' + path);
        },
      }),
    },
    'selected',
  ).sidechat;
  assert.deepEqual(await api.catalog(), { profiles: [source], folders: [] });
  assert.deepEqual(await api.inspect(source), { permission: 'full', ready: true });
  const chat = await api.create(input);
  assert.deepEqual(chat, { id: 'created', title: 'Saved', permission: 'ask' });
  assert.equal(await api.active(chat.id, 'test'), true);
  assert.equal(calls.length, 5);
  assert.ok(calls.every(([agent]) => agent === 'selected'));
  assert.deepEqual(
    calls.filter(([, , method]) => method !== 'GET'),
    [['selected', '/v1/chat/history-sessions/create', 'POST', input]],
  );
});

test('a replay cannot redirect to Main, an archived chat, a different profile or a matching title', async () => {
  for (const wrong of [{ purpose: 'main' }, { conversationId: '' }, { profileId: 'another' }])
    assert.throws(() => createdSidechat('test', { ...existing, ...wrong }));
  for (const wrong of [
    { archived: true },
    { external: true },
    { conversationId: 'same-title' },
    { profileId: 'another' },
  ]) {
    const api = sidechatClient({
      sidechats: async () => ({ sessions: [{ ...existing, ...wrong }] }),
    });
    assert.equal(await api.active('created', 'test'), false);
  }
});
