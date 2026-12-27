import type { ActivityEventDetails, EventRecord, Page } from '@hi-harness/contracts';

export const filters = ['all', 'review', 'waiting', 'received', 'other'] as const;
export type ActivityFilter = (typeof filters)[number];

function legacy(record: EventRecord) {
  return (
    record.delivery?.status === 'pending' && record.delivery.reason === 'legacy_receipt_unconfirmed'
  );
}

export function activityState(record: EventRecord) {
  const { delivery, evaluation, expiredAt } = record;
  if (legacy(record)) return 'legacy';
  if (evaluation?.status === 'discarded') return 'discarded';
  if (evaluation?.status === 'pending' && !expiredAt) return 'retry';
  if (evaluation?.decisions.some(({ tag }) => tag === 'do')) {
    if (delivery?.status === 'pending') return 'unconfirmed';
    if (delivery?.status !== 'accepted') return 'queued';
    return expiredAt ? 'receivedExpired' : 'accepted';
  }
  if (expiredAt) return 'expired';
  if (!evaluation) return 'collected';
  if (evaluation.decisions.some(({ tag }) => tag === 'wait')) return 'wait';
  if (evaluation.decisions.length && evaluation.decisions.every(({ tag }) => tag === 'trash'))
    return 'trash';
  return 'record';
}

const groups = {
  retry: 'review',
  discarded: 'review',
  legacy: 'review',
  unconfirmed: 'review',
  expired: 'review',
  wait: 'waiting',
  queued: 'waiting',
  collected: 'waiting',
  accepted: 'received',
  receivedExpired: 'received',
  record: 'other',
  trash: 'other',
} as const;

export function filterActivity(
  events: readonly EventRecord[],
  filter: ActivityFilter,
  source?: string,
) {
  const counts = { all: 0, review: 0, waiting: 0, received: 0, other: 0 };
  const sources = new Set<string>();
  const rows = [];
  for (const event of events) {
    const app = event.received.event.client.app;
    sources.add(app);
    if (source !== undefined && source !== app) continue;
    const group = groups[activityState(event)];
    counts.all++;
    counts[group]++;
    if (filter === 'all' || filter === group) rows.push(event);
  }
  return { counts, sources: [...sources].sort(), rows };
}

export function activityTargets(record: ActivityEventDetails) {
  const decisions = record.evaluation?.decisions ?? [];
  const actions = decisions.filter(({ tag }) => tag === 'do').length;
  const goals = new Map(record.goals?.map((goal) => [goal.goalSessionId, goal]));
  const handoffs = new Map(
    record.handoffs?.map(({ target, state }) => [target.type + ':' + target.id, state]),
  );
  return decisions.map(({ target, tag }) => {
    const key = target.type + ':' + target.id;
    const goal = target.type === 'goal_session' ? goals.get(target.id) : undefined;
    if (tag !== 'do')
      return {
        key,
        target,
        goal,
        state: tag === 'wait' && record.expiredAt ? ('expired' as const) : tag,
      };
    if (legacy(record)) return { key, target, goal, state: 'legacy' as const };
    // A partial batch receipt cannot identify which individual target is pending.
    const state =
      handoffs.get(key) ??
      (actions === 1 || record.delivery?.status === 'accepted'
        ? (record.delivery?.status ?? 'queued')
        : ('unavailable' as const));
    return { key, target, goal, state: state === 'pending' ? ('unconfirmed' as const) : state };
  });
}

export function appendActivity(previous: readonly EventRecord[], page: Page<EventRecord>) {
  const rows = new Map(previous.map((record) => [record.eventId, record]));
  for (const row of page.items) if (!rows.has(row.eventId)) rows.set(row.eventId, row);
  return [...rows.values()];
}
