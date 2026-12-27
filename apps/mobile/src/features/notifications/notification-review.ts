import type { AttentionItem } from '@hi-harness/contracts';

export type ResultGroup = {
  id: string;
  conversationId: string;
  messageId: string;
  cards: AttentionItem[];
};

function persistedResult(item: AttentionItem) {
  return (
    item.kind === 'result' &&
    !item.requiresAction &&
    !item.approvalId &&
    item.presentation?.variant !== 'approval'
  );
}

function validId(value: string | undefined): value is string {
  return !!value && value.length <= 160 && value.trim() === value;
}

// A receipt belongs to a message, so two cards with the same target cannot be selected separately.
export function notificationTargets(items: readonly AttentionItem[]) {
  const groups = new Map<string, ResultGroup>();
  const byCard = new Map<string, ResultGroup>();
  for (const card of items) {
    const { conversationId, messageId } = card;
    if (!validId(conversationId) || !validId(messageId)) continue;
    const id = JSON.stringify([conversationId, messageId]);
    const group = groups.get(id) ?? { id, conversationId, messageId, cards: [] };
    group.cards.push(card);
    groups.set(id, group);
  }
  for (const [id, group] of groups) {
    if (group.cards.some((card) => !persistedResult(card) || card.seen)) {
      groups.delete(id);
      continue;
    }
    for (const card of group.cards) byCard.set(card.key, group);
  }
  return { groups, byCard };
}

export function filterNotifications(
  items: readonly AttentionItem[],
  query: string,
  kind: AttentionItem['kind'] | 'all',
  source: 'all' | 'main' | 'goal' | 'side',
  labels: (item: AttentionItem) => readonly string[],
) {
  const terms = query.toLowerCase().trim().split(/\s+/u);
  return items.filter((item) => {
    if (kind !== 'all' && item.kind !== kind) return false;
    const origin =
      item.presentation?.source ??
      (item.goalId ? 'goal' : item.conversationPurpose === 'history' ? 'side' : undefined);
    if (source !== 'all' && source !== origin) return false;
    const text = [item.title, item.summary, item.sourceLabel, ...labels(item)]
      .join(' ')
      .toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

function sameCards(a: ResultGroup, b: ResultGroup | undefined) {
  if (!b || b.cards.length !== a.cards.length) return false;
  return a.cards.every((card) =>
    b.cards.some(
      (other) =>
        other.key === card.key &&
        other.createdAt === card.createdAt &&
        other.title === card.title &&
        other.summary === card.summary &&
        other.sourceLabel === card.sourceLabel &&
        other.presentation?.conversationTitle === card.presentation?.conversationTitle &&
        other.presentation?.source === card.presentation?.source &&
        other.goalId === card.goalId,
    ),
  );
}

export type ReadResult =
  | { status: 'unavailable' | 'unverified' }
  | { status: 'changed'; items: readonly AttentionItem[] }
  | {
      status: 'verified';
      items: readonly AttentionItem[];
      confirmed: number;
      retry: ResultGroup[];
    };

export async function markReviewed(
  selected: readonly ResultGroup[],
  load: () => Promise<readonly AttentionItem[]>,
  mark: (conversationId: string, ids: string[]) => Promise<unknown>,
  active: () => boolean,
): Promise<ReadResult | undefined> {
  if (!active() || !selected.length) return;
  const before = await load().catch(() => undefined);
  if (!active()) return;
  if (!before) return { status: 'unavailable' };
  const { groups } = notificationTargets(before);
  const batches = new Map<string, string[]>();
  for (const target of selected) {
    const current = groups.get(target.id);
    if (!current || !sameCards(target, current)) return { status: 'changed', items: before };
    const ids = batches.get(current.conversationId) ?? [];
    ids.push(current.messageId);
    batches.set(current.conversationId, ids);
  }
  for (const [conversationId, ids] of batches) {
    for (let index = 0; index < ids.length; index += 100) {
      if (!active()) return;
      // A dropped response may hide a committed write. Only the next snapshot can confirm it.
      await mark(conversationId, ids.slice(index, index + 100)).catch(() => undefined);
    }
  }
  if (!active()) return;
  const after = await load().catch(() => undefined);
  if (!active()) return;
  if (!after) return { status: 'unverified' };
  const pending = notificationTargets(after).groups;
  let confirmed = 0;
  const retry: ResultGroup[] = [];
  for (const target of selected) {
    if (
      target.cards.every((card) =>
        after.some(
          (item) =>
            item.key === card.key &&
            item.conversationId === target.conversationId &&
            item.messageId === target.messageId &&
            item.seen &&
            persistedResult(item),
        ),
      )
    )
      confirmed++;
    else if (sameCards(target, pending.get(target.id))) retry.push(target);
  }
  return { status: 'verified', items: after, confirmed, retry };
}
