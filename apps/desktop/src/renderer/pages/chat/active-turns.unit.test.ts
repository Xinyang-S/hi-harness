import assert from 'node:assert/strict';
import test from 'node:test';
import type { SidechatSummary, SidechatWorkspace, TurnView } from '@hi-harness/contracts';
import { activeChats, maxStops, stopReviewed, type StopResult } from './active-turns.js';

function row(id: string): SidechatSummary {
  return {
    conversationId: id,
    profileId: 'pi',
    title: 'Work ' + id,
    createdAt: '2026-01-01',
    folderId: 'repo',
    archived: false,
    activeTurn: { turnId: 'turn-' + id, state: 'running', queued: 2 },
  };
}
function list(...sessions: SidechatSummary[]): SidechatWorkspace {
  return {
    sessions,
    folders: [{ id: 'repo', name: 'Project', parentId: null }],
    sources: [],
    pendingOrigins: 0,
  };
}
function stopped(conversationId: string, turnId: string): TurnView {
  return {
    conversationId,
    turnId,
    state: 'cancelled',
    messageId: 'input',
    updatedAt: '2026-01-01',
  };
}

test('ignore archived, unbound, queued and legacy rows without a live ID', () => {
  const { activeTurn: _, ...legacy } = row('old');
  const active = activeChats(
    list(
      { ...row('archived'), archived: true },
      { ...row('external'), sidechatOrigin: 'external' },
      { ...legacy, status: 'running' },
      row('live'),
    ),
  );
  assert.deepEqual(
    active.map((c) => [c.conversationId, c.project]),
    [['live', 'Project']],
  );
});

test('revalidate every turn and keep separate receipts, including an unavailable or changed row', async () => {
  const reviewed = activeChats(
    list(...['changed', 'renamed', 'queue', 'gone', 'first', 'uncertain', 'read', 'last'].map(row)),
  );
  const writes: string[] = [];
  const results: StopResult[] = [];
  await stopReviewed(
    {
      sidechats: async (page) => {
        const id = page!.onlyId!;
        assert.equal(page!.limit, 1);
        const item = row(id);
        if (id === 'read') throw Error('offline');
        if (id === 'gone') return list();
        if (id === 'changed') item.activeTurn!.turnId = 'next';
        if (id === 'renamed') item.title = 'Other title';
        if (id === 'queue') item.activeTurn!.queued++;
        return list(item);
      },
      cancelTurn: async (id, turn) => {
        writes.push(turn);
        if (id === 'uncertain') throw Error('response lost');
        const result = stopped(id, turn);
        if (id === 'last') result.state = 'cancelling';
        return result;
      },
    },
    reviewed,
    () => true,
    (_, state) => results.push(state),
  );
  assert.deepEqual(writes, ['turn-first', 'turn-uncertain', 'turn-last']);
  assert.deepEqual(results, [
    'changed',
    'changed',
    'changed',
    'changed',
    'cancelled',
    'uncertain',
    'unavailable',
    'requested',
  ]);
});

test('closing during a check skips this and later requests, and oversized batches never start', async () => {
  let live = true,
    reads = 0,
    writes = 0;
  const controls = {
    sidechats: async () => {
      reads++;
      live = false;
      return list(row('a'));
    },
    cancelTurn: async () => {
      writes++;
      return stopped('a', 'turn-a');
    },
  };
  const items = activeChats(list(row('a'), row('b')));
  const result = () => assert.fail('no receipt expected');
  await stopReviewed(controls, Array(maxStops + 1).fill(items[0]), () => live, result);
  assert.equal(reads, 0);
  await stopReviewed(controls, items, () => live, result);
  assert.equal(reads, 1);
  assert.equal(writes, 0);
});
