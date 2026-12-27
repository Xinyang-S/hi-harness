import { findDrafts } from './draft-search.js';
import type { ConversationDrafts } from './composer-draft.js';
import { useBackdropDismiss } from '../../ui/use-backdrop-dismiss.js';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { createChatClient } from '@hi-harness/client-sdk';
import type {
  GoalSummary,
  MemoryRecallItem,
  RecentMessageHit,
  SidechatSummary,
} from '@hi-harness/contracts';
import { memoryClient } from '../../host/chat-client.js';
import { Icon } from '../../ui/components.js';
import { LoadingSpinner } from '../../ui/loading.js';
import { t } from '../../i18n/locale.js';
import { runtimeIcons } from '../harnesses/harness-settings.js';
import { sidechatDisplayTitle } from './chat-timeline.js';
import {
  buildLocalConversationHits,
  fuseHybridConversationHits,
  type ConversationSearchResult,
  type SearchScope,
} from './conversation-search.js';
import './conversation-search-palette.css';

const inactive = () => () => {};
type Client = ReturnType<typeof createChatClient>;

function formatRelTime(iso: string | undefined): string {
  if (!iso) return '';
  const mins = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(mins) || mins < 1) return t('desktop.sidechats.now');
  if (mins < 60) return t('desktop.sidechats.minutes', { count: mins });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t('desktop.sidechats.hours', { count: hrs });
  const days = Math.floor(hrs / 24);
  return t('desktop.sidechats.days', { count: days });
}

interface RemoteHitsState<T> {
  query: string;
  items: T[];
}

