import assert from 'node:assert/strict';
import test from 'node:test';
import { agentCommand } from '../dist/agent-cli.js';
import { GatewayClientError } from '../dist/client.js';

const row = {
  accountId: 'synthetic-owner',
  agentId: 'default',
  name: 'Release review',
  createdAt: '2026-10-14T08:00:00Z',
};

test('assistant mutations validate the target, flags and text before connecting', async () => {
  let attempts = 0;
  const connect = () => {
    attempts++;
    throw new Error('unexpected connection');
  };
  for (const [command, ...args] of [
    [],
    ['delete', 'default'],
    ['list', '--name', 'a'],
    ['list', 'default'],
    ['create'],
    ['create', 'other', '--name', 'Review'],
    ['create', '--name', '   '],
    ['create', '--name', 'line\nbreak'],
    ['create', '--name', 'a'.repeat(121)],
    ['create', '--name', 'A', '--name', 'B'],
    ['create', '--name', 'A', '--id', 'wrong'],
    ['create', '--name', 'A', '--request-id', 'a', '--request-id', 'b'],
    ['create', '--name', 'A', '--request-id', 'x'.repeat(161)],
    ['create', '--name', 'A', '--request-id', 'a b'],
    ['rename', '--name', 'Implicit'],
    ['rename', '../other', '--name', 'Other'],
    ['rename', '..', '--name', 'Other'],
    ['rename', 'bad?id', '--name', 'Other'],
    ['rename', 'default', '--name', 'New', '--request-id', 'id'],
    ['rename', 'default', '--name', 'A', '--name', 'B'],
    ['rename', 'default', '--name', 'A', 'second-target'],
  ])
    await assert.rejects(agentCommand(command, args, connect, 'default'));
  assert.equal(attempts, 0);
});

test('a list is scoped, projects known fields and produces one terminal-safe JSON line', async () => {
  const item = {
    ...row,
    name: '校对\x1b[31m\u009b\u202e\u2028',
    workspace: 'unrequested',
    privateValue: 'not displayed',
    usesDefaultName: true,
  };
  const list = (items) =>
    agentCommand('list', [], () => ({ agents: async () => ({ items }) }), 'default');
  const json = await list([item]);
  assert.doesNotMatch(json, /synthetic-owner|unrequested|privateValue|[\x1b\u009b\u202e\u2028]/u);
  assert.deepEqual(JSON.parse(json), {
    selectedAgentId: 'default',
    items: [
      { agentId: 'default', name: item.name, createdAt: row.createdAt, usesDefaultName: true },
    ],
  });
  for (const items of [
    undefined,
    [],
    [null],
    [item, item],
    [item, { ...row, agentId: 'other', accountId: 'other' }],
    [{ ...row, agentId: 'other' }],
    [{ ...row, createdAt: 'unknown' }],
    [{ ...row, name: '' }],
  ])
    await assert.rejects(list(items), /Could not list/);
});

test('an uncertain create reports the reusable key and permits a later renamed receipt', async () => {
  const calls = [];
  const client = {
    async createAgent(name, key) {
      calls.push({ name, key });
      if (calls.length === 1) throw new GatewayClientError(503, 'private', 'private', 'private');
      return { ...row, agentId: 'work', name: 'New name' };
    },
  };
  const create = (...args) =>
    agentCommand('create', ['--name', '  Work  ', ...args], () => client, 'default');
  await assert.rejects(create(), (error) => {
    assert.match(error.message, /HTTP 503/);
    assert.doesNotMatch(error.message, /private/);
    assert.match(error.message, /--request-id=[a-f0-9-]{36}$/);
    assert.ok(error.message.endsWith(calls[0].key));
    return true;
  });
  assert.equal(calls.length, 1);
  const retry = JSON.parse(await create('--request-id', calls[0].key));
  assert.deepEqual(calls[0], { name: 'Work', key: retry.requestId });
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(retry.name, 'New name');
  assert.equal(retry.agentId, 'work');
});

test('a rejected write reports only the HTTP status without repeating remote output', async () => {
  const reject = async () => {
    throw new GatewayClientError(403, 'private', 'private', 'private');
  };
  const client = () => ({ createAgent: reject, renameAgent: reject });
  for (const [command, ...args] of [
    ['create', '--name', 'Test'],
    ['rename', 'default', '--name', 'Test'],
  ])
    await assert.rejects(agentCommand(command, args, client, 'default'), (error) => {
      assert.match(error.message, /rejected \(HTTP 403\)/);
      assert.doesNotMatch(error.message, /private|unconfirmed/);
      return true;
    });
});

test('malformed or mismatched receipts never confirm a rename', async () => {
  for (const result of [
    undefined,
    row,
    { ...row, agentId: 'other', name: 'New' },
    { ...row, name: 'Unexpected' },
  ]) {
    const run = agentCommand(
      'rename',
      ['default', '--name', 'New'],
      () => ({ renameAgent: async () => result }),
      'default',
    );
    await assert.rejects(run, /Run hh agent list/);
  }
});
