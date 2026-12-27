import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkMemoryCommandSchema } from '@hi-harness/contracts';
import { createWorkMemorySync } from '../dist/bootstrap/memory/work-memory-sync.js';

const ctx = {
  principalId: 'a',
  scope: { tenantId: 'tenant', accountId: 'a', agentId: 'work' },
  requestId: 'r',
  traceId: 't',
};
const selected = { sourceId: 'codex:local', threadId: 'design' };
const signal = new AbortController().signal;

function fixture() {
  const records = new Map();
  const storage = {
    transaction(context, operation) {
      const key = JSON.stringify(context.scope);
      return operation({
        async get() {
          return structuredClone(records.get(key) ?? null);
        },
        async put(_collection, { expectedRevision, value }) {
          assert.equal(expectedRevision, records.get(key)?.revision ?? null);
          records.set(key, {
            value: structuredClone(value),
            revision: (expectedRevision ?? 0) + 1,
          });
        },
        async delete() {
          records.delete(key);
        },
      });
    },
  };
  let now = Date.parse('2026-01-10T13:30:00Z');
  const batches = [];
  const thread = {
    id: selected.threadId,
    title: 'Design review',
    cwd: '/demo',
    messages: [{ id: 'm1', text: 'Private user text', createdAt: '2026-01-09T08:00:00Z' }],
  };
  let reads = 0;
  const read = async (id) => {
    reads++;
    return { ...structuredClone(thread), id };
  };
  const deps = {
    storage,
    now: () => now,
    authorize: async () => {},
    canStart: async () => ({ allowed: true }),
    providers: () => [
      { id: selected.sourceId, readWorkMemory: read },
      { id: 'unrelated', readWorkMemory: read },
    ],
    generate: async (context, messages) => {
      batches.push(messages);
    },
  };
  const start = () => createWorkMemorySync(deps);
  const service = start();
  const enable = async (includeExisting = false, target = selected) => {
    const { review } = await service.manage(ctx, { action: 'preview', ...target });
    return (
      await service.manage(ctx, {
        action: 'enable',
        ...target,
        review: review.review,
        includeExisting,
      })
    ).rules.at(-1);
  };
  const change = (action, rule) =>
    service.manage(ctx, { action, id: rule.id, revision: rule.revision });
  return {
    records,
    thread,
    service,
    start,
    enable,
    change,
    deps,
    batches,
    reads: () => reads,
    advance: () => {
      now += 16 * 60000;
    },
  };
}

test('off by default, scope checks, stale preview, and consent without raw content', async () => {
  const f = fixture();
  await f.service.sweep(ctx, signal);
  assert.equal(f.reads(), 0);
  assert.deepEqual(await f.service.manage(ctx, { action: 'list' }), {
    rules: [],
    sources: [selected.sourceId],
  });
  for (const other of [
    { ...ctx, principalId: 'guest' },
    { ...ctx, delegationRef: 'other' },
  ])
    await assert.rejects(f.service.manage(other, { action: 'preview', ...selected }), {
      code: 'forbidden',
    });
  await assert.rejects(
    f.service.manage(ctx, { action: 'preview', ...selected, sourceId: 'unrelated' }),
    { code: 'not_found' },
  );
  assert.equal(f.reads(), 0);
  const { review } = await f.service.manage(ctx, { action: 'preview', ...selected });
  assert.equal(JSON.stringify(review).includes('Private user text'), false);
  f.thread.messages[0].text = 'Edited';
  await assert.rejects(
    f.service.manage(ctx, {
      action: 'enable',
      ...selected,
      review: review.review,
      includeExisting: false,
    }),
    { code: 'conflict' },
  );
  for (const includeExisting of [undefined, 'false'])
    assert.equal(
      WorkMemoryCommandSchema.safeParse({
        action: 'enable',
        ...selected,
        review: review.review,
        includeExisting,
      }).success,
      false,
    );
  assert.equal(f.records.size, 0);
});

test('incremental checks survive restart, skip old text and track changed versions with provenance', async () => {
  const f = fixture();
  await f.enable();
  await f.service.sweep(ctx, signal);
  assert.equal(f.batches.length, 0);
  assert.equal(JSON.stringify([...f.records.values()]).includes('Private user text'), false);
  f.thread.messages.push({ id: 'm2', text: 'New note' });
  f.advance();
  await f.start().sweep(ctx, signal);
  assert.equal(f.batches.length, 1);
  const [message] = f.batches[0];
  assert.equal(message.text, 'New note');
  assert.equal(message.origin, 'platform');
  assert.equal(message.preferenceEligible, false);
  assert.equal(message.sourceConversation.connectionId, selected.sourceId);
  assert.equal(message.sourceConversation.id, selected.threadId);
  f.advance();
  await f.start().sweep(ctx, signal);
  assert.equal(f.batches.length, 1);
  f.thread.messages[1].text = 'New version';
  f.advance();
  await f.service.sweep(ctx, signal);
  assert.deepEqual(
    f.batches[1].map((item) => item.text),
    ['New version'],
  );
  assert.notEqual(message.sourceId, f.batches[1][0].sourceId);
  const other = { ...ctx, scope: { ...ctx.scope, agentId: 'other' } };
  const otherAccount = { ...ctx, principalId: 'b', scope: { ...ctx.scope, accountId: 'b' } };
  for (const context of [other, otherAccount]) {
    assert.deepEqual((await f.service.manage(context, { action: 'list' })).rules, []);
    await f.service.sweep(context, signal);
  }
  assert.equal(f.batches.length, 2);
});

