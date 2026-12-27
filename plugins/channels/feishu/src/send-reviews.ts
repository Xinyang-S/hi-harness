import { createHash, randomUUID } from 'node:crypto';
import {
  ChannelError,
  type ChannelAdapter,
  type ChannelSendReview,
  type JsonValue,
} from '@hi-harness/contracts';
import type { ChannelPluginContext } from '@hi-harness/plugin-sdk';
import { z } from 'zod';
import type { FeishuIdentity } from './cli.js';
import { chatSendSchema, sendChat } from './tools.js';

const tool = 'feishu_chat_send';
const maxEntries = 20;
const lifetime = 24 * 60 * 60 * 1000;
const record = z.strictObject({
  id: z.uuid(),
  source: z.strictObject({
    kind: z.enum(['event', 'session', 'platform', 'unknown', 'human']),
    sourceId: z.string().optional(),
    runId: z.string().optional(),
  }),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  target: chatSendSchema.shape.target,
  idempotencyKey: chatSendSchema.shape.idempotencyKey,
  fingerprint: z.string(),
  state: z.enum(['pending', 'sent', 'dismissed', 'expired', 'unknown']),
  text: chatSendSchema.shape.text.optional(),
});
type Row = z.infer<typeof record>;
type Run = (args: string[]) => Promise<unknown>;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// The channel host serializes proposals and decisions with connection changes.
// The account queue separately protects the identity probe, provider call and receipt.
export function createSendReviews(
  host: ChannelPluginContext,
  identity: () => FeishuIdentity,
  withPermission: <T>(work: (run: Run) => Promise<T>) => Promise<T>,
  now = Date.now,
): NonNullable<ChannelAdapter['sendReviews']> {
  function key() {
    const { appId, tenantKey, openId } = identity();
    return 'reviews-' + digest([appId, tenantKey, openId]);
  }
  const save = (rows: Row[]) =>
    host.saveCheckpoint('feishu', z.json().parse(rows), key(), host.signal);
  function finish(row: Row, state: Exclude<Row['state'], 'pending'>) {
    row.state = state;
    delete row.text;
  }
  async function load() {
    const result = z
      .array(record)
      .max(maxEntries)
      .safeParse((await host.loadCheckpoint('feishu', key())) ?? []);
    if (!result.success) throw new ChannelError('unavailable');
    let changed = false;
    for (const row of result.data) {
      if (row.state === 'pending' && Date.parse(row.expiresAt) <= now()) {
        finish(row, 'expired');
        changed = true;
      }
    }
    if (changed) await save(result.data);
    return result.data;
  }
  function view(rows: Row[]): ChannelSendReview[] {
    const { name, openId } = identity();
    return rows.map(({ id, source, target, createdAt, expiresAt, state, text }) => {
      const common = {
        id,
        source: {
          kind: source.kind,
          ...(source.runId && { runId: source.runId }),
          ...(source.sourceId && { sourceId: source.sourceId }),
        },
        target,
        createdAt,
        expiresAt,
        account: name + ' (' + openId + ')',
      };
      if (state !== 'pending') return { ...common, state };
      if (!text) throw new ChannelError('unavailable');
      return { ...common, state, text };
    });
  }
  return {
    tool,
    propose(input, source) {
      return withPermission<JsonValue>(async () => {
        const value = chatSendSchema.safeParse(input);
        if (!value.success) throw new ChannelError('invalid_input');
        const { target, text, idempotencyKey } = value.data;
        const rows = await load();
        const fingerprint = digest([target, text, source.kind, source.runId, source.sourceId]);
        const prior = rows.find((row) => row.idempotencyKey === idempotencyKey);
        if (prior) {
          if (prior.fingerprint !== fingerprint) {
            if (prior.state === 'pending') {
              finish(prior, 'dismissed');
              await save(rows);
            }
            throw new ChannelError('invalid_input');
          }
          if (prior.state === 'unknown') throw new ChannelError('unknown_outcome');
          return { state: prior.state, reviewId: prior.id };
        }
        if (rows.length === maxEntries) {
          let index = rows.length - 1;
          while (index >= 0 && rows[index]!.state === 'pending') index--;
          if (index === -1)
            throw new ChannelError(
              'unavailable',
              undefined,
              'Review pending messages in Feishu settings first.',
            );
          rows.splice(index, 1);
        }
        const id = randomUUID();
        const created = now();
        rows.unshift({
          id,
          target,
          text,
          idempotencyKey,
          fingerprint,
          source,
          state: 'pending',
          createdAt: new Date(created).toISOString(),
          expiresAt: new Date(created + lifetime).toISOString(),
        });
        await save(rows);
        return { state: 'pending', reviewId: id };
      });
    },
    async review(decision) {
      const rows = await load();
      if (!decision) return view(rows);
      const row = rows.find((item) => item.id === decision.id);
      if (!row) throw new ChannelError('not_found');
      if (row.state !== 'pending') return view(rows);
      if (decision.action === 'dismiss') {
        finish(row, 'dismissed');
        await save(rows);
        return view(rows);
      }
      if (decision.action !== 'send') throw new ChannelError('invalid_input');
      return withPermission(async (run) => {
        if (Date.parse(row.expiresAt) <= now()) {
          finish(row, 'expired');
          await save(rows);
          return view(rows);
        }
        const { target, text, idempotencyKey, source } = row;
        if (
          !text ||
          digest([target, text, source.kind, source.runId, source.sourceId]) !== row.fingerprint
        )
          throw new ChannelError('invalid_input');
        // Consume before sending. Even a crash between a provider call and its
        // receipt leaves no permission to replay the write.
        finish(row, 'unknown');
        await save(rows);
        try {
          await sendChat(host, identity(), run, { target, text, idempotencyKey });
          finish(row, 'sent');
          await save(rows);
        } catch {
          finish(row, 'unknown');
        }
        return view(rows);
      });
    },
  };
}
