import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatClient } from '@hi-harness/client-sdk';
import {
  validAssistantName,
  matchingAssistants,
  saveAssistant,
} from '../dist/features/settings/assistant-manager.js';

const active = () => true;
const first = { agentId: 'one', accountId: 'a', name: 'Mira' };
const rename = { kind: 'rename', agent: first, name: 'Scout' };

test('finds assistants by normalized name or ID and disambiguates duplicates even after filtering', () => {
  const list = [
    first,
    { ...first, agentId: 'tWo', name: 'ＭＩＲＡ' },
    { ...first, agentId: 'third', name: '小助手' },
  ];
  assert.deepEqual(
    matchingAssistants(list, '  MiR ').map((r) => [r.agent.agentId, r.showId]),
    [
      ['one', true],
      ['tWo', true],
    ],
  );
  assert.deepEqual(matchingAssistants(list, ' TWO '), [{ agent: list[1], showId: true }]);
  assert.deepEqual(matchingAssistants(list, '小助'), [{ agent: list[2], showId: false }]);
  assert.deepEqual(matchingAssistants(list, 'missing'), []);
  assert.equal(matchingAssistants(list, '').length, 3);
});

test('enforces the service name limits before submitting', async () => {
  for (const name of ['', '  ', 'name\n', 'hi\u0000', 'a'.repeat(121), '🌱'.repeat(61)]) {
    assert.equal(validAssistantName(name), false);
    await assert.rejects(saveAssistant({}, 'a', { ...rename, name }, active), /Invalid assistant/);
  }
  assert.equal(validAssistantName('🌱'.repeat(60)), true);
});

test('retries a lost creation receipt with the same request ID and never switches assistants', async () => {
  const writes = [];
  const client = createChatClient({
    request: async (path, method, body) => {
      writes.push({ path, method, body });
      if (writes.length === 1) throw Error('lost');
      return first;
    },
  });
  const draft = { kind: 'create', name: '  Mira ', requestId: 'mob-1' };
  await assert.rejects(saveAssistant(client, 'a', draft, active), /lost/);
  assert.deepEqual(await saveAssistant(client, 'a', draft, active), {
    agent: first,
    conflict: false,
  });
  assert.deepEqual(
    writes,
    Array(2).fill({
      path: '/v1/agents',
      method: 'POST',
      body: { name: 'Mira', clientAgentId: 'mob-1' },
    }),
  );
});

test('checks the latest name by immutable ID and does not repeat an acknowledged rename', async () => {
  let current = first;
  const writes = [];
  const client = createChatClient({
    request: async (path, method, body) => {
      if (path === '/v1/agents') return { items: [{ ...first, agentId: 'two' }, current] };
      writes.push({ path, method, body });
      current = { ...current, name: body.name };
      throw Error('lost');
    },
  });
  await assert.rejects(saveAssistant(client, 'a', rename, active), /lost/);
  assert.deepEqual(await saveAssistant(client, 'a', rename, active), {
    agent: current,
    conflict: false,
  });
  current = { ...first, name: 'Updated from desktop' };
  assert.deepEqual(await saveAssistant(client, 'a', rename, active), {
    agent: current,
    conflict: true,
  });
  assert.deepEqual(writes, [
    { path: '/v1/agents/one/name', method: 'POST', body: { name: 'Scout' } },
  ]);
});

test('rejects foreign assistants and ignores results after switching accounts', async () => {
  const foreign = { ...first, accountId: 'b' };
  const client = { agents: async () => ({ items: [first] }), renameAgent: async () => foreign };
  await assert.rejects(
    saveAssistant(client, 'a', { ...rename, agent: foreign }, active),
    /account/,
  );
  await assert.rejects(
    saveAssistant({ agents: async () => ({ items: [foreign] }) }, 'a', rename, active),
    /unavailable/,
  );
  await assert.rejects(saveAssistant(client, 'a', rename, active), /Unexpected/);
  await assert.rejects(
    saveAssistant(
      { ...client, renameAgent: async () => ({ ...first, agentId: 'two' }) },
      'a',
      rename,
      active,
    ),
    /Unexpected/,
  );
  assert.equal(await saveAssistant({}, 'a', rename, () => false), undefined);
  let checks = 0;
  assert.equal(
    await saveAssistant({ agents: client.agents }, 'a', rename, () => ++checks === 1),
    undefined,
  );
  assert.equal(
    await saveAssistant(
      { createAgent: async () => foreign },
      'a',
      { kind: 'create', name: 'Scout', requestId: 'mob-1' },
      () => ++checks === 3,
    ),
    undefined,
  );
});
