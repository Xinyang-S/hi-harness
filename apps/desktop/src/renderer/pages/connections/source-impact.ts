import {
  SourceConversationSchema,
  type EventRecord,
  type EventTarget,
} from '@hi-harness/contracts';
import { compareEvents, needsReceiptReview } from '../chat/activity.js';

// Match the tuple used by Event Service for source progress. Never join by an
// editable title, sender or room ID alone, even for a detached connection.
export function sourceThread(record: EventRecord) {
  const { app, detail } = record.received.event.client;
  const connection = detail.connection_id;
  const id = detail.source_conversation_id;
  if (
    typeof connection !== 'string' ||
    !connection.trim() ||
    !app.trim() ||
    typeof id !== 'string' ||
    !id.trim()
  )
    return;
  if (detail.source_conversation !== undefined) {
    const parsed = SourceConversationSchema.safeParse(detail.source_conversation);
    if (
      !parsed.success ||
      parsed.data.app !== app ||
      parsed.data.id !== id ||
      (parsed.data.connectionId !== undefined && parsed.data.connectionId !== connection)
    )
      return;
  }
  return JSON.stringify([connection, app, id]);
}

type Impact = 'accepted' | 'queued' | 'unconfirmed' | 'wait';
type Counts = Record<Impact, number>;
type Destination = { target: EventTarget; counts: Counts; affected: boolean };
type Route = { destination: Destination; state: Impact | 'expired' };
const empty = (): Counts => ({ accepted: 0, queued: 0, unconfirmed: 0, wait: 0 });
const key = ({ type, id }: EventTarget) => JSON.stringify([type, id]);

function receipts(record: EventRecord, verification: boolean) {
  // A queued aggregate on a partially delivered event says nothing about
  // a specific goal. Detail reads can supply a separate state per target.
  const states = new Map(record.handoffs?.map((item) => [key(item.target), item.state]));
  const single = record.evaluation?.decisions.filter(({ tag }) => tag === 'do').length === 1;
  const aggregate =
    single || record.delivery?.status === 'accepted' ? record.delivery?.status : undefined;
  return (target: EventTarget): Impact => {
    if (needsReceiptReview(record)) return 'unconfirmed';
    const state = states.get(key(target)) ?? aggregate;
    if (state === 'queued') return 'queued';
    return state === 'accepted' && !verification ? 'accepted' : 'unconfirmed';
  };
}

export function sourceImpact(
  selected: EventRecord,
  loaded: readonly EventRecord[],
  scope: 'main' | 'all',
  verification: boolean,
) {
  const source = sourceThread(selected);
  if (!source) return;
  const events = new Map(loaded.map((record) => [record.eventId, record]));
  events.set(selected.eventId, selected);
  const destinations = new Map<string, Destination>();
  const totals = empty();
  let affected = 0;
  const rows = [...events.values()]
    .filter((record) => sourceThread(record) === source)
    .sort(compareEvents)
    .map((record) => {
      const explicit = Boolean(record.received.event.target);
      const routes: Route[] = [];
      const receipt = receipts(record, verification);
      let changed = false;
      // A failed retry can retain earlier decisions. Keep those facts visible.
      for (const { target, tag } of record.evaluation?.decisions ?? []) {
        if (explicit || (tag !== 'do' && tag !== 'wait')) continue;
        const state = tag === 'do' ? receipt(target) : record.expiredAt ? 'expired' : 'wait';
        const id = key(target);
        const destination = destinations.get(id) ?? {
          target,
          counts: empty(),
          affected: scope === 'all' || target.type === 'main_session',
        };
        destinations.set(id, destination);
        routes.push({ destination, state });
        if (state === 'expired') continue;
        destination.counts[state]++;
        if (destination.affected) {
          changed = true;
          totals[state]++;
        }
      }
      if (changed) affected++;
      return { record, explicit, routes, changed };
    });
  return { rows, totals, affected, destinations: [...destinations.values()] };
}
