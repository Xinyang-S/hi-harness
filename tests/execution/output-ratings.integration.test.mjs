import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import {
  createOutputService,
  builtinOutputDeclarations,
} from '../../packages/notifications/dist/index.js';
import { createChatClient, createGatewayClient } from '../../packages/client-sdk/dist/index.js';
import { startGateway } from '../../packages/gateway/dist/index.js';

const context = {
  scope: { tenantId: 'tenant', accountId: 'demo', agentId: 'agent' },
  principalId: 'owner',
  requestId: 'fixture',
  traceId: 'fixture',
};
const conversationId = 'main';
const runId = 'scheduled-run';
const when = new Date(2026, 11, 21, 12);
async function fixture(t, decision = 'now') {
  const dataRoot = await mkdtemp(join(tmpdir(), 'hh-ratings-'));
  let storage, outputs;
  const deliveries = [];
  async function open() {
    storage = await openSqliteStorage({ dataRoot });
    outputs = createOutputService({
      storage,
      now: () => when,
      messages: async () => [],
      resolve: async (_ctx, _input, origin) => ({
        valid: true,
        direct: origin.trigger.kind === 'human',
        evidence: { revision: 1 },
      }),
      review: async () => ({ decision, reason: 'material_change' }),
      feedback: async () => {},
      changed: async () => {},
      schedule: () => {},
      cancel: () => {},
      describe: async () => ({ title: 'Main' }),
      onError: (error) => assert.fail(error),
    });
    for (const declaration of builtinOutputDeclarations)
      outputs.register({
        declaration,
        authorize: async () => true,
        deliver: async (_ctx, value, call) => {
          deliveries.push(value);
          return { state: 'written', messageId: 'message-' + call.deliveryId };
        },
      });
  }
  await open();
  async function close() {
    await outputs.close();
    await storage.close();
  }
  t.after(async () => {
    await close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  async function write(initiator = 'event') {
    const trigger =
      initiator === 'human'
        ? { kind: 'human', messageId: 'question' }
        : { kind: 'event', sourceId: 'event', summary: 'fixture' };
    const { requestId } = await outputs.request(
      context,
      {
        content: { type: 'text', text: 'Synthetic private reminder' },
        itemRef: { type: 'task', id: 'job' },
      },
      { origin: { conversationId, runId, trigger }, callId: 'output' },
    );
    for (let i = 0; i < 300 && !outputs.isIdle(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(outputs.isIdle());
    const result = await outputs.get(context, requestId);
    const messageId = result.deliveries.find((d) => d.channelId === 'conversation')?.messageId;
    assert.ok(messageId);
    const target = { runId, messageId };
    return {
      requestId,
      target,
      read: { action: 'read', conversationId, targets: [target] },
      set: {
        action: 'set',
        conversationId,
        target,
        requestId,
        expectedRevision: 0,
        value: 'helpful',
      },
    };
  }
  return {
    write,
    deliveries,
    get outputs() {
      return outputs;
    },
    get storage() {
      return storage;
    },
    async reopen() {
      await close();
      await open();
    },
  };
}

test('an explicit choice survives reopening and removal prevents stale writes from restoring it', async (t) => {
  const f = await fixture(t);
  const { read, set, target, requestId } = await f.write();
  const output = await f.outputs.get(context, requestId);
  const before = f.deliveries.length;
  const empty = { ...target, conversationId, requestId, value: null, revision: 0 };
  assert.deepEqual(await f.outputs.ratings(context, read), [empty]);
  const initial = { ...empty, value: 'helpful', revision: 1 };
  assert.deepEqual(await f.outputs.ratings(context, set), [initial]);
  await f.reopen();
  assert.deepEqual(await f.outputs.ratings(context, read), [initial]);
  const change = { ...set, value: 'poor_timing', expectedRevision: 1 };
  const [second] = await f.outputs.ratings(context, change);
  assert.equal(second.value, 'poor_timing');
  assert.equal(second.revision, 2);
  const clear = { ...set, value: null, expectedRevision: 2 };
  assert.deepEqual(await f.outputs.ratings(context, clear), [{ ...empty, revision: 3 }]);
  await assert.rejects(f.outputs.ratings(context, change), { code: 'conflict' });
  await f.reopen();
  assert.deepEqual(await f.outputs.ratings(context, read), [{ ...empty, revision: 3 }]);
  assert.equal(f.deliveries.length, before);
  assert.deepEqual(await f.outputs.get(context, requestId), output);
});

test('viewing or replying does not create a rating, even for two reminders in one run', async (t) => {
  const f = await fixture(t);
  const { requestId, target, set } = await f.write();
  const siblingId = 'c'.repeat(64);
  const sibling = { runId, messageId: 'another-message' };
  await f.storage.transaction(context, async (tx) => {
    const original = (await tx.get('output-requests', requestId)).value;
    await tx.put('output-requests', {
      id: siblingId,
      expectedRevision: null,
      value: {
        ...original,
        requestId: siblingId,
        deliveries: original.deliveries.map((d) =>
          d.channelId === 'conversation' ? { ...d, messageId: sibling.messageId } : d,
        ),
      },
    });
  });
  f.outputs.observePresence(context, {
    deviceId: 'fixture',
    conversationId,
    foreground: true,
    active: true,
    observedAt: +when,
  });
  f.outputs.observeUserMessage(context, conversationId);
  for (let i = 0; i < 300 && !f.outputs.isIdle(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(f.outputs.isIdle());
  const read = {
    action: 'read',
    conversationId,
    targets: [target, sibling, target, { runId, messageId: 'absent' }],
  };
  const rows = await f.outputs.ratings(context, read);
  assert.deepEqual(rows, [
    { ...target, conversationId, requestId, value: null, revision: 0 },
    { ...sibling, conversationId, requestId: siblingId, value: null, revision: 0 },
  ]);
  await assert.rejects(f.outputs.ratings(context, { ...set, target: sibling }), {
    code: 'not_found',
  });
  await f.outputs.ratings(context, set);
  assert.deepEqual(await f.outputs.ratings(context, read), [
    { ...rows[0], revision: 1, value: 'helpful' },
    rows[1],
  ]);
});

test('two owners of the same revision cannot silently overwrite one another', async (t) => {
  const f = await fixture(t, 'inapp');
  const { set, read } = await f.write();
  const writes = await Promise.allSettled(
    [set, { ...set, value: 'unneeded' }].map((input) => f.outputs.ratings(context, input)),
  );
  assert.equal(writes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(writes.find((x) => x.status === 'rejected').reason.code, 'conflict');
  const [current] = await f.outputs.ratings(context, read);
  assert.equal(current.revision, 1);
  assert.ok(['helpful', 'unneeded'].includes(current.value));
});

test('the requesting principal, account, assistant and all receipt fields must agree', async (t) => {
  const f = await fixture(t);
  const { read, set, target } = await f.write();
  for (const other of [
    { ...context, principalId: 'another' },
    { ...context, scope: { ...context.scope, accountId: 'another' } },
    { ...context, scope: { ...context.scope, agentId: 'another' } },
  ]) {
    assert.deepEqual(await f.outputs.ratings(other, read), []);
    await assert.rejects(f.outputs.ratings(other, set), { code: 'not_found' });
  }
  for (const patch of [
    { conversationId: 'elsewhere' },
    { target: { ...target, messageId: 'other' } },
    { target: { ...target, runId: 'other' } },
    { requestId: '0'.repeat(64) },
  ])
    await assert.rejects(f.outputs.ratings(context, { ...set, ...patch }), { code: 'not_found' });
  assert.equal((await f.outputs.ratings(context, read))[0].revision, 0);
});

test('direct answers, shared digests and uncertain or ambiguous writes are ineligible', async (t) => {
  const direct = await fixture(t);
  const human = await direct.write('human');
  assert.deepEqual(await direct.outputs.ratings(context, human.read), []);
  await assert.rejects(direct.outputs.ratings(context, human.set), { code: 'not_found' });
  const f = await fixture(t);
  const { read, set, requestId } = await f.write();
  const original = await f.storage.transaction(
    context,
    async (tx) => (await tx.get('output-requests', requestId)).value,
  );
  for (const change of [
    { digestKey: 'digest' },
    { status: 'unknown_outcome' },
    { deliveries: [] },
    { deliveries: original.deliveries.map((d) => ({ ...d, state: 'pending' })) },
  ]) {
    await f.storage.transaction(context, async (tx) => {
      const previous = await tx.get('output-requests', requestId);
      await tx.put('output-requests', {
        id: requestId,
        expectedRevision: previous.revision,
        value: { ...original, ...change },
      });
    });
    assert.deepEqual(await f.outputs.ratings(context, read), []);
    await assert.rejects(f.outputs.ratings(context, set), { code: 'not_found' });
  }
  await f.storage.transaction(context, async (tx) => {
    const previous = await tx.get('output-requests', requestId);
    await tx.put('output-requests', {
      id: requestId,
      expectedRevision: previous.revision,
      value: original,
    });
    await tx.put('output-requests', {
      id: '0'.repeat(64),
      expectedRevision: null,
      value: { ...original, requestId: '0'.repeat(64) },
    });
  });
  assert.deepEqual(await f.outputs.ratings(context, read), []);
});

test('the SDK and authenticated Gateway read and change only bounded, content-free ratings', async (t) => {
  const f = await fixture(t);
  const { read, set, target } = await f.write();
  const server = await startGateway(
    { host: '127.0.0.1', port: 0 },
    {
      status: { protocolVersion: 1, persistence: 'sqlite', execution: 'external' },
      outputs: f.outputs,
      conversations: {},
      authenticate: async (token, agentId) => {
        assert.equal(token, 'synthetic');
        return { ...context, scope: { ...context.scope, agentId } };
      },
    },
  );
  try {
    function client(agentId) {
      const gateway = createGatewayClient({ baseUrl: server.url, token: 'synthetic', agentId });
      return createChatClient({
        request: (path, method, body) => gateway.request(method, path, body),
      });
    }
    const chat = client('agent');
    const [row] = await chat.outputRatings(read);
    assert.equal(row.revision, 0);
    assert.doesNotMatch(JSON.stringify(row), /Synthetic|owner|job|fixture/);
    assert.equal((await chat.outputRatings(set))[0].value, 'helpful');
    await assert.rejects(chat.outputRatings(set), { status: 409 });
    assert.deepEqual(await client('other').outputRatings(read), []);
    await assert.rejects(client('other').outputRatings(set), { status: 404 });
    for (const bad of [
      { ...read, targets: Array(21).fill(target) },
      { ...set, value: 'comment' },
      { ...set, principalId: 'owner' },
      { ...set, expectedRevision: -1 },
    ])
      await assert.rejects(chat.outputRatings(bad), { status: 400 });
    chat.close();
  } finally {
    await server.close();
  }
});
