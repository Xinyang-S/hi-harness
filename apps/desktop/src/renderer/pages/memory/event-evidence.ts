import type { MemoryEntry } from '@hi-harness/client-sdk';
import type { EventRecord } from '@hi-harness/contracts';
import { EVENT_MEMORY_CONTEXT_SEPARATOR } from '@hi-harness/contracts/event';
import { webhookJson } from '../chat/activity.js';

export type MemorySource = NonNullable<MemoryEntry['sources']>[number];
type Content = EventRecord['received']['event']['body'];
export type EventFields = { body: string; context?: string };

export function linkedEventId(source: MemorySource) {
  if (source.role !== 'event' || source.origin !== 'event') return;
  return /^event:([0-9a-f]{64})$/u.exec(source.sourceId)?.[1];
}

function agrees(saved: string, value: Content) {
  if (typeof value === 'string') return saved === value;
  // Native transports can reorder object keys. Match the complete value,
  // then use the saved serialization so quote offsets remain meaningful.
  try {
    return webhookJson(JSON.parse(saved)) === webhookJson(value);
  } catch {
    return false;
  }
}

export function eventFields(source: MemorySource, record: EventRecord): EventFields | undefined {
  const id = linkedEventId(source);
  const { event, receive_timestamp } = record.received;
  if (!id || record.eventId !== id || !source.receivedAt || source.receivedAt !== receive_timestamp)
    return;
  const chat = source.sourceConversation;
  if (chat) {
    const detail = event.client.detail;
    const origin = detail.source_conversation;
    const supplied =
      origin && typeof origin === 'object' && !Array.isArray(origin) ? origin : undefined;
    if (
      chat.app !== event.client.app ||
      (supplied && supplied.app !== chat.app) ||
      chat.id !== (supplied?.id ?? detail.source_conversation_id) ||
      (detail.source_conversation_id !== undefined && detail.source_conversation_id !== chat.id) ||
      (chat.connectionId && chat.connectionId !== (detail.connection_id ?? supplied?.connectionId))
    )
      return;
  }
  const size =
    typeof event.body === 'string' ? event.body.length : JSON.stringify(event.body).length;
  const body = source.text.slice(0, size);
  if (!agrees(body, event.body)) return;
  if (event.context === undefined) return source.text.length === size ? { body } : undefined;
  // The delimiter may also occur inside either field. Check it at the
  // measured boundary instead of splitting user-provided text on it.
  if (!source.text.startsWith(EVENT_MEMORY_CONTEXT_SEPARATOR, size)) return;
  const context = source.text.slice(size + EVENT_MEMORY_CONTEXT_SEPARATOR.length);
  return agrees(context, event.context) ? { body, context } : undefined;
}

type Match = { field: keyof EventFields; start: number; end: number };
export const maxMatches = 50;
export function quoteMatches(fields: EventFields, quote: string) {
  const matches: Match[] = [];
  if (quote.trim()) {
    for (const field of ['body', 'context'] as const) {
      const text = fields[field];
      if (text === undefined) continue;
      for (let start = text.indexOf(quote); start !== -1; start = text.indexOf(quote, start + 1)) {
        if (matches.length === maxMatches) return { matches, limited: true };
        matches.push({ field, start, end: start + quote.length });
      }
    }
  }
  return { matches, limited: false };
}

export function quoteExcerpt(fields: EventFields, match: Match) {
  const text = fields[match.field]!;
  const before = Math.max(0, match.start - 180);
  const after = match.end + 180;
  return {
    before:
      (before > 0 ? '…' : '') + text.slice(before, match.start).replace(/^[\uDC00-\uDFFF]/u, ''),
    quote: text.slice(match.start, match.end),
    after:
      text.slice(match.end, after).replace(/[\uD800-\uDBFF]$/u, '') +
      (after < text.length ? '…' : ''),
  };
}