test('partial batches retry without advancing on model failure or budget pause', async () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) f.thread.messages.push({ id: 'n' + i, text: 'Work ' + i });
  await f.enable(true);
  const allowed = f.deps.canStart;
  f.deps.canStart = async () => ({ allowed: false, reason: 'manual_pause' });
  await f.service.sweep(ctx, signal);
  assert.equal(f.reads(), 2);
  f.deps.canStart = allowed;
  const generate = f.deps.generate;
  let input;
  f.deps.generate = async (_, messages) => {
    input = messages;
    throw Error('private service detail');
  };
  await f.service.sweep(ctx, signal);
  const failed = (await f.service.manage(ctx, { action: 'list' })).rules[0];
  assert.equal(failed.status, 'failed');
  assert.equal(failed.processed, 0);
  assert.equal(JSON.stringify(failed).includes('private service detail'), false);
  f.deps.generate = generate;
  f.advance();
  await f.service.sweep(ctx, signal);
  assert.deepEqual(f.batches[0], input);
  assert.equal(f.batches[0].length, 8);
  f.advance();
  await f.service.sweep(ctx, signal);
  assert.equal(f.batches[1].length, 3);
  assert.equal((await f.service.manage(ctx, { action: 'list' })).rules[0].processed, 11);
});

test('pause invalidates late reads, stale controls fail and revocation touches only one rule', async () => {
  const f = fixture();
  const original = await f.enable(true);
  const savedProviders = f.deps.providers;
  const { promise, resolve } = Promise.withResolvers();
  const started = Promise.withResolvers();
  f.deps.providers = () => [
    {
      id: selected.sourceId,
      readWorkMemory: async () => {
        started.resolve();
        await promise;
        return f.thread;
      },
    },
  ];
  const sweep = f.service.sweep(ctx, signal);
  await started.promise;
  const [paused] = (await f.change('pause', original)).rules;
  resolve();
  await sweep;
  assert.equal(f.batches.length, 0);
  await assert.rejects(f.change('revoke', original), { code: 'conflict' });
  await f.service.sweep(ctx, signal);
  assert.equal(f.batches.length, 0);
  f.deps.providers = savedProviders;
  const [resumed] = (await f.change('resume', paused)).rules;
  await f.service.sweep(ctx, signal);
  assert.equal(f.batches.length, 1);
  const second = await f.enable(false, { ...selected, threadId: 'other' });
  assert.deepEqual((await f.change('revoke', resumed)).rules, [second]);
  await f.change('revoke', second);
  assert.equal(f.records.size, 0);
});

test('an expired or consumed review cannot enable a revoked rule', async () => {
  const f = fixture();
  const preview = async () => ({
    action: 'enable',
    ...selected,
    review: (await f.service.manage(ctx, { action: 'preview', ...selected })).review.review,
    includeExisting: false,
  });
  const expired = await preview();
  f.advance();
  await assert.rejects(f.service.manage(ctx, expired), { code: 'conflict' });
  const enable = await preview();
  const [rule] = (await f.service.manage(ctx, enable)).rules;
  await f.change('revoke', rule);
  const reads = f.reads();
  await assert.rejects(f.service.manage(ctx, enable), { code: 'conflict' });
  assert.equal(f.reads(), reads);
  assert.equal(f.records.size, 0);
});

test('an oversized thread is paused before model processing', async () => {
  const f = fixture();
  await f.enable(true);
  f.thread.messages.push({ id: 'new', text: 'x'.repeat(32001) });
  await f.service.sweep(ctx, signal);
  const [rule] = (await f.service.manage(ctx, { action: 'list' })).rules;
  assert.equal(rule.status, 'tooLarge');
  assert.equal(rule.paused, true);
  assert.equal(f.batches.length, 0);
});

test('unavailable or changed sources cannot advance the watermark', async () => {
  const f = fixture();
  await f.enable(true);
  const providers = f.deps.providers;
  f.deps.providers = () => [];
  await f.service.sweep(ctx, signal);
  assert.equal((await f.service.manage(ctx, { action: 'list' })).rules[0].status, 'unavailable');
  f.deps.providers = providers;
  f.thread.cwd = '/another';
  f.advance();
  await f.service.sweep(ctx, signal);
  const [rule] = (await f.service.manage(ctx, { action: 'list' })).rules;
  assert.equal(rule.status, 'changed');
  assert.equal(rule.paused, true);
  assert.equal(f.batches.length, 0);
});
