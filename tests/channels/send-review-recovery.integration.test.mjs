import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createChannelHost } from '../../packages/channel-host/dist/index.js';
import { createSourceToolService } from '../../packages/tools/dist/index.js';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { createSendReviews } from '../../plugins/channels/feishu/dist/send-reviews.js';

test('discovered sends survive restart, expire and stay consumed after a lost receipt', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'review-'));
  const context = {
    principalId: 'owner',
    scope: { tenantId: 'team', accountId: 'account', agentId: 'pa' },
    requestId: 'review',
    traceId: 'review',
  };
  let clock = Date.parse('2026-12-01T00:00:00Z');
  let identity = { openId: 'ou_self', tenantKey: 'team', name: 'Sam', appId: 'app' };
  let loseReceipt = false;
  let delivered = 0;
  const plugin = {
    manifest: {
      id: 'feishu',
      name: 'Test',
      kind: 'channel',
      version: '1.0.0',
      contractVersion: 1,
      implementation: 'implemented',
    },
    toolExposure: 'discovery',
    async create(host) {
      const persistence = {
        ...host,
        async saveCheckpoint(id, checkpoint, group, signal) {
          if (loseReceipt && group.startsWith('send-') && checkpoint.messageId)
            throw new Error('Simulated receipt write failure');
          return host.saveCheckpoint(id, checkpoint, group, signal);
        },
      };
      return {
        capabilities: () => ({ ingress: [], outbound: false, resumable: true }),
        async start() {},
        async stop() {},
        async discover() {
          return { items: [] };
        },
        async invokeTool() {
          throw new Error('A background send reached the direct execution path');
        },
        sendReviews: createSendReviews(
          persistence,
          () => identity,
          (work) =>
            work(async () => {
              delivered++;
              return { data: { message_id: 'm1' } };
            }),
          () => clock,
        ),
      };
    },
  };
  let storage, host;
  async function close() {
    await host?.close();
    await storage?.close();
  }
  t.after(async () => {
    await close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  async function restart() {
    await close();
    storage = await openSqliteStorage({ dataRoot: root });
    host = createChannelHost({ storage, channels: [{ connectionId: 'feishu', plugin }] });
    await host.connect(context, 'feishu');
  }
  const propose = async (key) =>
    (
      await createSourceToolService({}, host).invoke(context, {
        name: 'connections_execute',
        runId: key,
        callId: key,
        input: {
          connectionId: 'feishu',
          id: 'feishu_chat_send',
          arguments: { target: 'ou_recipient', text: 'Draft ' + key, idempotencyKey: key },
        },
      })
    ).output;
  const approve = (id) => host.reviewSends(context, 'feishu', { id, action: 'send' });
  await restart();
  const initial = await propose('first');
  assert.equal(initial.state, 'pending');
  await restart();
  const [saved] = await host.reviewSends(context, 'feishu');
  assert.equal(saved.source.kind, 'unknown');
  assert.equal(saved.text, 'Draft first');
  assert.equal(saved.id, initial.reviewId);
  const owner = identity;
  identity = { ...owner, openId: 'ou_changed' };
  await assert.rejects(approve(saved.id), { code: 'not_found' });
  identity = owner;
  clock += 24 * 60 * 60 * 1000;
  assert.equal((await approve(saved.id))[0].state, 'expired');
  assert.equal(delivered, 0);
  const pending = await propose('lost');
  loseReceipt = true;
  assert.equal((await approve(pending.reviewId))[0].state, 'unknown');
  loseReceipt = false;
  await restart();
  const [unknown] = await approve(pending.reviewId);
  assert.equal(unknown.state, 'unknown');
  assert.ok(!('text' in unknown));
  assert.equal((await propose('lost')).error, 'unknown_outcome');
  assert.equal(delivered, 1);
  const fresh = await propose('fresh');
  await host.disconnect(context, 'feishu');
  await assert.rejects(approve(fresh.reviewId), { code: 'not_connected' });
  assert.equal(delivered, 1);
});
