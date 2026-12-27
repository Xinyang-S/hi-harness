import {
  ApplicationError,
  type ChatFindHit,
  type ChatFindLine,
  type ChatFindInput,
  type ChatFindResult,
  type ConversationView,
  type MessageView,
} from '@hi-harness/contracts';
import { extractAttachmentViews } from '@hi-harness/contracts/chat-attachment';
import { conversationMessageKey, type StorageTransaction } from '@hi-harness/storage';

const scanLimit = 200;
const resultsLimit = 20;

function displayLine(message: MessageView, id: string): ChatFindLine | undefined {
  if (
    message.conversationId !== id ||
    message.origin ||
    message.userInputRequest ||
    message.userInputReply ||
    message.cardResponse
  )
    return;
  if (message.role === 'system') {
    const source = message.sourceRef?.split(':');
    if (source?.length !== 3 || source[0] !== 'speak' || source[1] !== id || !source[2]) return;
  } else if (message.sourceRef) return;
  // A visible label can stand in for much longer private input, including compiled references.
  const body = message.displayText ?? message.text;
  const text = body.includes('/.hh-attachments/') ? extractAttachmentViews(body).text : body;
  if (!text.trim()) return;
  return {
    seq: message.seq,
    role: message.role === 'user' ? 'user' : 'assistant',
    createdAt: message.createdAt,
    text,
  };
}

function clip(
  text: string,
  from: number,
  to: number,
  part: 'prefix' | 'suffix' | 'whole' = 'whole',
) {
  let start = Math.max(0, from),
    end = Math.min(text.length, to);
  if (start > 0 && /[\udc00-\udfff]/.test(text[start] ?? '')) start--;
  if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1] ?? '')) end++;
  return (
    (start > 0 && part !== 'suffix' ? '…' : '') +
    text.slice(start, end) +
    (end < text.length && part !== 'prefix' ? '…' : '')
  );
}

export async function findChatMessages(
  tx: StorageTransaction,
  id: string,
  input: ChatFindInput,
): Promise<ChatFindResult> {
  const view = (await tx.get<ConversationView>('conversation-views', id))?.value;
  if (
    !view ||
    view.conversationId !== id ||
    view.purpose === 'history' ||
    view.historySession ||
    view.sidechatOrigin
  )
    throw new ApplicationError('not_found', 'Chat unavailable');
  const phrase = new RegExp(
    input.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    input.caseSensitive ? 'u' : 'iu',
  );

  function hit(message: MessageView, radius: number): ChatFindHit | undefined {
    const line = displayLine(message, id);
    if (!line || (input.role && line.role !== input.role)) return;
    const { text, ...rest } = line;
    const found = phrase.exec(text);
    if (!found) return;
    const end = found.index + found[0].length;
    return {
      ...rest,
      messageId: message.messageId,
      prefix: clip(text, found.index - radius, found.index, 'prefix'),
      match: found[0],
      suffix: clip(text, end, end + radius, 'suffix'),
    };
  }

  if (input.around) {
    const { seq, messageId } = input.around;
    const row = await tx.get<MessageView>('conversation-messages', conversationMessageKey(id, seq));
    const focus =
      row?.value.messageId === messageId && row.value.seq === seq
        ? hit(row.value, 4096)
        : undefined;
    if (!focus) throw new ApplicationError('not_found', 'Match unavailable');
    async function neighbors(earlier: boolean) {
      const rows = await tx.conversationRows<MessageView>({
        kind: 'messages',
        conversationId: id,
        limit: 3,
        ...(earlier ? { throughSeq: seq - 1, latest: true } : { afterSeq: seq }),
      });
      return rows.flatMap(({ value }) => {
        const line = displayLine(value, id);
        return line ? [{ ...line, text: clip(line.text, 0, 400) }] : [];
      });
    }
    const matching = await tx.conversationRows<MessageView>({
      kind: 'messages',
      conversationId: id,
      messageId,
      limit: 2,
    });
    return {
      kind: 'context',
      focus,
      earlier: await neighbors(true),
      later: await neighbors(false),
      unique: matching.length === 1,
    };
  }

  const items: ChatFindHit[] = [];
  let examined = 0;
  let beforeSeq = input.beforeSeq;
  while (examined < scanLimit) {
    const limit = Math.min(40, scanLimit - examined);
    const rows = await tx.conversationRows<MessageView>({
      kind: 'messages',
      conversationId: id,
      latest: true,
      ...(beforeSeq !== undefined && { throughSeq: beforeSeq - 1 }),
      limit: limit + 1,
    });
    const latest = rows.reverse();
    for (const [index, row] of latest.slice(0, limit).entries()) {
      const message = row.value;
      examined++;
      beforeSeq = message.seq;
      const candidate = hit(message, 72);
      if (candidate) items.push(candidate);
      if (items.length >= resultsLimit || examined >= scanLimit) {
        return { kind: 'matches', items, examined, ...(latest[index + 1] && { beforeSeq }) };
      }
    }
    if (rows.length <= limit) break;
  }
  return { kind: 'matches', items, examined };
}
