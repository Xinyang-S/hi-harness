import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activityState,
  activityTargets,
  filterActivity,
  appendActivity,
} from '../dist/features/activity/activity.js';

const main = { type: 'main_session', id: 'same' };
const goal = { type: 'goal_session', id: 'same' };
function row(eventId, app, tag = 'do', delivery) {
  return {
    eventId,
    received: { event: { client: { app } } },
    evaluation: { status: 'decided', decisions: [{ tag, target: main }] },
    delivery,
  };
}

test('partial receipts belong to their exact target, never to every action in a batch', () => {
  const item = row('1', 'Mail', 'do', { status: 'pending', reason: 'receipt_unconfirmed' });
  item.evaluation.decisions.push(
    { tag: 'do', target: goal },
    { tag: 'wait', target: { type: 'goal_session', id: 'later' } },
  );
  item.goals = [{ goalId: 'public-goal', goalSessionId: 'same', title: 'Launch' }];
  assert.deepEqual(
    activityTargets(item).map((t) => t.state),
    ['unavailable', 'unavailable', 'wait'],
  );
  item.handoffs = [
    { target: goal, state: 'accepted' },
    { target: main, state: 'pending' },
  ];
  const [first, second, third] = activityTargets(item);
  assert.equal(first.state, 'unconfirmed');
  assert.equal(first.goal, undefined);
  assert.equal(second.state, 'accepted');
  assert.equal(second.goal.goalId, 'public-goal');
  assert.equal(third.state, 'wait');
  assert.equal(third.goal, undefined);
  item.expiredAt = '2026-12-27T10:00:00Z';
  assert.equal(activityTargets(item)[2].state, 'expired');
  item.delivery.reason = 'legacy_receipt_unconfirmed';
  assert.equal(activityState(item), 'legacy');
  assert.deepEqual(
    activityTargets(item).map((t) => t.state),
    ['legacy', 'legacy', 'expired'],
  );
});

test('source and state counts include only distinct loaded events, even on overlapping pages', () => {
  const first = row('one', 'Mail', 'wait');
  const events = appendActivity([first], {
    items: [
      row('one', 'Mail', 'do', { status: 'accepted' }),
      row('two', 'Calendar', 'do', { status: 'accepted' }),
      row('three', 'Calendar', 'trash'),
      row('four', 'Mail', 'do', { status: 'pending', reason: 'receipt_unconfirmed' }),
      row('five', 'Mail', 'do', { status: 'queued' }),
    ],
  });
  assert.deepEqual(filterActivity(events, 'all').counts, {
    all: 5,
    review: 1,
    waiting: 2,
    received: 1,
    other: 1,
  });
  const selected = filterActivity(events, 'review', 'Mail');
  assert.deepEqual(selected.counts, { all: 3, review: 1, waiting: 2, received: 0, other: 0 });
  assert.deepEqual(selected.sources, ['Calendar', 'Mail']);
  assert.deepEqual(
    selected.rows.map((r) => r.eventId),
    ['four'],
  );
  assert.deepEqual(filterActivity(events, 'received', 'Mail').rows, []);
  assert.equal(activityState(events[0]), 'wait');
});

test('terminal and incomplete decisions retain distinct labels without manufacturing a delivery', () => {
  const event = row('1', 'Calendar', 'wait');
  assert.equal(activityState(event), 'wait');
  event.evaluation.status = 'pending';
  assert.equal(activityState(event), 'retry');
  event.evaluation.status = 'discarded';
  assert.equal(activityState(event), 'discarded');
  event.evaluation = null;
  assert.equal(activityState(event), 'collected');
  assert.deepEqual(activityTargets(event), []);
  event.expiredAt = '2026-12-27T10:00:00Z';
  assert.equal(activityState(event), 'expired');
  const mixed = row('2', 'Mail', 'do', { status: 'accepted' });
  mixed.expiredAt = event.expiredAt;
  assert.equal(activityState(mixed), 'receivedExpired');
  assert.equal(activityTargets(mixed)[0].state, 'accepted');
});
