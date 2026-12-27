import { ChannelError } from '@hi-harness/contracts';
import { z } from 'zod';
import type { MessagePriority, PriorityEntry } from './priority.js';

type Lane = 'normal' | 'attention' | 'muted';

// The live collector and the preview must agree on which match takes precedence.
export function decidePriority(
  policy: MessagePriority,
  chat: string,
  sender: unknown,
  mentions: unknown,
  self: string,
) {
  function matches(entry: PriorityEntry) {
    if (entry.type === 'chat') return entry.id === chat;
    if (entry.type === 'person') return entry.id === sender;
    return Array.isArray(mentions) && mentions.includes(entry.id === 'mention-me' ? self : 'all');
  }
  const mention = policy.attention.find((item) => item.type === 'rule' && matches(item));
  const muted = !mention && policy.muted.find(matches);
  const match = mention || muted || policy.attention.find(matches);
  const lane: Lane = muted ? 'muted' : match ? 'attention' : 'normal';
  return { lane, reason: match?.type === 'rule' ? match.id : (match?.type ?? null) };
}

export function changePriority(
  current: MessagePriority,
  item: PriorityEntry,
  list: 'attention' | 'muted' | null,
) {
  const keep = (existing: PriorityEntry) => existing.type !== item.type || existing.id !== item.id;
  const next = { attention: current.attention.filter(keep), muted: current.muted.filter(keep) };
  if (list) next[list].push(item);
  return next;
}

const preview = z.strictObject({
  person: z.string().min(1).nullable(),
  chat: z.string().min(1).nullable(),
  change: z
    .strictObject({
      field: z.enum(['person', 'chat', 'mention-me', 'mention-all']),
      lane: z.enum(['normal', 'attention', 'muted']),
    })
    .nullable(),
});

export function previewPriority(current: MessagePriority, body: unknown) {
  const input = preview.safeParse(body);
  if (!input.success) throw new ChannelError('invalid_input');
  const { chat, person, change } = input.data;
  const entries = [...current.attention, ...current.muted];
  for (const type of ['chat', 'person'] as const) {
    const id = input.data[type];
    if (id !== null && !entries.some((item) => item.type === type && item.id === id))
      throw new ChannelError('invalid_input');
  }
  // Saved IDs are nonempty. Empty IDs stand for an unlisted sender or group
  // only in this simulation, including when trying a rule for that example.
  let proposed = current;
  if (change) {
    const { field, lane } = change;
    const item: PriorityEntry =
      field === 'chat' || field === 'person'
        ? { type: field, id: input.data[field] ?? '', label: field }
        : { type: 'rule', id: field, label: field };
    proposed = changePriority(current, item, lane === 'normal' ? null : lane);
  }
  const scenarios = {
    plain: [],
    'mention-me': ['self'],
    'mention-all': ['all'],
    both: ['self', 'all'],
  };
  return {
    items: Object.entries(scenarios).map(([scenario, mentions]) => {
      const decide = (policy: MessagePriority) =>
        decidePriority(policy, chat ?? '', person ?? '', mentions, 'self');
      return { scenario, current: decide(current), proposed: decide(proposed) };
    }),
  };
}
