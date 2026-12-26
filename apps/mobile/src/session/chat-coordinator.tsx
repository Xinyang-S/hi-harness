import { syncDelivered } from './push-inbox';
import { lastSidechatUpdate, sendFirstTurn, type FirstTurn } from '../features/chat/sidechats';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  CardResponse,
  ChatProfile,
  ChatSnapshot,
  ConversationRun,
  GoalSummary,
  MessageQuoteInput,
  MessageReference,
  RuntimeModel,
  RuntimeModelSelection,
  RuntimePermission,
  RuntimeUserInputAnswers,
  SessionReferenceItem,
  SessionReferenceSource,
  SidechatCommand,
  SidechatSummary,
  SidechatWorkspace,
} from '@hi-harness/contracts';
import { createChatClient, type ChatSubscription, type SyncState } from '@hi-harness/client-sdk';
import { isAuthError, useConnection } from './connection-manager';
import { getMobileDatabase } from '../storage/profiles';
import {
  mergeEarlierMessages,
  mergeRunSummaries,
  sanitizeReferenceTitle,
  selectHistoryPageCursor,
  snapshotMatchesTarget,
  type ActiveChatTarget,
  type HistoryPageCursor,
} from '../features/chat/chat-projection';
import { AsyncScopeGuard, type FailedSendItem } from '../state/app-state';

export type ChatClientInstance = ReturnType<typeof createChatClient>;

export type { ActiveChatTarget } from '../features/chat/chat-projection';

export interface OptimisticUserMessage {
  readonly clientMessageId: string;
  readonly text: string;
  readonly createdAt: string;
  readonly quoteText?: string | undefined;
}

type OpeningChat = { conversationId?: string };
type PageState = { cursor?: string | undefined; pending?: boolean; failed?: boolean };
type SidechatPaging = { active: PageState; archived: PageState };
const emptyPaging: SidechatPaging = { active: {}, archived: {} };
type HistoryAnchor = {
  conversationId: string;
  firstMessageId: string | undefined;
  cursor: HistoryPageCursor;
};
const historyPageSize = 40;
type HistoryState = {
  snapshot: ChatSnapshot | null;
  limit: number;
  // Each refresh creates a distinct write, even if the sync cursor is unchanged.
  cacheWrite?: { scopeKey: string; main: boolean } | undefined;
};
const emptyHistory: HistoryState = { snapshot: null, limit: historyPageSize };

export interface ChatCoordinatorValue {
  readonly client: ChatClientInstance | null;
  readonly target: ActiveChatTarget;
  readonly snapshot: ChatSnapshot | null;
  readonly loading: boolean;
  readonly loadingEarlier: boolean;
  readonly syncState: SyncState;
  readonly chatError: string | null;
  readonly profiles: readonly ChatProfile[];
  readonly models: readonly RuntimeModel[];
  readonly sidechats: SidechatWorkspace | null;
  readonly sidechatPaging: SidechatPaging;
  loadMoreSidechats(archived: boolean): Promise<void>;
  readonly goals: readonly GoalSummary[];
  readonly unreadNotifications: number;
  readonly draft: string;
  readonly optimisticSends: readonly OptimisticUserMessage[];
  readonly failedSends: readonly FailedSendItem[];
  setDraft(text: string): void;
  openMainChat(): void;
  openGoalChat(goalId: string, title?: string): void;
  openConversation(conversationId: string, title?: string): void;
  refreshWorkspaceLists(): Promise<void>;
  refreshCurrentChat(): Promise<void>;
  loadEarlierMessages(): Promise<void>;
  sendMessage(input: {
    text: string;
    quote?: MessageQuoteInput | undefined;
    quotePreviewText?: string | undefined;
    references?: MessageReference[] | undefined;
    attachmentIds?: string[] | undefined;
    retryClientMessageId?: string | undefined;
  }): Promise<boolean>;
  retryFailedSend(clientMessageId: string): Promise<void>;
  dismissFailedSend(clientMessageId: string): void;
  steerRun(text: string): Promise<boolean>;
  interruptRun(): Promise<void>;
  respondApproval(approvalId: string, decision: 'allow' | 'deny' | 'allow-always'): Promise<void>;
  respondUserInput(
    runId: string,
    requestId: string,
    answers: RuntimeUserInputAnswers,
  ): Promise<void>;
  submitCard(response: CardResponse): Promise<void>;
  selectRuntime(input: {
    profileId: string;
    model?: RuntimeModelSelection | null | undefined;
    permission?: RuntimePermission | null | undefined;
  }): Promise<boolean>;
  createSidechat(
    input: FirstTurn,
    isActive: () => boolean,
  ): Promise<{ conversationId: string; title: string } | undefined>;
  manageSidechats(command: SidechatCommand): Promise<void>;
  fetchRunDetail(runId: string, conversationId?: string): Promise<ConversationRun | null>;
  loadReferenceSources(): Promise<SessionReferenceSource[]>;
  listReferenceSessions(sourceId: string, query?: string): Promise<SessionReferenceItem[]>;
  prepareReference(sourceId: string, id: string): Promise<MessageReference | null>;
}

const ChatCoordinatorContext = createContext<ChatCoordinatorValue | null>(null);

export function makeClientMessageId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `mob-${Date.now().toString(36)}-${rand}`;
}

function scopeKeyFor(runtimeId: string, accountId: string, agentId: string): string {
  return `${runtimeId}::${accountId}::${agentId}`;
}

