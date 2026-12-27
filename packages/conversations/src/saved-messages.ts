import {
  ApplicationError,
  type ConversationView,
  type MessageView,
  type SavedMessageRef,
  type SavedMessages,
  type SaveMessageInput,
} from '@hi-harness/contracts';
import { conversationMessageKey, type StorageTransaction } from '@hi-harness/storage';

const collection = 'conversation-saved-messages';
const limit = 50;

export function canSaveMessage(message: MessageView) {
  // request_output delivers a system row displayed as an assistant reply.
  if (message.role === 'system') {
    const [kind, sourceId, runId, extra] = message.sourceRef?.split(':') ?? [];
    if (kind !== 'speak' || sourceId !== message.conversationId || !runId || extra !== undefined)
      return false;
  }
  return (
    !message.userInputRequest &&
    !message.userInputReply &&
    !message.cardResponse &&
    message.origin !== 'event' &&
    message.origin !== 'session' &&
    !message.sourceRef?.startsWith('goal:') &&
    Boolean((message.displayText ?? message.text).trim())
  );
}

function preview(message: MessageView) {
  // Do not return a partial surrogate or spend time formatting a long answer.
  const text = Array.from((message.displayText ?? message.text).trim().slice(0, 362));
  return text.slice(0, 180).join('').replace(/\s+/gu, ' ') + (text.length > 180 ? '…' : '');
}

/** Store references only. Previews are transient and only requested when opening the list. */
export async function savedMessages(
  tx: StorageTransaction,
  principalId: string,
  conversationId: string,
  previews: boolean,
  input?: SaveMessageInput,
): Promise<SavedMessages> {
  const conversation = await tx.get<ConversationView>('conversation-views', conversationId);
  if (!conversation || conversation.value.purpose === 'history') {
    throw new ApplicationError('not_found', 'Conversation not found');
  }
  const id = JSON.stringify([principalId, conversationId]);
  const stored = await tx.get<SavedMessageRef[]>(collection, id);
  let items = stored?.value ?? [];
  if (input) {
    const matches = (item: SavedMessageRef) =>
      item.seq === input.seq && item.messageId === input.messageId;
    if (input.saved !== items.some(matches)) {
      if (input.saved) {
        const rows = await tx.conversationRows<MessageView>({
          kind: 'messages',
          conversationId,
          messageId: input.messageId,
          limit: 2,
        });
        const message = rows[0]?.value;
        if (
          rows.length !== 1 ||
          !message ||
          message.conversationId !== conversationId ||
          message.seq !== input.seq ||
          message.messageId !== input.messageId ||
          !canSaveMessage(message)
        ) {
          throw new ApplicationError('not_found', 'Message unavailable');
        }
        if (items.length >= limit)
          throw new ApplicationError('conflict', 'Saved message limit reached');
        items = [
          {
            messageId: message.messageId,
            seq: message.seq,
            role: message.role === 'user' ? 'user' : 'assistant',
            createdAt: message.createdAt,
          },
          ...items,
        ];
      } else {
        items = items.filter((item) => !matches(item));
      }
      if (items.length)
        await tx.put(collection, { id, expectedRevision: stored?.revision ?? null, value: items });
      else await tx.delete(collection, id);
    }
  }
  if (!previews || !items.length) return { items, limit };
  const rows = await tx.getMany<MessageView>(
    'conversation-messages',
    items.map((item) => conversationMessageKey(conversationId, item.seq)),
  );
  const bySeq = new Map(rows.map((row) => [row.value.seq, row.value]));
  return {
    limit,
    items: items.map((item) => {
      const message = bySeq.get(item.seq);
      if (
        !message ||
        message.conversationId !== conversationId ||
        message.messageId !== item.messageId ||
        message.createdAt !== item.createdAt ||
        (message.role === 'user' ? 'user' : 'assistant') !== item.role ||
        !canSaveMessage(message)
      )
        return { ...item, unavailable: true };
      return { ...item, preview: preview(message) };
    }),
  };
}
