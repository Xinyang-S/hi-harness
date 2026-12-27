import type { AttentionItem, ChatSnapshot, GoalSummary } from '@hi-harness/contracts';
import type { createChatClient } from '@hi-harness/client-sdk';
import { t } from '../../i18n/locale.js';

export type InboxClient = Pick<
  ReturnType<typeof createChatClient>,
  'get' | 'goal' | 'notifications'
>;
export type InboxDestination =
  | { kind: 'history'; snapshot: ChatSnapshot }
  | { kind: 'goal'; goal: Pick<GoalSummary, 'goalId' | 'title'> }
  | { kind: 'main' };

export const inboxFilters = ['all', 'approval', 'failed', 'unseen', 'recent'] as const;
export type InboxFilter = (typeof inboxFilters)[number];
const rank = { approval: 0, failed: 1, unseen: 2, recent: 3 };

function category(item: AttentionItem): keyof typeof rank {
  if (item.kind === 'approval' || item.kind === 'failed') return item.kind;
  // Legacy results without a message ID cannot receive a read receipt.
  if (item.kind === 'result' && !item.requiresAction && item.messageId && !item.seen)
    return 'unseen';
  return 'recent';
}

function sourceName(item: AttentionItem) {
  const source =
    item.presentation?.source ??
    (item.conversationPurpose === 'history' ? 'side' : item.goalId ? 'goal' : 'main');
  const title =
    item.presentation?.conversationTitle ?? (!item.presentation ? item.sourceLabel : '');
  const label = t(`desktop.inbox.${source}`);
  return title && title !== label ? label + ' · ' + title : label;
}

export function inboxRows(items: readonly AttentionItem[], filter: InboxFilter, query: string) {
  const term = query.trim().toLowerCase();
  return items
    .map((item) => {
      const group = category(item);
      const source = sourceName(item);
      const summary =
        item.kind === 'approval' || item.kind === 'failed'
          ? t(`desktop.inbox.${item.kind}Hint`)
          : item.summary || item.title;
      const time = Date.parse(item.createdAt);
      return { item, group, source, summary, time };
    })
    .filter(
      ({ group, source, summary }) =>
        (filter === 'all' || filter === group) &&
        (!term || source.toLowerCase().includes(term) || summary.toLowerCase().includes(term)),
    )
    .sort(
      (a, b) =>
        rank[a.group] - rank[b.group] ||
        (Number.isFinite(b.time) ? b.time : 0) - (Number.isFinite(a.time) ? a.time : 0),
    );
}

// A Goal update may have been delivered in Main Chat. Only routing fields
// identify the destination. The presentation source is for display.
export async function resolveInboxDestination(
  client: InboxClient,
  item: AttentionItem,
): Promise<InboxDestination> {
  if (item.conversationPurpose === 'history') {
    const snapshot = await client.get(item.conversationId);
    if (snapshot.purpose !== 'history' || snapshot.conversationId !== item.conversationId)
      throw new Error('missing_side_chat');
    return { kind: 'history', snapshot };
  }
  if (item.goalId) {
    const goal = await client.goal(item.goalId);
    if (goal.goalId !== item.goalId) throw new Error('missing_goal');
    return { kind: 'goal', goal };
  }
  return { kind: 'main' };
}