function readCachedJson<T>(scopeKey: string, key: string): T | null {
  try {
    const db = getMobileDatabase();
    const row = db.getFirstSync<{ snapshot_json: string }>(
      'SELECT snapshot_json FROM scoped_snapshots WHERE scope_key = ? AND conversation_id = ?',
      [scopeKey, key],
    );
    if (!row?.snapshot_json) return null;
    return JSON.parse(row.snapshot_json) as T;
  } catch {
    return null;
  }
}

function writeCachedJson(scopeKey: string, key: string, value: unknown): void {
  try {
    const db = getMobileDatabase();
    db.runSync(
      `INSERT INTO scoped_snapshots (scope_key, conversation_id, snapshot_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(scope_key, conversation_id) DO UPDATE SET
         snapshot_json = excluded.snapshot_json,
         updated_at = excluded.updated_at`,
      [scopeKey, key, JSON.stringify(value), new Date().toISOString()],
    );
  } catch {
    // Best-effort offline cache
  }
}

function readCachedSnapshot(scopeKey: string, conversationKey: string): ChatSnapshot | null {
  return readCachedJson<ChatSnapshot>(scopeKey, conversationKey);
}

function writeCachedSnapshot(scopeKey: string, conversationKey: string, snap: ChatSnapshot): void {
  writeCachedJson(scopeKey, conversationKey, snap);
}

function historyAnchor(snapshot: ChatSnapshot | null): HistoryAnchor | null {
  if (!snapshot) return null;
  const cursor = selectHistoryPageCursor(snapshot);
  return (
    cursor && {
      conversationId: snapshot.conversationId,
      firstMessageId: snapshot.messages[0]?.id,
      cursor,
    }
  );
}

function matchesHistoryAnchor(
  snapshot: ChatSnapshot | null,
  anchor: HistoryAnchor,
): snapshot is ChatSnapshot {
  if (
    snapshot?.conversationId !== anchor.conversationId ||
    snapshot.messages[0]?.id !== anchor.firstMessageId
  )
    return false;
  const next = selectHistoryPageCursor(snapshot);
  return (
    next !== null &&
    anchor.cursor.source === next.source &&
    anchor.cursor.beforeSeq === next.beforeSeq &&
    anchor.cursor.beforeMessageId === next.beforeMessageId &&
    anchor.cursor.nativeCursor === next.nativeCursor
  );
}

// Return the old prefix to keep when the windows overlap continuously by ID.
// Zero means the incoming snapshot already covers the loaded history. Only a
// missing overlap invalidates the paging limit when recovering a subscription.
function historyPrefixLength(previous: ChatSnapshot, incoming: ChatSnapshot): number | undefined {
  const first = incoming.messages[0];
  const oldest = previous.messages[0];
  if (!first || !oldest) return;
  let prefix = previous.messages.findIndex((message) => message.id === first.id);
  let offset = 0;
  if (prefix < 0) {
    // A send receipt can start earlier than even the user's expanded window.
    offset = incoming.messages.findIndex((message) => message.id === oldest.id);
    if (offset < 0) return;
    prefix = 0;
  }
  if (prefix > 0 && incoming.hasEarlier === false) return;
  for (let i = prefix; i < previous.messages.length; i++) {
    if (previous.messages[i]?.id !== incoming.messages[offset + i - prefix]?.id) return;
  }
  return prefix;
}

function readPersistedDraft(scopeKey: string, conversationKey: string): string {
  try {
    const db = getMobileDatabase();
    const row = db.getFirstSync<{ draft_text: string }>(
      'SELECT draft_text FROM scoped_drafts WHERE scope_key = ? AND conversation_id = ?',
      [scopeKey, conversationKey],
    );
    return row?.draft_text ?? '';
  } catch {
    return '';
  }
}

function writePersistedDraft(scopeKey: string, conversationKey: string, text: string): void {
  try {
    const db = getMobileDatabase();
    if (!text) {
      db.runSync('DELETE FROM scoped_drafts WHERE scope_key = ? AND conversation_id = ?', [
        scopeKey,
        conversationKey,
      ]);
      return;
    }
    db.runSync(
      `INSERT INTO scoped_drafts (scope_key, conversation_id, draft_text, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(scope_key, conversation_id) DO UPDATE SET
         draft_text = excluded.draft_text,
         updated_at = excluded.updated_at`,
      [scopeKey, conversationKey, text, new Date().toISOString()],
    );
  } catch {
    // Best-effort draft persistence
  }
}

