import {
  ApplicationError,
  type MessageView,
  type SidechatHandoff,
  type RequestContext,
  type TurnView,
} from '@hi-harness/contracts';
import type { SidechatDispatch } from './api.js';
import type { StorageService, StorageTransaction } from '@hi-harness/storage';
import type { ConversationRows } from './conversation-rows.js';

/** One record per sidechat dispatched from Main Chat, keyed by the sidechat's conversation ID. */
export const sidechatHandoffCollection = 'conversation-sidechat-handoffs';

// Only outstanding deliveries need to be read on restart.
const pendingCollection = 'conversation-sidechat-pending';
type Pending = SidechatDispatch & Pick<RequestContext, 'principalId' | 'delegationRef'>;

export async function recordSidechatDispatch(
  state: ConversationRows,
  context: RequestContext,
  { conversationId, turnId }: TurnView,
  dispatch: true | SidechatDispatch,
) {
  await state.insert(sidechatHandoffCollection, conversationId, { turnId });
  if (dispatch === true) return;
  await state.tx.put<Pending>(pendingCollection, {
    id: conversationId,
    expectedRevision: null,
    value: {
      title: dispatch.title,
      harness: dispatch.harness,
      principalId: context.principalId,
      ...(context.delegationRef !== undefined && { delegationRef: context.delegationRef }),
    },
  });
}

export async function* pendingSidechatDispatches(storage: StorageService, context: RequestContext) {
  let cursor: string | undefined;
  do {
    const page = await storage.transaction(context, (tx) =>
      tx.list<Pending>(pendingCollection, { limit: 100, ...(cursor && { cursor }) }),
    );
    for (const { id, value } of page.items) {
      if (
        value.principalId === context.principalId &&
        value.delegationRef === context.delegationRef
      )
        yield { conversationId: id, title: value.title, harness: value.harness };
    }
    cursor = page.nextCursor;
  } while (cursor);
}

export interface SidechatHandoffRecord {
  turnId: string;
  /** Set together, in the transaction that saves the result message in Main Chat. */
  received?: { mainConversationId: string; messageId: string; at: string };
  /** The first Main Chat output that reported this exact result. */
  reported?: { messageId: string; at: string };
}

const prefix = 'sidechat-result:';
/** Names one finished turn. Used as the result message's client ID and as its evidence reference. */
export const sidechatResultRef = (turnId: string) => prefix + turnId;

export function sidechatHandoffView(record: SidechatHandoffRecord): SidechatHandoff {
  if (!record.received) return { status: 'pending' };
  const { turnId } = record;
  const { at: receivedAt } = record.received;
  return record.reported
    ? { status: 'reported', turnId, receivedAt, reportedAt: record.reported.at }
    : { status: 'received', turnId, receivedAt };
}

// Follow the dispatch, not the latest turn. A user may have already asked
// another question by the time the watcher polls or retries.
export async function dispatchedSidechatResult(state: ConversationRows, conversationId: string) {
  const record = await state.get(sidechatHandoffCollection, conversationId);
  if (!record) return null;
  const work = await state.get('conversation-work', record.turnId);
  if (!work || work.view.conversationId !== conversationId || work.phase !== 'settled') return null;
  const { turnId, state: status, runId } = work.view;
  const [reply] = runId
    ? await state.messages({ conversationId, originRunId: runId, latest: true, limit: 1 })
    : [];
  return { turnId, status, replyText: reply?.role === 'assistant' ? reply.text : '' };
}

export async function receiveSidechatResult(
  state: ConversationRows,
  source: { conversationId: string; turnId: string },
  message: MessageView,
) {
  const work = await state.get('conversation-work', source.turnId);
  if (work?.view.conversationId !== source.conversationId || work.phase !== 'settled')
    throw new ApplicationError('invalid_request', 'Sidechat result does not match a finished turn');
  const record = await state.get(sidechatHandoffCollection, source.conversationId);
  if (!record || record.turnId !== source.turnId || record.received)
    throw new ApplicationError('invalid_request', 'Result does not match the dispatched turn');
  await state.tx.delete(pendingCollection, source.conversationId);
  record.received = {
    mainConversationId: message.conversationId,
    messageId: message.messageId,
    at: message.createdAt,
  };
}

// The run handling a result can also write progress or an unrelated reply.
// Only mark the exact results cited by an output committed to Main Chat.
export async function reportSidechatResults(
  state: ConversationRows,
  message: MessageView,
  evidenceRefs: readonly string[] = [],
) {
  for (const ref of new Set(evidenceRefs)) {
    if (!ref.startsWith(prefix)) continue;
    const turnId = ref.slice(prefix.length);
    const source = await state.get('conversation-work', turnId);
    const record =
      source && (await state.get(sidechatHandoffCollection, source.view.conversationId));
    if (
      !record?.received ||
      record.reported ||
      record.turnId !== turnId ||
      record.received.mainConversationId !== message.conversationId
    )
      continue;
    record.reported = { messageId: message.messageId, at: message.createdAt };
  }
}

export async function readSidechatHandoffs(tx: StorageTransaction, conversationIds: string[]) {
  const rows = await tx.getMany<SidechatHandoffRecord>(sidechatHandoffCollection, conversationIds);
  return new Map(rows.map((row) => [row.id, sidechatHandoffView(row.value)]));
}
