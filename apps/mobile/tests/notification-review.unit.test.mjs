import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterNotifications,
  markReviewed,
  notificationTargets,
} from '../dist/features/notifications/notification-review.js';

function notice(key, changes = {}) {
  return {
    key,
    title: 'Launch',
    sourceLabel: 'Team',
    summary: 'Next steps',
    kind: 'result',
    conversationId: 'one',
    messageId: key,
    requiresAction: false,
    createdAt: '2026-04-02T01:00:00Z',
    ...changes,
  };
}
const first = notice('a', { presentation: { source: 'main', variant: 'result' } });
const second = notice('b', { conversationId: 'two', goalId: 'goal', title: '旅程' });
const alias = notice('other', { messageId: 'a', summary: 'Related' });
const acknowledged = (item) => ({ ...item, seen: true });
const chosen = (items) => [...notificationTargets(items).groups.values()];
const active = () => true;

test('search covers localized labels, text, source and kind without changing the snapshot', () => {
  const items = [
    first,
    second,
    notice('task', { kind: 'approval', conversationPurpose: 'history' }),
  ];
  const filter = (query, kind = 'all', source = 'all') =>
    filterNotifications(items, query, kind, source, () => ['Main chat']);
  assert.deepEqual(filter('MaIn   STEPS', 'result', 'main'), [first]);
  assert.deepEqual(filter(' 旅程 ', 'all', 'goal'), [second]);
  assert.deepEqual(filter('', 'approval', 'side'), [items[2]]);
  assert.deepEqual(filter('missing'), []);
  assert.equal(items.length, 3);
});
test('only result messages with exact receipt targets and no associated actions are eligible', () => {
  const items = [
    first,
    alias,
    second,
    acknowledged(notice('seen')),
    notice('wrong', { messageId: ' id ' }),
    notice('big', { conversationId: 'z'.repeat(161) }),
    notice('empty', { messageId: undefined }),
    notice('task', { requiresAction: true }),
    notice('no', { kind: 'failed' }),
    notice('hidden', { approvalId: 'approval' }),
    notice('ask', { presentation: { source: 'side', variant: 'approval' } }),
  ];
  const { groups, byCard } = notificationTargets(items);
  assert.equal(groups.size, 2);
  assert.equal(byCard.size, 3);
  assert.equal(byCard.get('a'), byCard.get('other'));
  const blocked = notice('task', { kind: 'approval', messageId: 'a' });
  assert.deepEqual(chosen([first, blocked]), []);
});

test('reviews all linked cards, groups exact IDs by chat and leaves earlier unread content untouched', async () => {
  const third = notice('c');
  const items = [notice('older'), first, alias, second, third];
  const calls = [];
  const snapshots = [items, [items[0], ...items.slice(1).map(acknowledged)]];
  const result = await markReviewed(
    chosen(items.slice(1)),
    async () => snapshots.shift(),
    async (...args) => calls.push(args),
    active,
  );
  assert.deepEqual(calls, [
    ['one', ['a', 'c']],
    ['two', ['b']],
  ]);
  assert.equal(result.confirmed, 3);
  assert.equal(result.items[0].seen, undefined);
  assert.deepEqual(result.retry, []);
});

test('any changed, missing, newly linked or action-required selection blocks the whole send', async () => {
  for (const items of [
    [first],
    [first, second, alias],
    [first, { ...second, summary: 'changed' }],
    [first, acknowledged(second)],
    [first, { ...second, requiresAction: true }],
    [first, { ...second, messageId: 'another' }],
  ]) {
    let attempts = 0;
    const result = await markReviewed(
      chosen([first, second]),
      async () => items,
      async () => attempts++,
      active,
    );
    assert.equal(result.status, 'changed');
    assert.equal(attempts, 0);
  }
});
test('checks reported reads after an ambiguous write and retains only unchanged unread messages', async () => {
  const absent = notice('gone');
  const changed = notice('edited');
  const before = [first, second, absent, changed];
  const views = [before, [acknowledged(first), second, { ...changed, title: 'Revised' }]];
  const result = await markReviewed(
    chosen(before),
    async () => views.shift(),
    async (id) => {
      if (id === 'one') throw Error('lost response');
      return { ok: true };
    },
    active,
  );
  assert.equal(result.confirmed, 1);
  assert.deepEqual(result.retry, chosen([second]));
});
test('a partially observed linked message cannot be claimed as confirmed or retried automatically', async () => {
  const items = [first, alias];
  const views = [items, [acknowledged(first)]];
  const result = await markReviewed(
    chosen(items),
    async () => views.shift(),
    async () => ({ ok: true }),
    active,
  );
  assert.equal(result.confirmed, 0);
  assert.deepEqual(result.retry, []);
});
test('preflight failure sends nothing and missing follow-up blocks an automatic retry', async () => {
  for (const failBefore of [true, false]) {
    let writes = 0;
    const result = await markReviewed(
      chosen([first]),
      async () => {
        if (failBefore || writes) throw Error('offline');
        return [first];
      },
      async () => writes++,
      active,
    );
    assert.equal(result.status, failBefore ? 'unavailable' : 'unverified');
    assert.equal(writes, failBefore ? 0 : 1);
  }
});
test('a changed session stops later operations and never returns the previous account snapshot', async () => {
  for (const turn of ['before', 'request', 'verify']) {
    let calls = 0,
      reads = 0,
      current = true;
    const items = [first, second];
    const result = await markReviewed(
      chosen(items),
      async () => {
        reads++;
        if (turn === 'before' || (turn === 'verify' && reads === 2)) current = false;
        return items;
      },
      async () => {
        calls++;
        if (turn === 'request') current = false;
      },
      () => current,
    );
    assert.equal(result, undefined);
    assert.equal(calls, turn === 'before' ? 0 : turn === 'request' ? 1 : 2);
  }
});
test('batches at the Gateway limit even if a future host supplies a longer snapshot', async () => {
  const items = Array.from({ length: 101 }, (_, index) => notice(String(index)));
  const sizes = [];
  await markReviewed(
    chosen(items),
    async () => items,
    async (_, ids) => sizes.push(ids.length),
    active,
  );
  assert.deepEqual(sizes, [100, 1]);
});
