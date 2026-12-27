import {
  stripSidechatSystemText,
  type ConversationView,
  type MessageView,
  type RuntimeKind,
  type SidechatMessageHit,
  type SidechatMessagePage,
  type SidechatMessageSearch,
} from '@hi-harness/contracts';
import { extractAttachmentViews } from '@hi-harness/contracts/chat-attachment';
import type { StorageTransaction } from '@hi-harness/storage';
import type { Work } from './conversation-rows.js';
import { withRuntimeSelection } from './runtime-selection.js';

const chatLimit = 24;
const messageLimit = 256;
const hitLimit = 20;

function visibleBody(message: MessageView) {
  // The original model input may contain resolved references or private instructions.
  if (
    message.role === 'system' ||
    message.origin ||
    message.sourceRef ||
    message.userInputReply ||
    message.cardResponse ||
    message.displayText === ''
  )
    return '';
  const text = stripSidechatSystemText(message.displayText ?? message.text);
  return text.includes('/.hh-attachments/') ? extractAttachmentViews(text).text : text;
}

/** Search only saved, visible product rows. Never ask a harness to open or enumerate sessions. */
export async function searchSidechatMessages(
  tx: StorageTransaction,
  sources: readonly { profileId: string; kind: RuntimeKind }[],
  input: SidechatMessageSearch,
): Promise<SidechatMessagePage> {
  const { cursor } = input;
  const profiles = new Map(sources.map(({ profileId, kind }) => [profileId, kind]));
  const phrase = new RegExp(input.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
  const items: SidechatMessageHit[] = [];
  let examined = 0;
  const page = await tx.conversationRows<ConversationView>({
    kind: 'views',
    recentSidechats: cursor ? { before: { createdAt: cursor.createdAt, id: cursor.id } } : {},
    limit: chatLimit + 1,
  });
  if (cursor?.throughSeq !== undefined) {
    const [same] = await tx.conversationRows<ConversationView>({
      kind: 'views',
      recentSidechats: { onlyId: cursor.id },
      limit: 1,
    });
    if (same?.value.createdAt === cursor.createdAt) page.unshift(same);
  }
  for (const { value } of page.slice(0, chatLimit)) {
    if (value.sidechatOrigin !== 'hh' || value.sidechatArchived || value.purpose !== 'history')
      continue;
    if (input.folderId && input.folderId !== value.sidechatFolderId) continue;
    const view = await withRuntimeSelection(tx, value);
    const profileId = view.runtimeProfileId ?? view.historySession?.profileId;
    if (!profileId || (input.profileId && input.profileId !== profileId)) continue;
    const runtimeKind = profiles.get(profileId);
    if (!runtimeKind) continue;
    const { conversationId, createdAt } = view;
    const anchor = { id: conversationId, createdAt };
    let throughSeq = cursor?.id === conversationId ? cursor.throughSeq : undefined;
    while (examined < messageLimit) {
      const limit = Math.min(32, messageLimit - examined);
      const rows = await tx.conversationRows<MessageView>({
        kind: 'messages',
        conversationId,
        latest: true,
        ...(throughSeq !== undefined && { throughSeq }),
        limit: limit + 1,
      });
      const batch = rows.reverse().slice(0, limit);
      const rejected = new Set<string>();
      if (runtimeKind === 'codex' && batch.length) {
        const work = await tx.conversationRows<Work>({
          kind: 'work',
          conversationId,
          messageIds: batch.map((row) => row.value.messageId),
        });
        for (const {
          value: { view: turn },
        } of work) {
          if (turn.state === 'failed' && !turn.runId && turn.reason === 'runtime_session_busy')
            rejected.add(turn.messageId);
        }
      }
      for (const { value: message } of batch) {
        examined++;
        if (message.role !== 'system' && !rejected.has(message.messageId)) {
          const body = visibleBody(message);
          const found = phrase.exec(body);
          if (found) {
            const start = found.index;
            const end = start + found[0].length;
            items.push({
              conversationId,
              title: stripSidechatSystemText(view.title),
              profileId,
              runtimeKind,
              folderId: view.sidechatFolderId ?? null,
              messageId: message.messageId,
              seq: message.seq,
              role: message.role,
              createdAt: message.createdAt,
              prefix: (start > 64 ? '…' : '') + body.slice(Math.max(0, start - 64), start),
              match: found[0],
              suffix: body.slice(end, end + 96) + (body.length > end + 96 ? '…' : ''),
            });
          }
        }
        if (items.length === hitLimit || examined === messageLimit) {
          const earlier = rows.at(-1)!.value.seq < message.seq;
          const nextCursor = earlier
            ? { ...anchor, throughSeq: message.seq - 1 }
            : page.at(-1)!.id !== conversationId
              ? anchor
              : undefined;
          return { items, examined, ...(nextCursor && { nextCursor }) };
        }
      }
      if (rows.length <= limit) break;
      throughSeq = rows.at(-1)!.value.seq;
    }
  }
  if (page.length <= chatLimit) return { items, examined };
  const last = page[chatLimit - 1]!.value;
  return { items, examined, nextCursor: { id: last.conversationId, createdAt: last.createdAt } };
}
