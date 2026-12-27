import {
  ApplicationError,
  stripSidechatSystemText,
  type ConversationView,
  type RuntimeKind,
  type MessageView,
  type RequestContext,
  type ReviewSidechatDispatchInput,
  type SidechatDispatchReview,
  type SidechatDispatchText,
} from '@hi-harness/contracts';
import { extractAttachmentViews } from '@hi-harness/contracts/chat-attachment';
import type { StorageTransaction } from '@hi-harness/storage';
import { withRuntimeSelection } from './runtime-selection.js';
import { getRunDetail } from './run-details.js';
import { readDispatchedTurn, sidechatHandoffView } from './sidechat-handoffs.js';

function excerpt(
  message: MessageView | undefined,
  role: 'user' | 'assistant',
): SidechatDispatchText | undefined {
  if (
    !message ||
    message.role !== role ||
    message.origin ||
    message.sourceRef ||
    message.userInputRequest ||
    message.userInputReply ||
    message.cardResponse ||
    message.transcriptOnly
  )
    return;
  const visible = stripSidechatSystemText(message.displayText ?? message.text);
  const body = (
    visible.includes('/.hh-attachments/') ? extractAttachmentViews(visible).text : visible
  ).trim();
  if (!body) return;
  const text = body.slice(0, 8000).replace(/[\uD800-\uDBFF]$/, '');
  return { messageId: message.messageId, text, truncated: body.length > text.length };
}

function unavailable(): never {
  throw new ApplicationError('not_found', 'Dispatch result unavailable');
}

/** Review the recorded dispatch only. The latest turn can be a completely unrelated follow-up. */
export async function reviewSidechatDispatch(
  tx: StorageTransaction,
  context: RequestContext,
  input: ReviewSidechatDispatchInput,
  sources: readonly { profileId: string; kind: RuntimeKind }[],
): Promise<SidechatDispatchReview> {
  const { conversationId, turnId } = input;
  const row = await tx.get<ConversationView>('conversation-views', conversationId);
  if (
    !row ||
    row.value.purpose !== 'history' ||
    row.value.sidechatOrigin !== 'hh' ||
    row.value.sidechatArchived
  )
    unavailable();
  const view = await withRuntimeSelection(tx, row.value);
  if (
    !sources.some((s) => s.profileId === (view.runtimeProfileId ?? view.historySession?.profileId))
  )
    unavailable();
  const saved = await readDispatchedTurn(tx, conversationId);
  if (
    !saved ||
    saved.record.turnId !== turnId ||
    saved.work.origin.principalId !== context.principalId ||
    saved.work.origin.delegationRef !== context.delegationRef
  )
    unavailable();
  const { record, work, reply } = saved;
  const handoff = sidechatHandoffView(record);
  if (handoff.status === 'pending') unavailable();
  const { state: status, runId, messageId } = work.view;
  if (
    status !== 'succeeded' &&
    status !== 'failed' &&
    status !== 'cancelled' &&
    status !== 'unknown_outcome'
  )
    unavailable();
  const [trigger] = await tx.conversationRows<MessageView>({
    kind: 'messages',
    conversationId,
    messageId,
    limit: 1,
  });
  const instruction = excerpt(trigger?.value, 'user');
  const result = excerpt(reply, 'assistant');
  const review: SidechatDispatchReview = {
    conversationId,
    handoff,
    status,
    ...(instruction && { instruction }),
    ...(result && { result }),
  };
  if (!runId) return review;
  // Live session settings can change after dispatch. Use the session saved with this run.
  const detail = (await getRunDetail(tx, runId))?.value;
  if (!detail) return review;
  const { run, session } = detail;
  if (
    run.conversationId !== conversationId ||
    run.runId !== runId ||
    run.sessionId !== session.sessionId ||
    !sources.some(
      (source) => source.profileId === session.profileId && source.kind === session.kind,
    )
  )
    unavailable();
  review.execution = {
    startedAt: run.startedAt,
    ...(run.endedAt && { endedAt: run.endedAt }),
    ...(run.tokenUsage && { totalTokens: run.tokenUsage.totalTokens }),
    kind: session.kind,
    ...(session.model && { modelId: session.model.id }),
  };
  return review;
}