export function ChatCoordinatorProvider({ children }: { children: ReactNode }) {
  const {
    session,
    activeProfile,
    isOfflineBrowsing,
    foregroundCount,
    appState,
    handleAuthInvalidated,
  } = useConnection();

  const [target, setTarget] = useState<ActiveChatTarget>({ kind: 'main' });
  const [history, setHistory] = useState(emptyHistory);
  const snapshot =
    history.snapshot && snapshotMatchesTarget(target, history.snapshot) ? history.snapshot : null;
  const [loading, setLoading] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [syncState, setSyncState] = useState<SyncState>('disconnected');
  const [chatError, setChatError] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<ChatProfile[]>([]);
  const [models, setModels] = useState<RuntimeModel[]>([]);
  const [sidechatPaging, setSidechatPaging] = useState<SidechatPaging>(emptyPaging);
  const [sidechats, setSidechats] = useState<SidechatWorkspace | null>(null);
  const [goals, setGoals] = useState<GoalSummary[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [draft, setDraftState] = useState('');
  const [optimisticSends, setOptimisticSends] = useState<OptimisticUserMessage[]>([]);
  const [failedSends, setFailedSends] = useState<readonly FailedSendItem[]>([]);

  const clientRef = useRef<ChatClientInstance | null>(null);
  const watchSubRef = useRef<ChatSubscription | null>(null);
  const openingRef = useRef<OpeningChat | null>(null);
  const earlierRequest = useRef<HistoryAnchor | null>(null);
  const snapshotVersion = useRef(0);
  // The SDK and the offline cache must see the same committed window, even when
  // the opening read and a page load finish in one React batch.
  const loadedLimitRef = useRef(history.limit);
  const lastCacheWrite = useRef<HistoryState['cacheWrite']>(undefined);
  useLayoutEffect(() => {
    loadedLimitRef.current = history.limit;
    const { snapshot, cacheWrite } = history;
    if (earlierRequest.current && !matchesHistoryAnchor(snapshot, earlierRequest.current)) {
      earlierRequest.current = null;
      setLoadingEarlier(false);
    }
    if (!snapshot || !cacheWrite || cacheWrite === lastCacheWrite.current) return;
    lastCacheWrite.current = cacheWrite;
    writeCachedSnapshot(cacheWrite.scopeKey, snapshot.conversationId, snapshot);
    if (snapshot.purpose === 'main' || cacheWrite.main) {
      writeCachedSnapshot(cacheWrite.scopeKey, 'main', snapshot);
    }
    if (snapshot.goalId) {
      writeCachedSnapshot(cacheWrite.scopeKey, `goal:${snapshot.goalId}`, snapshot);
    }
  }, [history]);
  const snapshotRef = useRef<ChatSnapshot | null>(null);
  snapshotRef.current = snapshot;
  const targetRef = useRef<ActiveChatTarget>(target);
  targetRef.current = target;
  const scopeGuardRef = useRef<AsyncScopeGuard>(new AsyncScopeGuard());
  scopeGuardRef.current.setEpoch(session?.epoch ?? null);

  const currentScopeKey = useMemo(() => {
    const prof = session?.profile ?? activeProfile;
    const aid = session?.agentId ?? activeProfile?.activeAgentId ?? 'default';
    if (!prof) return null;
    return scopeKeyFor(prof.runtimeId, prof.accountId, aid);
  }, [activeProfile, session]);
  const currentScopeKeyRef = useRef<string | null>(currentScopeKey);
  currentScopeKeyRef.current = currentScopeKey;

  const draftTargetKey = useMemo(() => {
    if (target.kind === 'main') return 'main';
    if (target.kind === 'goal') return `goal:${target.goalId}`;
    return target.conversationId;
  }, [target]);

  // Create one ChatClient per authenticated (runtime, account, agentId, epoch) scope
  const client = useMemo<ChatClientInstance | null>(() => {
    if (!session) return null;
    return createChatClient(session.transport, { includeEvents: true });
  }, [session]);

  useLayoutEffect(() => {
    clientRef.current = client;
    return () => {
      watchSubRef.current?.close();
      watchSubRef.current = null;
      clientRef.current = null;
      openingRef.current = null;
      earlierRequest.current = null;
      client?.close();
    };
  }, [client]);

  // Reset active target and workspace lists immediately when session/agent epoch changes (B5)
  useLayoutEffect(() => {
    watchSubRef.current?.close();
    watchSubRef.current = null;
    scopeGuardRef.current.setEpoch(session?.epoch ?? null);
    setTarget({ kind: 'main' });
    setHistory(emptyHistory);
    setProfiles([]);
    setModels([]);
    setSidechats(null);
    setSidechatPaging(emptyPaging);
    setGoals([]);
    setUnreadNotifications(0);
    setOptimisticSends([]);
    setChatError(null);
    setSyncState('disconnected');
  }, [session?.epoch]);

  // Sync draft & failed sends when scope or active conversation target changes
  useEffect(() => {
    if (!currentScopeKey) {
      setDraftState('');
      setFailedSends([]);
      return;
    }
    const storedDraft = readPersistedDraft(currentScopeKey, draftTargetKey);
    appState.setDraft(draftTargetKey, storedDraft);
    setDraftState(storedDraft);
    setFailedSends(appState.getFailedSends(draftTargetKey));
  }, [appState, currentScopeKey, draftTargetKey]);

  const setDraft = useCallback(
    (text: string) => {
      setDraftState(text);
      appState.setDraft(draftTargetKey, text);
      if (currentScopeKey) {
        writePersistedDraft(currentScopeKey, draftTargetKey, text);
      }
    },
    [appState, currentScopeKey, draftTargetKey],
  );

  const checkError = useCallback(
    (error: unknown) => {
      if (session && isAuthError(error)) {
        void handleAuthInvalidated(session, error.message);
      }
    },
    [handleAuthInvalidated, session],
  );

  // Model discovery follows the acknowledged profile, including switches on other clients.
  const activeProfileId = snapshot?.profileId;
  useEffect(() => {
    setModels([]);
    if (!client || !activeProfileId) return;
    let active = true;
    void client.models(activeProfileId).then(
      (list) => {
        if (active) setModels(list);
      },
      (error) => {
        if (active) checkError(error);
      },
    );
    return () => {
      active = false;
    };
  }, [activeProfileId, client, checkError]);

  const sidechatRequest = useRef(0);
  const refreshSidechats = useCallback(async () => {
    const c = clientRef.current;
    if (!c || !session) return;
    const { epoch } = session;
    const request = ++sidechatRequest.current;
    const scopeKey = currentScopeKeyRef.current;
    const [activeSidechatsRes, archivedSidechatsRes] = await Promise.allSettled([
      c.sidechats({ limit: 50 }),
      c.sidechats({ limit: 50, archived: true }),
    ]);
    if (request !== sidechatRequest.current || !scopeGuardRef.current.isEpochActive(epoch)) return;
    setSidechatPaging({
      active:
        activeSidechatsRes.status === 'fulfilled'
          ? { cursor: activeSidechatsRes.value.nextCursor }
          : { failed: true },
      archived:
        archivedSidechatsRes.status === 'fulfilled'
          ? { cursor: archivedSidechatsRes.value.nextCursor }
          : { failed: true },
    });
    if (archivedSidechatsRes.status === 'rejected') checkError(archivedSidechatsRes.reason);
    if (activeSidechatsRes.status === 'fulfilled') {
      const activeWs = activeSidechatsRes.value;
      const mergedMap = new Map<string, SidechatSummary>();
      for (const item of activeWs.sessions) mergedMap.set(item.conversationId, item);
      if (archivedSidechatsRes.status === 'fulfilled') {
        for (const item of archivedSidechatsRes.value.sessions) {
          if (!mergedMap.has(item.conversationId)) {
            mergedMap.set(item.conversationId, item);
          }
        }
      }
      const mergedSidechats: SidechatWorkspace = {
        ...activeWs,
        sessions: [...mergedMap.values()],
      };
      setSidechats(mergedSidechats);
      if (scopeKey) {
        writeCachedJson(scopeKey, '__workspace_sidechats', mergedSidechats);
      }
    } else {
      checkError(activeSidechatsRes.reason);
    }
  }, [checkError, session]);

  const loadMoreSidechats = useCallback(
    async (archived: boolean) => {
      const c = clientRef.current;
      const group = archived ? 'archived' : 'active';
      const page = sidechatPaging[group];
      if (!c || !session || page.pending) return;
      if (!page.cursor) {
        await refreshSidechats();
        return;
      }
      const revision = sidechatRequest.current;
      const current = () =>
        revision === sidechatRequest.current && scopeGuardRef.current.isEpochActive(session.epoch);
      setSidechatPaging((prev) => ({ ...prev, [group]: { ...page, pending: true } }));
      try {
        const result = await c.sidechats({ limit: 50, before: page.cursor, archived });
        if (!current()) return;
        setSidechats((prev) => {
          if (!prev) return prev;
          const seen = new Set(prev.sessions.map((s) => s.conversationId));
          return {
            ...prev,
            pendingOrigins: prev.pendingOrigins + result.pendingOrigins,
            sessions: prev.sessions.concat(
              result.sessions.filter((s) => !seen.has(s.conversationId)),
            ),
          };
        });
        setSidechatPaging((prev) => ({ ...prev, [group]: { cursor: result.nextCursor } }));
      } catch (error) {
        if (!current()) return;
        checkError(error);
        setSidechatPaging((prev) => ({ ...prev, [group]: { cursor: page.cursor, failed: true } }));
      }
    },
    [session, refreshSidechats, sidechatPaging, checkError],
  );

  const workspaceRequest = useRef(0);
  const refreshWorkspaceLists = useCallback(async () => {
    const request = ++workspaceRequest.current;
    const c = clientRef.current;
    const activeSession = session;
    if (!c || !activeSession) return;
    const epoch = activeSession.epoch;
    const scopeKey = currentScopeKeyRef.current;

    const [profilesRes, goalsRes, notifRes] = await Promise.allSettled([
      c.profiles(undefined, 'selection'),
      c.goals(undefined, 50),
      activeSession.transport.request('/v1/notifications') as Promise<{
        items?: readonly { seen?: boolean }[];
      }>,
      refreshSidechats(),
    ]);

    if (request !== workspaceRequest.current || !scopeGuardRef.current.isEpochActive(epoch)) return;

    if (profilesRes.status === 'fulfilled') {
      setProfiles(profilesRes.value);
    } else {
      checkError(profilesRes.reason);
    }

    if (goalsRes.status === 'fulfilled') {
      const goalItems = [...goalsRes.value.items];
      setGoals(goalItems);
      if (scopeKey) {
        writeCachedJson(scopeKey, '__workspace_goals', goalItems);
      }
    } else {
      checkError(goalsRes.reason);
    }

    if (notifRes.status === 'fulfilled') {
      syncDelivered(activeSession);
      const items = notifRes.value?.items ?? [];
      setUnreadNotifications(items.filter((item) => !item.seen).length);
    }
  }, [checkError, session, refreshSidechats]);

  const commitSnapshot = useCallback(
    (incoming: ChatSnapshot, expectedEpoch: number, expectedTargetSeq: number) => {
      if (!scopeGuardRef.current.isTargetRequestCurrent(expectedEpoch, expectedTargetSeq))
        return false;
      snapshotVersion.current++;
      const opening = !watchSubRef.current;
      const scopeKey = currentScopeKeyRef.current;
      const cacheWrite = scopeKey
        ? { scopeKey, main: targetRef.current.kind === 'main' }
        : undefined;
      const pagingOnOpen = opening && earlierRequest.current !== null;
      setHistory((loaded) => {
        const prev = loaded.snapshot;
        const nextSnap: ChatSnapshot = { ...incoming };
        let prefix: number | undefined;
        if (
          prev?.conversationId === incoming.conversationId &&
          (pagingOnOpen || loaded.limit > historyPageSize) &&
          (opening || prev.messages.length > incoming.messages.length)
        ) {
          prefix = historyPrefixLength(prev, incoming);
        }
        if (prev && prefix) {
          nextSnap.messages = mergeEarlierMessages(
            prev.messages.slice(0, prefix),
            incoming.messages,
          );
          nextSnap.runs = mergeRunSummaries(prev.runs, incoming.runs);
          if (prev.messageWindow) nextSnap.messageWindow = prev.messageWindow;
          if (prev.nativeWindow) nextSnap.nativeWindow = prev.nativeWindow;
          nextSnap.hasEarlier = prev.hasEarlier ?? false;
        }
        const limit = opening && prefix === undefined ? historyPageSize : loaded.limit;
        return { snapshot: nextSnap, limit, cacheWrite };
      });

      // Clear any optimistic messages that are now reflected in server snapshot
      const committedIds = new Set(
        incoming.messages.map((m) => m.clientMessageId).filter((v): v is string => Boolean(v)),
      );
      if (committedIds.size > 0) {
        setOptimisticSends((prev) =>
          prev.filter((item) => !committedIds.has(item.clientMessageId)),
        );
      }
      setChatError(null);
      return true;
    },
    [],
  );

  const reportChatError = useCallback(
    (error: unknown) => {
      checkError(error);
      setLoading(false);
      setSyncState('disconnected');
      setChatError(error instanceof Error ? error.message : 'Unable to load conversation');
    },
    [checkError],
  );

  const applyLiveSnapshot = useCallback(
    (initialSnap: ChatSnapshot, epoch: number, reqSeq: number) => {
      const c = clientRef.current;
      const activeSession = session;
      if (!c || !activeSession) return;
      if (!commitSnapshot(initialSnap, epoch, reqSeq) || watchSubRef.current) return;
      const current = () => scopeGuardRef.current.isTargetRequestCurrent(epoch, reqSeq);

      // A successful command from cache can supersede a failed or still pending opening read.
      openingRef.current = null;
      setLoading(false);
      setSyncState('connecting');
      try {
        // Open real-time WSS invalidation subscription via @hi-harness/client-sdk watchChat
        let lastUpdate = lastSidechatUpdate(initialSnap.events);
        const subscription = c.watch(initialSnap.conversationId, {
          ...(initialSnap.cursor ? { cursor: initialSnap.cursor } : {}),
          paged: true,
          limit: () => loadedLimitRef.current,
          onSnapshot: (updated) => {
            if (!commitSnapshot(updated, epoch, reqSeq) || targetRef.current.kind !== 'main')
              return;
            const key = lastSidechatUpdate(updated.events);
            if (key && key !== lastUpdate) {
              lastUpdate = key;
              void refreshSidechats();
            }
          },
          onState: (state) => {
            if (current()) setSyncState(state);
          },
          onError: (err) => {
            if (!current()) return;
            if (
              err.message.includes('unauthorized') ||
              err.message.includes('device_revoked') ||
              isAuthError(err)
            ) {
              void handleAuthInvalidated(activeSession, err.message);
            }
          },
        });
        if (!current()) {
          subscription.close();
          return;
        }
        watchSubRef.current = subscription;
      } catch (error) {
        // A connection failure must not turn an accepted send into a retryable message.
        if (current()) reportChatError(error);
      }
    },
    [commitSnapshot, handleAuthInvalidated, refreshSidechats, reportChatError, session],
  );

  const refreshCurrentChat = useCallback(async () => {
    if (client !== clientRef.current || target !== targetRef.current) return;
    if (watchSubRef.current) {
      watchSubRef.current.refresh();
      return;
    }
    // Retrying an open retires old page reads while leaving pending commands valid.
    earlierRequest.current = null;
    setLoadingEarlier(false);
    if (!client || !session || isOfflineBrowsing) {
      setLoading(false);
      setSyncState('disconnected');
      return;
    }

    const epoch = session.epoch;
    const reqSeq = scopeGuardRef.current.currentTargetRequest();
    const opening: OpeningChat = {};
    openingRef.current = opening;
    const pending = () =>
      openingRef.current === opening && scopeGuardRef.current.isTargetRequestCurrent(epoch, reqSeq);
    setSyncState('connecting');
    setLoading(true);
    try {
      // Metadata reads create missing chats. Opening by profile would change the saved Runtime.
      const info =
        target.kind === 'main'
          ? await client.mainConversation()
          : target.kind === 'goal'
            ? await client.goalConversationInfo(target.goalId)
            : target;
      if (!pending()) return;
      // A removed Runtime can prevent the first snapshot. Keep the ID for an explicit switch.
      if (target.kind !== 'conversation') opening.conversationId = info.conversationId;
      const initialSnap = await client.get(info.conversationId, historyPageSize, { paged: true });
      if (pending()) applyLiveSnapshot(initialSnap, epoch, reqSeq);
    } catch (error) {
      if (pending()) reportChatError(error);
    }
  }, [applyLiveSnapshot, client, isOfflineBrowsing, reportChatError, session, target]);

  // Hydrate cached workspace lists immediately for instant startup & offline browsing
  useEffect(() => {
    if (!currentScopeKey) {
      setGoals([]);
      setSidechats(null);
      return;
    }
    const cachedGoals = readCachedJson<GoalSummary[]>(currentScopeKey, '__workspace_goals');
    setGoals(cachedGoals ?? []);
    const cachedSidechats = readCachedJson<SidechatWorkspace>(
      currentScopeKey,
      '__workspace_sidechats',
    );
    setSidechats(cachedSidechats ?? null);
  }, [currentScopeKey]);

  // Load workspace lists & active chat whenever session or target changes
  useEffect(() => {
    if (!session) return;
    void refreshWorkspaceLists();
  }, [refreshWorkspaceLists, session]);

  // Start a new visit when the target or account changes.
  useLayoutEffect(() => {
    watchSubRef.current?.close();
    watchSubRef.current = null;
    openingRef.current = null;
    scopeGuardRef.current.beginTargetRequest();
    setOptimisticSends([]);
    setChatError(null);
    const cached = currentScopeKey ? readCachedSnapshot(currentScopeKey, draftTargetKey) : null;
    setHistory(cached ? { snapshot: cached, limit: historyPageSize } : emptyHistory);
    void refreshCurrentChat();
  }, [currentScopeKey, draftTargetKey, refreshCurrentChat]);

  const lastForeground = useRef(foregroundCount);
  useEffect(() => {
    if (lastForeground.current === foregroundCount) return;
    lastForeground.current = foregroundCount;
    if (!session) return;
    void refreshCurrentChat();
    void refreshWorkspaceLists();
  }, [foregroundCount, refreshCurrentChat, refreshWorkspaceLists, session]);

  const openMainChat = useCallback(() => setTarget({ kind: 'main' }), []);
  const openGoalChat = useCallback(
    (goalId: string, title?: string) =>
      setTarget({ kind: 'goal', goalId, ...(title ? { title } : {}) }),
    [],
  );
  const openConversation = useCallback(
    (conversationId: string, title?: string) =>
      setTarget({ kind: 'conversation', conversationId, ...(title ? { title } : {}) }),
    [],
  );

  // A retained handler must never page or send using another target's snapshot.
  const currentTargetSnapshot = useCallback(() => {
    if (!session || !appState.isEpochCurrent(session.epoch) || targetRef.current !== target)
      return null;
    return snapshotRef.current;
  }, [appState, session, target]);

  const loadEarlierMessages = useCallback(async () => {
    const c = clientRef.current;
    const anchor = historyAnchor(currentTargetSnapshot());
    if (!c || !anchor || !session) return;
    const epoch = session.epoch;
    const seq = scopeGuardRef.current.currentTargetRequest();
    // Both history controls can fire before React commits their disabled state.
    if (earlierRequest.current) return;
    earlierRequest.current = anchor;
    const pending = () =>
      earlierRequest.current === anchor && scopeGuardRef.current.isTargetRequestCurrent(epoch, seq);
    const pagingOnOpen = !watchSubRef.current;
    setLoadingEarlier(true);
    try {
      const page = await c.get(anchor.conversationId, historyPageSize, anchor.cursor);
      if (page.conversationId !== anchor.conversationId || !pending()) return;
      // A fresh window may already be queued in this same batch. Only count a page we prepend.
      setHistory((loaded) => {
        const prev = loaded.snapshot;
        if (!matchesHistoryAnchor(prev, anchor)) return loaded;
        return {
          limit: loaded.limit + historyPageSize,
          // Carry a pending refresh through this batch. Only a late opening page
          // needs another write if the refresh has already committed.
          cacheWrite:
            pagingOnOpen && loaded.cacheWrite ? { ...loaded.cacheWrite } : loaded.cacheWrite,
          snapshot: {
            ...prev,
            messages: mergeEarlierMessages(page.messages, prev.messages),
            runs: mergeRunSummaries(page.runs, prev.runs),
            ...(page.messageWindow ? { messageWindow: page.messageWindow } : {}),
            ...(page.nativeWindow ? { nativeWindow: page.nativeWindow } : {}),
            hasEarlier: page.hasEarlier ?? false,
          },
        };
      });
    } catch (error) {
      if (pending()) {
        checkError(error);
      }
    } finally {
      if (pending()) {
        earlierRequest.current = null;
        setLoadingEarlier(false);
      }
    }
  }, [checkError, currentTargetSnapshot, session]);

  const beginSnapshotCommand = useCallback(
    (epoch: number) => {
      const seq = scopeGuardRef.current.currentTargetRequest();
      const version = snapshotVersion.current;
      const current = () => scopeGuardRef.current.isTargetRequestCurrent(epoch, seq);
      return {
        current,
        commit(receipt: ChatSnapshot) {
          if (!current()) return false;
          // A read that finished during the command may already contain its final reply.
          // Reconcile from the server without replacing that read or replaying the command.
          if (snapshotVersion.current !== version) void refreshCurrentChat();
          else applyLiveSnapshot(receipt, epoch, seq);
          return true;
        },
      };
    },
    [applyLiveSnapshot, refreshCurrentChat],
  );

  const sendMessage = useCallback<ChatCoordinatorValue['sendMessage']>(
    async ({ text, quote, quotePreviewText, references, attachmentIds, retryClientMessageId }) => {
      const c = clientRef.current;
      const current = currentTargetSnapshot();
      const activeSession = session;
      const trimmed = text.trim();
      if (!c || !current || !activeSession || (!trimmed && !attachmentIds?.length)) return false;

      const epoch = activeSession.epoch;
      const command = beginSnapshotCommand(epoch);
      const clientMessageId = retryClientMessageId ?? makeClientMessageId();
      setOptimisticSends((prev) => [
        ...prev.filter((item) => item.clientMessageId !== clientMessageId),
        {
          clientMessageId,
          text: trimmed,
          createdAt: new Date().toISOString(),
          ...(quotePreviewText ? { quoteText: quotePreviewText } : {}),
        },
      ]);

      try {
        const updated = await c.send(
          current.conversationId,
          trimmed,
          clientMessageId,
          undefined,
          references?.length ? references : undefined,
          quote,
          undefined,
          attachmentIds?.length ? attachmentIds : undefined,
        );
        if (!scopeGuardRef.current.isEpochActive(epoch)) return false;
        if (!command.commit(updated)) return true;
        setOptimisticSends((prev) =>
          prev.filter((item) => item.clientMessageId !== clientMessageId),
        );
        return true;
      } catch (error) {
        if (!scopeGuardRef.current.isEpochActive(epoch)) return false;
        checkError(error);
        setOptimisticSends((prev) =>
          prev.filter((item) => item.clientMessageId !== clientMessageId),
        );
        const errorMessage = error instanceof Error ? error.message : 'Failed to send';
        appState.recordFailedSend(epoch, {
          clientMessageId,
          conversationId: draftTargetKey,
          text: trimmed,
          ...(quote ? { quote } : {}),
          ...(quotePreviewText ? { quoteText: quotePreviewText } : {}),
          ...(references?.length ? { references: [...references] } : {}),
          ...(attachmentIds?.length ? { attachmentIds: [...attachmentIds] } : {}),
          failedAt: new Date().toISOString(),
          errorMessage,
        });
        if (command.current()) {
          setFailedSends(appState.getFailedSends(draftTargetKey));
        }
        return false;
      }
    },
    [appState, beginSnapshotCommand, checkError, draftTargetKey, currentTargetSnapshot, session],
  );

  const retryFailedSend = useCallback(
    async (clientMessageId: string) => {
      if (!clientRef.current || !session || !currentTargetSnapshot()) return;
      const item = appState.consumeRetryItem(draftTargetKey, clientMessageId);
      setFailedSends(appState.getFailedSends(draftTargetKey));
      if (!item) return;
      await sendMessage({
        text: item.text,
        retryClientMessageId: item.clientMessageId,
        ...(item.quote ? { quote: item.quote } : {}),
        ...(item.quoteText ? { quotePreviewText: item.quoteText } : {}),
        ...(item.references?.length ? { references: [...item.references] } : {}),
        ...(item.attachmentIds?.length ? { attachmentIds: [...item.attachmentIds] } : {}),
      });
    },
    [appState, draftTargetKey, sendMessage, currentTargetSnapshot, session],
  );

  const dismissFailedSend = useCallback(
    (clientMessageId: string) => {
      appState.consumeRetryItem(draftTargetKey, clientMessageId);
      setFailedSends(appState.getFailedSends(draftTargetKey));
    },
    [appState, draftTargetKey],
  );

  const steerRun = useCallback(
    async (text: string) => {
      const c = clientRef.current;
      const current = currentTargetSnapshot();
      const activeSession = session;
      const trimmed = text.trim();
      if (!c || !current?.runId || !activeSession || !trimmed) return false;
      const command = beginSnapshotCommand(activeSession.epoch);
      try {
        const updated = await c.steer(
          current.conversationId,
          current.runId,
          trimmed,
          makeClientMessageId(),
        );
        return command.commit(updated);
      } catch (error) {
        if (scopeGuardRef.current.isEpochActive(activeSession.epoch)) checkError(error);
        return false;
      }
    },
    [beginSnapshotCommand, checkError, currentTargetSnapshot, session],
  );

  // Approvals and interrupts acknowledge the command without returning an updated snapshot.
  const runAndRefresh = useCallback(
    async (command: (client: ChatClientInstance, conversationId: string) => Promise<void>) => {
      const current = currentTargetSnapshot();
      if (!client || client !== clientRef.current || !current || !session) return;
      const seq = scopeGuardRef.current.currentTargetRequest();
      await command(client, current.conversationId);
      if (scopeGuardRef.current.isTargetRequestCurrent(session.epoch, seq)) {
        void refreshCurrentChat();
      }
    },
    [client, refreshCurrentChat, currentTargetSnapshot, session],
  );

  const interruptRun = useCallback(async () => {
    try {
      await runAndRefresh((c, id) => c.interrupt(id));
    } catch (error) {
      checkError(error);
    }
  }, [checkError, runAndRefresh]);

  const respondApproval = useCallback(
    async (approvalId: string, decision: 'allow' | 'deny' | 'allow-always') => {
      try {
        await runAndRefresh((c, id) => c.respondApproval(id, approvalId, decision));
      } catch (error) {
        checkError(error);
        throw error;
      }
    },
    [checkError, runAndRefresh],
  );

  const respondUserInput = useCallback(
    async (runId: string, requestId: string, answers: RuntimeUserInputAnswers) => {
      const c = clientRef.current;
      const current = snapshotRef.current;
      const activeSession = session;
      if (!c || !current || !activeSession) return;
      const command = beginSnapshotCommand(activeSession.epoch);
      try {
        const updated = await c.respondUserInput(current.conversationId, runId, requestId, answers);
        command.commit(updated);
      } catch (error) {
        if (scopeGuardRef.current.isEpochActive(activeSession.epoch)) checkError(error);
        throw error;
      }
    },
    [beginSnapshotCommand, checkError, session],
  );

  const submitCard = useCallback(
    async (response: CardResponse) => {
      const c = clientRef.current;
      const current = snapshotRef.current;
      const activeSession = session;
      if (!c || !current || !activeSession) return;
      const command = beginSnapshotCommand(activeSession.epoch);
      try {
        const updated = await c.submitCard(current.conversationId, response);
        command.commit(updated);
      } catch (error) {
        if (scopeGuardRef.current.isEpochActive(activeSession.epoch)) checkError(error);
      }
    },
    [beginSnapshotCommand, checkError, session],
  );

  const selectRuntime = useCallback<ChatCoordinatorValue['selectRuntime']>(
    async (input) => {
      const c = clientRef.current;
      const conversationId =
        openingRef.current?.conversationId ?? snapshotRef.current?.conversationId;
      const activeSession = session;
      if (
        !c ||
        !conversationId ||
        !activeSession ||
        !appState.isEpochCurrent(activeSession.epoch) ||
        targetRef.current !== target
      )
        return false;
      const command = beginSnapshotCommand(activeSession.epoch);
      try {
        const updated = await c.selectRuntime(conversationId, {
          profileId: input.profileId,
          ...(input.model !== undefined ? { model: input.model } : {}),
          ...(input.permission !== undefined ? { permission: input.permission } : {}),
        });
        return command.commit(updated) && updated.profileId === input.profileId;
      } catch (error) {
        if (scopeGuardRef.current.isEpochActive(activeSession.epoch)) checkError(error);
        throw error;
      }
    },
    [appState, beginSnapshotCommand, checkError, session, target],
  );

  const createSidechat = useCallback<ChatCoordinatorValue['createSidechat']>(
    async (input, isActive) => {
      if (!client || !session) throw new Error('Not connected to Runtime');
      const current = () => isActive() && appState.isEpochCurrent(session.epoch);
      try {
        const result = await sendFirstTurn(client, input, current);
        if (result) void refreshSidechats();
        return result;
      } catch (error) {
        if (current()) checkError(error);
        throw error;
      }
    },
    [appState, client, checkError, refreshSidechats, session],
  );

  const manageSidechats = useCallback(
    async (command: SidechatCommand) => {
      const c = clientRef.current;
      if (!c) throw new Error('Not connected to Runtime');
      try {
        await c.manageSidechats(command);
        await refreshWorkspaceLists();
      } catch (error) {
        checkError(error);
        throw error;
      }
    },
    [checkError, refreshWorkspaceLists],
  );

  const fetchRunDetail = useCallback(
    async (runId: string, conversationId?: string): Promise<ConversationRun | null> => {
      const c = clientRef.current;
      const current = snapshotRef.current;
      if (!c || !current) return null;
      try {
        return await c.run(conversationId ?? current.conversationId, runId);
      } catch (error) {
        checkError(error);
        return null;
      }
    },
    [checkError],
  );

  const loadReferenceSources = useCallback(async () => {
    const c = clientRef.current;
    if (!c) return [];
    try {
      return await c.referenceSources();
    } catch (error) {
      checkError(error);
      throw error;
    }
  }, [checkError]);

  const listReferenceSessions = useCallback(
    async (sourceId: string, query?: string) => {
      const c = clientRef.current;
      if (!c) return [];
      try {
        const page = await c.referenceSessions({
          sourceId,
          ...(query?.trim() ? { query: query.trim() } : {}),
        });
        return [...page.items];
      } catch (error) {
        checkError(error);
        throw error;
      }
    },
    [checkError],
  );

  const prepareReference = useCallback(
    async (sourceId: string, id: string): Promise<MessageReference | null> => {
      const c = clientRef.current;
      if (!c) throw new Error('Not connected to Runtime');
      try {
        const prepared = await c.prepareReference({ sourceId, id });
        return {
          id: prepared.id,
          sourceId: prepared.sourceId,
          sourceLabel: prepared.sourceLabel,
          title: sanitizeReferenceTitle(prepared.title, prepared.id),
          ...(prepared.sourceUrl ? { sourceUrl: prepared.sourceUrl } : {}),
          ...(prepared.iconUrl ? { iconUrl: prepared.iconUrl } : {}),
        };
      } catch (error) {
        checkError(error);
        throw error;
      }
    },
    [checkError],
  );

  const value = useMemo<ChatCoordinatorValue>(
    () => ({
      client,
      target,
      snapshot,
      loading,
      loadingEarlier,
      syncState,
      chatError,
      profiles,
      models,
      sidechats,
      sidechatPaging,
      loadMoreSidechats,
      goals,
      unreadNotifications,
      draft,
      optimisticSends,
      failedSends,
      setDraft,
      openMainChat,
      openGoalChat,
      openConversation,
      refreshWorkspaceLists,
      refreshCurrentChat,
      loadEarlierMessages,
      sendMessage,
      retryFailedSend,
      dismissFailedSend,
      steerRun,
      interruptRun,
      respondApproval,
      respondUserInput,
      submitCard,
      selectRuntime,
      createSidechat,
      manageSidechats,
      fetchRunDetail,
      loadReferenceSources,
      listReferenceSessions,
      prepareReference,
    }),
    [
      client,
      target,
      snapshot,
      loading,
      loadingEarlier,
      syncState,
      chatError,
      profiles,
      models,
      sidechats,
      sidechatPaging,
      loadMoreSidechats,
      goals,
      unreadNotifications,
      draft,
      optimisticSends,
      failedSends,
      setDraft,
      openMainChat,
      openGoalChat,
      openConversation,
      refreshWorkspaceLists,
      refreshCurrentChat,
      loadEarlierMessages,
      sendMessage,
      retryFailedSend,
      dismissFailedSend,
      steerRun,
      interruptRun,
      respondApproval,
      respondUserInput,
      submitCard,
      selectRuntime,
      createSidechat,
      manageSidechats,
      fetchRunDetail,
      loadReferenceSources,
      listReferenceSessions,
      prepareReference,
    ],
  );

  return (
    <ChatCoordinatorContext.Provider value={value}>{children}</ChatCoordinatorContext.Provider>
  );
}

export function useChatCoordinator(): ChatCoordinatorValue {
  const ctx = useContext(ChatCoordinatorContext);
  if (!ctx) throw new Error('useChatCoordinator must be used within ChatCoordinatorProvider');
  return ctx;
}
