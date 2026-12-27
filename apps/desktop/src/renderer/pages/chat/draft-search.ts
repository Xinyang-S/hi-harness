import type { ConversationDrafts } from './composer-draft.js';
import type { ConversationSearchResult, LocalSearchContext } from './conversation-search.js';
import { t } from '../../i18n/locale.js';

function snippet(text: string, match: number) {
  const start = Math.max(0, match - 32);
  const end = start + 120;
  return (start > 0 ? '…' : '') + text.slice(start, end) + (text.length > end ? '…' : '');
}

// Only visible composer text and current navigation labels enter this local index.
export function findDrafts(query: string, drafts: ConversationDrafts, context: LocalSearchContext) {
  const targets = new Map<string, ConversationSearchResult>();
  function add(
    id: string | undefined,
    target: Pick<
      ConversationSearchResult,
      'targetKind' | 'scope' | 'title' | 'goalId' | 'runtimeKind'
    >,
    tag: string,
  ) {
    if (id && !targets.has(id))
      targets.set(id, {
        ...target,
        tag,
        key: 'draft:' + id,
        conversationId: id,
        matchKinds: [],
        score: 0,
      });
  }
  add(
    drafts.chatId(null),
    { targetKind: 'main', scope: 'main', title: context.agentName },
    t('desktop.search.scopeMain'),
  );
  for (const goal of context.goals)
    add(
      drafts.chatId(goal.goalId),
      { targetKind: 'goal', scope: 'goal', title: goal.title, goalId: goal.goalId },
      t('desktop.search.scopeGoal'),
    );
  for (const chat of context.sidechats) {
    if (chat.archived || chat.external || chat.sidechatOrigin === 'external') continue;
    add(
      chat.conversationId,
      {
        targetKind: 'history',
        scope: 'sidechat',
        title: chat.title,
        runtimeKind: chat.runtimeKind,
      },
      t('desktop.search.scopeSidechat'),
    );
  }
  const needle = query.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  const hits: ConversationSearchResult[] = [];
  for (const draft of drafts.previews()) {
    const target = targets.get(draft.id);
    if (!target) continue;
    const text = draft.text.trim().replace(/\s+/g, ' ');
    const index = text.toLocaleLowerCase().indexOf(needle);
    if (index < 0 && !target.title.toLocaleLowerCase().includes(needle)) continue;
    const parts = [
      draft.files ? t('desktop.search.draftFiles', { count: draft.files }) : '',
      draft.references ? t('desktop.search.draftReferences', { count: draft.references }) : '',
      snippet(text, index),
    ].filter(Boolean);
    hits.push({ ...target, snippet: parts.join(' · ') });
  }
  return hits;
}
