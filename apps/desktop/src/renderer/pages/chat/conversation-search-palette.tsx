import { useBackdropDismiss } from '../../ui/use-backdrop-dismiss.js';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { createChatClient } from '@hi-harness/client-sdk';
import type {
  GoalSummary,
  MemoryRecallItem,
  RecentMessageHit,
  SidechatWorkspace,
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

interface BrowsePosition {
  x: number;
  y: number;
  anchor: { row: Element; top: number } | undefined;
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
  mainPreview?: string | undefined;
  goals: readonly GoalSummary[];
  onOpenMain(): void;
  onOpenGoal(goal: GoalSummary): void;
  onOpenSidechat(conversationId: string): Promise<void> | void;
  onNewSidechat(sources: SidechatWorkspace['sources']): void;
}) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [workspace, setWorkspace] = useState<SidechatWorkspace>();
  const [recentState, setRecentState] = useState<RemoteHitsState<RecentMessageHit>>({
    query: '',
    items: [],
  });
  const [memoryState, setMemoryState] = useState<RemoteHitsState<MemoryRecallItem>>({
    query: '',
    items: [],
  });
  const [searching, setSearching] = useState(false);
  const [activeKey, setActiveKey] = useState<string>();
  const resultsRef = useRef<HTMLDivElement>(null);
  const activeRow = useRef<HTMLButtonElement>(null);
  const optionFocused = useRef(false);
  const browsing = useRef<BrowsePosition | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const backdrop = useBackdropDismiss(onClose);

  useEffect(() => {
    setQuery('');
    setScope('all');
    navigateTo();
    setWorkspace(undefined);
    if (!open) return;
    let disposed = false;
    const timer = globalThis.setTimeout(() => inputRef.current?.focus(), 20);
    void client
      .sidechats()
      .then((ws) => {
        if (!disposed) setWorkspace(ws);
      })
      .catch(() => {});
    return () => {
      disposed = true;
      globalThis.clearTimeout(timer);
    };
  }, [open, client]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open || !trimmed) {
      setRecentState({ query: '', items: [] });
      setMemoryState({ query: '', items: [] });
      setSearching(false);
      return;
    }
    let disposed = false;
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
        if (disposed) return;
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
    return () => {
      disposed = true;
      globalThis.clearTimeout(timer);
    };
  }, [open, query]);

  const searchCtx = useMemo(
    () => ({
      agentName,
      mainPreview,
      goals,
      sidechats: workspace?.sessions ?? [],
      folderNames: new Map(workspace?.folders.map((folder) => [folder.id, folder.name])),
    }),
    [agentName, mainPreview, goals, workspace],
  );

  const trimmedQuery = query.trim();
  const hits = useMemo(() => {
    if (!open) return [];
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
  }, [open, query, trimmedQuery, searchCtx, recentState, memoryState, scope]);

  const quickActions = useMemo(() => {
    if (trimmedQuery.length > 0) return [];
    return [
      {
        id: 'new-sidechat',
        label: t('desktop.sidechats.newChat'),
        shortcut: '⌘N',
        icon: 'plus' as const,
        run: () => {
          onClose();
          onNewSidechat(workspace?.sources ?? []);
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
  }, [trimmedQuery, agentName, onClose, onNewSidechat, onOpenMain, workspace]);

  // Only follow the top-ranked result until the user chooses a specific option.
  const keys = [...quickActions.map((action) => action.id), ...hits.map((hit) => hit.key)];
  const activeIndex = activeKey === undefined ? 0 : keys.indexOf(activeKey);
  const selectedKey = keys[activeIndex];
  // Snippets add a second line. The parent recreates goals even when the rows are unchanged.
  const rowLines = hits.map((hit) => (hit.snippet ? 2 : 1)).join('');

  function rememberScrollAnchor(event?: MouseEvent) {
    const point = event ? { x: event.clientX, y: event.clientY } : browsing.current;
    if (!point) return;
    const list = resultsRef.current;
    const row = list?.ownerDocument.elementFromPoint(point.x, point.y)?.closest('[role="option"]');
    browsing.current = {
      ...point,
      anchor:
        row && list?.contains(row) ? { row, top: row.getBoundingClientRect().top } : undefined,
    };
  }

  function navigateTo(key?: string) {
    browsing.current = null;
    setActiveKey(key);
  }

  function changeQuery(value: string) {
    setQuery(value);
    navigateTo();
  }

  useLayoutEffect(() => {
    const row = activeRow.current;
    if (optionFocused.current) {
      // A focused button can disappear when a higher-ranked result enters the list.
      if (row) row.focus({ preventScroll: true });
      else {
        optionFocused.current = false;
        inputRef.current?.focus({ preventScroll: true });
      }
    }
    // A manual scroll leaves the keyboard selection intact. Keep the row under
    // the pointer in place even when previews change the height of earlier rows.
    const list = resultsRef.current;
    const position = browsing.current;
    if (!position) row?.scrollIntoView({ block: 'nearest' });
    else if (position.anchor && list?.contains(position.anchor.row)) {
      list.scrollTop += position.anchor.row.getBoundingClientRect().top - position.anchor.top;
    }
  }, [open, query, scope, activeIndex, selectedKey, rowLines]);

  useLayoutEffect(() => {
    const list = resultsRef.current;
    if (!list) return;
    let height = list.clientHeight;
    const observer = new ResizeObserver(() => {
      const previous = height;
      height = list.clientHeight;
      const row = activeRow.current;
      if (browsing.current || !row || height >= previous) return;
      // Reveal a row clipped by the resize, but leave a manually scrolled list alone.
      const bottom = row.getBoundingClientRect().bottom - list.getBoundingClientRect().top;
      if (bottom > height && bottom <= previous + 1) row.scrollIntoView({ block: 'nearest' });
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [open]);

  function optionProps(key: string) {
    const active = key === selectedKey;
    return {
      'aria-selected': active,
      className: active ? 'conv-search-row is-active' : 'conv-search-row',
      ref: active ? activeRow : undefined,
      onMouseMove: (event: MouseEvent<HTMLButtonElement>) => {
        if (browsing.current && browsing.current.anchor?.row !== event.currentTarget) {
          rememberScrollAnchor(event);
        }
        setActiveKey(key);
      },
      onFocus: () => {
        optionFocused.current = true;
        setActiveKey(key);
      },
      onBlur: () => {
        optionFocused.current = false;
      },
    };
  }

  function openHit(hit: ConversationSearchResult) {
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
    if (event.key === 'Tab') {
      browsing.current = null;
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!keys.length) return;
      const next = event.key === 'ArrowDown' ? activeIndex + 1 : Math.max(0, activeIndex) - 1;
      navigateTo(keys[(next + keys.length) % keys.length]);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (activeIndex < 0) return;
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
            value={query}
            placeholder={t('desktop.search.placeholder', { agentName })}
            onChange={(event) => changeQuery(event.target.value)}
          />
          {query ? (
            <button
              type="button"
              className="icon-button conv-search-clear"
              disabled={searching}
              aria-label={t('desktop.search.clear')}
              onClick={() => {
                changeQuery('');
                inputRef.current?.focus();
              }}
            >
              {searching ? <LoadingSpinner /> : <Icon name="close" />}
            </button>
          ) : (
            <kbd className="conv-search-kbd">Esc</kbd>
          )}
        </div>

        <div
          ref={resultsRef}
          className="conv-search-body"
          role="listbox"
          onScroll={() => rememberScrollAnchor()}
          onWheel={rememberScrollAnchor}
          onPointerDown={rememberScrollAnchor}
        >
          {quickActions.length > 0 && (
            <div className="conv-search-group">
              <div className="conv-search-group-label">{t('desktop.search.quickActions')}</div>
              {quickActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  role="option"
                  {...optionProps(action.id)}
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
              {trimmedQuery
                ? t('desktop.search.matchingChats', { count: hits.length })
                : t('desktop.search.recentChats')}
            </div>
            {hits.length === 0 ? (
              <div className="conv-search-empty">
                {searching ? t('desktop.search.searching') : t('desktop.search.empty')}
              </div>
            ) : (
              hits.map((hit) => {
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
                    {...optionProps(hit.key)}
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
                  if (item.id !== scope) {
                    setScope(item.id);
                    navigateTo();
                  }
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