export function ConversationSearchPalette({
  open,
  onClose,
  client,
  agentName,
  drafts,
  mainPreview,
  goals,
  onOpenMain,
  onOpenGoal,
  onOpenSidechat,
  onNewSidechat,
}: {
  open: boolean;
  onClose(): void;
  client: Client;
  agentName: string;
  drafts: ConversationDrafts;
  mainPreview?: string | undefined;
  goals: readonly GoalSummary[];
  onOpenMain(): void;
  onOpenGoal(goal: GoalSummary): void;
  onOpenSidechat(conversationId: string): Promise<void> | void;
  onNewSidechat(sources: import('@hi-harness/contracts').SidechatWorkspace['sources']): void;
}) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [sidechats, setSidechats] = useState<SidechatSummary[]>([]);
  const [sources, setSources] = useState<
    import('@hi-harness/contracts').SidechatWorkspace['sources']
  >([]);
  const [folderNames, setFolderNames] = useState<Map<string, string>>(new Map());
  const [recentState, setRecentState] = useState<RemoteHitsState<RecentMessageHit>>({
    query: '',
    items: [],
  });
  const [memoryState, setMemoryState] = useState<RemoteHitsState<MemoryRecallItem>>({
    query: '',
    items: [],
  });
  const draftMode = scope === 'drafts';
  // A local search must never become input to a remote recall after a tab change.
  const [draftQuery, setDraftQuery] = useState('');
  const visibleQuery = draftMode ? draftQuery : query;
  const setVisibleQuery = draftMode ? setDraftQuery : setQuery;
  const draftVersion = useSyncExternalStore(
    open && draftMode ? drafts.subscribe : inactive,
    drafts.version,
  );
  const [sideStatus, setSideStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [searching, setSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const backdrop = useBackdropDismiss(onClose);
  const searchSeq = useRef(0);

  useEffect(() => {
    if (!open) return;
    let loaded = false;
    setDraftQuery('');
    setSideStatus('loading');
    setQuery('');
    setScope('all');
    setRecentState({ query: '', items: [] });
    setMemoryState({ query: '', items: [] });
    setActiveIndex(0);
    let active = true;
    setSidechats([]);
    setSources([]);
    setFolderNames(new Map());
    const timer = globalThis.setTimeout(() => inputRef.current?.focus(), 20);
    void client
      .sidechats()
      .then((ws) => {
        if (!active) return;
        setSidechats(ws.sessions);
        setSources(ws.sources);
        setFolderNames(new Map(ws.folders.map((f) => [f.id, f.name])));
        loaded = true;
      })
      .finally(() => {
        if (active) setSideStatus(loaded ? 'ready' : 'failed');
      })
      .catch(() => {});
    return () => {
      active = false;
      globalThis.clearTimeout(timer);
    };
  }, [open, client]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setRecentState({ query: '', items: [] });
      setMemoryState({ query: '', items: [] });
      setSearching(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const timer = globalThis.setTimeout(() => {
      void Promise.allSettled([
        memoryClient.recallRecentMessages({
          query: trimmed,
          conversations: [
            { sourceKind: 'agent-main', connectionId: 'main', conversationId: 'main' },
          ],
          limit: 20,
        }),
        memoryClient.recall({
          query: trimmed,
          mode: 'hybrid',
          includeGraph: false,
          topK: 15,
        }),
      ]).then(([recentRes, memoryRes]) => {
        if (seq !== searchSeq.current) return;
        const recentFromApi = recentRes.status === 'fulfilled' ? [...recentRes.value.items] : [];
        const recentFromMemory =
          memoryRes.status === 'fulfilled' && memoryRes.value.recent?.state === 'used'
            ? [...memoryRes.value.recent.items]
            : [];
        setRecentState({ query: trimmed, items: [...recentFromApi, ...recentFromMemory] });
        setMemoryState({
          query: trimmed,
          items: memoryRes.status === 'fulfilled' ? [...memoryRes.value.items] : [],
        });
        setSearching(false);
      });
    }, 150);
    return () => globalThis.clearTimeout(timer);
  }, [open, query]);

  const searchCtx = useMemo(
    () => ({ agentName, mainPreview, goals, sidechats, folderNames }),
    [agentName, mainPreview, goals, sidechats, folderNames],
  );

  const trimmedQuery = visibleQuery.trim();
  const hits = useMemo(() => {
    if (draftMode) return open ? findDrafts(draftQuery, drafts, searchCtx) : [];
    const local = buildLocalConversationHits(query, searchCtx);
    // Only merge remote BM25 / vector hits when they belong to the current query,
    // preventing stale results from query A from leaking into query B while debouncing.
    const matchedRecent = recentState.query === trimmedQuery ? recentState.items : [];
    const matchedMemory = memoryState.query === trimmedQuery ? memoryState.items : [];
    const merged = trimmedQuery
      ? fuseHybridConversationHits(local, matchedRecent, matchedMemory, searchCtx)
      : local;
    const scoped = scope === 'all' ? merged : merged.filter((item) => item.scope === scope);
    return scoped.slice(0, 20);
  }, [
    query,
    trimmedQuery,
    searchCtx,
    recentState,
    memoryState,
    scope,
    open,
    draftMode,
    draftQuery,
    drafts,
    draftVersion,
  ]);

  const quickActions = useMemo(() => {
    if (draftMode || trimmedQuery.length > 0) return [];
    return [
      {
        id: 'new-sidechat',
        label: t('desktop.sidechats.newChat'),
        shortcut: '⌘N',
        icon: 'plus' as const,
        run: () => {
          onClose();
          onNewSidechat(sources);
        },
      },
      {
        id: 'open-main',
        label: t('desktop.search.openMain', { agentName }),
        shortcut: '⌘1',
        icon: 'chat' as const,
        run: () => {
          onClose();
          onOpenMain();
        },
      },
    ];
  }, [draftMode, trimmedQuery, agentName, onClose, onNewSidechat, onOpenMain, sources]);

  const totalCount = quickActions.length + hits.length;

  useEffect(() => {
    setActiveIndex(0);
  }, [visibleQuery, scope]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && draftMode)
      listRef.current
        ?.querySelector('[aria-selected="true"]')
        ?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, draftMode, open]);

  function openHit(hit: ConversationSearchResult) {
    if (
      draftMode &&
      !findDrafts(draftQuery, drafts, searchCtx).some((result) => result.key === hit.key)
    )
      return;
    onClose();
    if (hit.targetKind === 'main') {
      onOpenMain();
    } else if (hit.targetKind === 'goal' && hit.goalId) {
      const goal = goals.find((g) => g.goalId === hit.goalId);
      if (goal) onOpenGoal(goal);
    } else if (hit.targetKind === 'history' && hit.conversationId) {
      void onOpenSidechat(hit.conversationId);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (totalCount > 0) setActiveIndex((i) => (i + 1) % totalCount);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (totalCount > 0) setActiveIndex((i) => (i - 1 + totalCount) % totalCount);
    } else if (event.key === 'Enter' && event.target === inputRef.current) {
      event.preventDefault();
      if (activeIndex < quickActions.length) {
        quickActions[activeIndex]?.run();
      } else {
        const hit = hits[activeIndex - quickActions.length];
        if (hit) openHit(hit);
      }
    }
  }

  if (!open) return null;

  const scopes: { id: SearchScope; label: string }[] = [
    { id: 'all', label: t('desktop.search.scopeAll') },
    { id: 'sidechat', label: t('desktop.search.scopeSidechat') },
    { id: 'goal', label: t('desktop.search.scopeGoal') },
    { id: 'main', label: t('desktop.search.scopeMain') },
    { id: 'drafts', label: t('desktop.search.scopeDrafts') },
  ];

  return createPortal(
    <div className="conv-search-backdrop" role="presentation" {...backdrop}>
      <div
        className="conv-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('desktop.sidechats.search')}
        onKeyDown={handleKeyDown}
      >
        <div className="conv-search-header">
          <Icon name="search" />
          <input
            ref={inputRef}
            type="search"
            className="conv-search-input"
            value={visibleQuery}
            placeholder={
              draftMode
                ? t('desktop.search.draftPlaceholder')
                : t('desktop.search.placeholder', { agentName })
            }
            autoComplete="off"
            spellCheck={draftMode ? false : undefined}
            onChange={(event) => setVisibleQuery(event.target.value)}
          />
          {!draftMode && searching ? (
            <LoadingSpinner />
          ) : visibleQuery ? (
            <button
              type="button"
              className="icon-button conv-search-clear"
              aria-label={t('desktop.search.clear')}
              onClick={() => setVisibleQuery('')}
            >
              <Icon name="close" />
            </button>
          ) : (
            <kbd className="conv-search-kbd">Esc</kbd>
          )}
        </div>

        {draftMode && (
          <div className="conv-draft-hint" role="status">
            {t('desktop.search.draftNote')}
            {sideStatus !== 'ready' && (
              <span>
                {t(
                  sideStatus === 'loading'
                    ? 'desktop.search.draftSideLoading'
                    : 'desktop.search.draftSideFailure',
                )}
              </span>
            )}
          </div>
        )}
        <div ref={listRef} className="conv-search-body" role="listbox">
          {quickActions.length > 0 && (
            <div className="conv-search-group">
              <div className="conv-search-group-label">{t('desktop.search.quickActions')}</div>
              {quickActions.map((action, idx) => (
                <button
                  key={action.id}
                  type="button"
                  role="option"
                  aria-selected={activeIndex === idx}
                  className={`conv-search-row${activeIndex === idx ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={action.run}
                >
                  <span className="conv-search-row-icon">
                    <Icon name={action.icon} />
                  </span>
                  <span className="conv-search-row-main">
                    <span className="conv-search-row-title">{action.label}</span>
                  </span>
                  <kbd className="conv-search-kbd">{action.shortcut}</kbd>
                </button>
              ))}
            </div>
          )}

          <div className="conv-search-group">
            <div className="conv-search-group-label">
              {draftMode
                ? t('desktop.search.draftTitle', { count: hits.length })
                : trimmedQuery
                  ? t('desktop.search.matchingChats', { count: hits.length })
                  : t('desktop.search.recentChats')}
            </div>
            {hits.length === 0 ? (
              <div className="conv-search-empty">
                {draftMode ? (
                  sideStatus === 'loading' ? (
                    <LoadingSpinner />
                  ) : (
                    t(trimmedQuery ? 'desktop.search.draftMissing' : 'desktop.search.draftEmpty')
                  )
                ) : searching ? (
                  t('desktop.search.searching')
                ) : (
                  t('desktop.search.empty')
                )}
              </div>
            ) : (
              hits.map((hit, idx) => {
                const rowIndex = quickActions.length + idx;
                const runtimeIcon =
                  hit.runtimeKind && Object.hasOwn(runtimeIcons, hit.runtimeKind)
                    ? runtimeIcons[hit.runtimeKind as keyof typeof runtimeIcons]
                    : undefined;
                const isSemantic = hit.matchKinds.includes('vector');
                const isKeyword = hit.matchKinds.includes('keyword');
                return (
                  <button
                    key={hit.key}
                    type="button"
                    role="option"
                    aria-selected={activeIndex === rowIndex}
                    className={`conv-search-row${activeIndex === rowIndex ? ' is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(rowIndex)}
                    onClick={() => openHit(hit)}
                  >
                    <span className="conv-search-row-icon">
                      {runtimeIcon ? (
                        <img src={runtimeIcon} alt="" className="conv-search-runtime-icon" />
                      ) : (
                        <Icon
                          name={
                            hit.scope === 'goal'
                              ? 'goals'
                              : hit.scope === 'main'
                                ? 'chat'
                                : 'sidechats'
                          }
                        />
                      )}
                    </span>
                    <span className="conv-search-row-main">
                      <span className="conv-search-row-title">
                        {hit.targetKind === 'history' ? sidechatDisplayTitle(hit.title) : hit.title}
                      </span>
                      {hit.snippet && (
                        <span className="conv-search-row-snippet">{hit.snippet}</span>
                      )}
                    </span>
                    <span className="conv-search-row-meta">
                      {trimmedQuery && (isSemantic || isKeyword) && (
                        <span
                          className={`conv-search-match-tag${isSemantic ? ' is-semantic' : ''}`}
                        >
                          {isSemantic ? t('desktop.search.semantic') : 'BM25'}
                        </span>
                      )}
                      {hit.tag && <span className="conv-search-tag">{hit.tag}</span>}
                      {hit.updatedAt && (
                        <span className="conv-search-time">{formatRelTime(hit.updatedAt)}</span>
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="conv-search-footer">
          <div className="conv-search-scopes" role="tablist">
            {scopes.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={scope === item.id}
                className={`conv-search-scope-pill${scope === item.id ? ' is-selected' : ''}`}
                onClick={() => {
                  setScope(item.id);
                  inputRef.current?.focus();
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="conv-search-hints">
            <span>
              <kbd>↑</kbd> <kbd>↓</kbd>
            </span>
            <span>
              <kbd>↵</kbd> {t('desktop.search.open')}
            </span>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
