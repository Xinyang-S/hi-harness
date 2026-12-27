import assert from 'node:assert/strict';
import test from 'node:test';
import type { EventRecord, EventTarget } from '@hi-harness/contracts';
import { sourceImpact, sourceThread } from './source-impact.js';

const main: EventTarget = { type: 'main_session', id: 'same' };
const goal: EventTarget = { type: 'goal_session', id: 'same' };
const other: EventTarget = { type: 'goal_session', id: 'other' };
const detail = { connection_id: 'workspace', source_conversation_id: 'group' };
const now = '2026-12-25T11:00:00Z';
const accepted = {
  status: 'accepted',
  receivedAt: now,
  receipt: { batch_id: 'b', status: 'accepted' },
} as const;
const act = (target: EventTarget) => ({ target, tag: 'do' as const });
const wait = (target: EventTarget) => ({ target, tag: 'wait' as const });

function event(
  eventId: string,
  ...decisions: NonNullable<EventRecord['evaluation']>['decisions']
): EventRecord {
  return {
    eventId,
    received: {
      receive_timestamp: now,
      event: {
        timestamp: now,
        request_id: eventId,
        client: { app: 'chat', os: 'service', detail: { ...detail } },
        body: 'Weekly check',
      },
    },
    evaluation: { status: 'decided', batchId: 'b', decisions },
  };
}

test('the source tuple is opaque and exact, even if connected chats have the same name', () => {
  const seed = event('a');
  const another = event('b');
  another.received.event.client.detail.source_conversation = {
    app: 'chat',
    id: 'group',
    title: 'Same',
  };
  const others = ['connection', 'app', 'room', 'case'].map((id) => event(id, act(main)));
  others[0]!.received.event.client.detail.connection_id = 'other';
  others[1]!.received.event.client.app = 'other';
  others[2]!.received.event.client.detail.source_conversation_id = 'other';
  others[3]!.received.event.client.detail.source_conversation_id = 'Group';
  assert.deepEqual(
    sourceImpact(seed, [...others, another], 'all', false)?.rows.map((r) => r.record.eventId),
    ['b', 'a'],
  );
});

test('missing or contradictory source metadata does not produce a preview', () => {
  const item = event('no');
  const client = item.received.event.client;
  for (const malformed of [
    {},
    { ...detail, connection_id: ' ' },
    { ...detail, source_conversation_id: 1 },
    ...[
      null,
      { app: 'chat', id: 'group', connectionId: 'other' },
      { app: 'mail', id: 'group' },
      { app: 'chat', id: 'different' },
    ].map((source_conversation) => ({ ...detail, source_conversation })),
  ]) {
    client.detail = malformed;
    assert.equal(sourceThread(item), undefined);
    assert.equal(sourceImpact(item, [event('other')], 'all', false), undefined);
    assert.equal(sourceImpact(event('other'), [item], 'all', false)?.rows.length, 1);
  }
});

test('Main-only and all-chat scenarios count each event once and each affected target separately', () => {
  const seed = event('seed', act(main), act(goal), wait(other));
  seed.delivery = { status: 'pending', reason: 'receipt_unconfirmed' };
  seed.handoffs = [
    { target: goal, state: 'pending' },
    { target: main, state: 'accepted' },
  ];
  const loaded = [
    event('seed', wait(main)),
    event('second', wait(goal)),
    event('second', wait(goal)),
  ];
  const narrow = sourceImpact(seed, loaded, 'main', false)!;
  assert.equal(narrow.rows.length, 2);
  assert.equal(narrow.affected, 1);
  assert.deepEqual(narrow.totals, { accepted: 1, unconfirmed: 0, queued: 0, wait: 0 });
  assert.equal(narrow.destinations.filter((d) => !d.affected).length, 2);
  const wide = sourceImpact(seed, loaded, 'all', false)!;
  assert.equal(wide.affected, 2);
  assert.deepEqual(wide.totals, { accepted: 1, unconfirmed: 1, queued: 0, wait: 2 });
  assert.equal(wide.destinations.length, 3);
  assert.equal(sourceImpact(seed, loaded, 'all', true)?.totals.unconfirmed, 2);
});

test('exclude explicitly addressed events, expired waits and memory-only decisions', () => {
  const explicit = event('explicit', act(goal));
  explicit.received.event.target = goal;
  const expired = event('expired', wait(main), act(goal));
  expired.expiredAt = now;
  expired.delivery = accepted;
  const passive = event('passive', { target: main, tag: 'record' }, { target: goal, tag: 'trash' });
  passive.memoryDecision = { batchId: 'b', tag: 'record' };
  const result = sourceImpact(explicit, [expired, passive], 'all', false)!;
  assert.equal(result.rows.length, 3);
  assert.equal(result.affected, 1);
  assert.deepEqual(result.totals, { accepted: 1, queued: 0, wait: 0, unconfirmed: 0 });
  assert.equal(result.rows.find((row) => row.record === explicit)?.explicit, true);
  assert.equal(result.rows.find((row) => row.record === expired)?.routes[0]?.state, 'expired');
});

test('an aggregate pending or queued status does not establish per-target delivery', () => {
  const seed = event('seed', act(main), act(goal));
  seed.delivery = { status: 'queued' };
  assert.equal(sourceImpact(seed, [], 'all', false)?.totals.unconfirmed, 2);
  seed.handoffs = [{ target: goal, state: 'queued' }];
  assert.equal(sourceImpact(seed, [], 'all', false)?.totals.queued, 1);
  seed.delivery = { status: 'pending', reason: 'legacy_receipt_unconfirmed' };
  assert.equal(sourceImpact(seed, [], 'all', false)?.totals.unconfirmed, 2);
  delete seed.handoffs;
  seed.delivery = accepted;
  assert.equal(sourceImpact(seed, [], 'all', false)?.totals.accepted, 2);
  assert.equal(sourceImpact(seed, [], 'all', true)?.totals.unconfirmed, 2);
});

test('unfinished decisions retain earlier target evidence without fabricating a new handoff', () => {
  const seed = event('pending');
  seed.evaluation = {
    status: 'pending',
    batchId: 'failed',
    reason: 'provider_error',
    decisions: [act(goal)],
  };
  seed.delivery = { status: 'queued' };
  const skipped = event('discarded');
  skipped.evaluation = {
    status: 'discarded',
    batchId: 'failed',
    reason: 'input_too_large',
    decisions: [],
  };
  const collected = event('new');
  collected.evaluation = null;
  const result = sourceImpact(seed, [collected, skipped], 'all', false)!;
  assert.equal(result.rows.length, 3);
  assert.equal(result.affected, 1);
  assert.deepEqual(result.totals, { accepted: 0, queued: 1, unconfirmed: 0, wait: 0 });
});
