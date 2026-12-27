import type { ChatMessage, ChatSnapshot } from '@hi-harness/contracts';

export const goalDescriptionLimit = 1600;
const maxPassages = 16;
const passageSize = 720;

// Called with the last rendered row, after side chat cleanup and timeline filtering.
export function completedSidechatReply(
  chat: Pick<
    ChatSnapshot,
    | 'status'
    | 'purpose'
    | 'runs'
    | 'runId'
    | 'writerBlocked'
    | 'userInputRequests'
    | 'conversationId'
  >,
  message?: ChatMessage,
): ChatMessage | undefined {
  if (
    chat.purpose !== 'history' ||
    (chat.status !== 'succeeded' && chat.status !== 'idle') ||
    chat.writerBlocked ||
    chat.userInputRequests?.length ||
    message?.role !== 'assistant' ||
    !message.text.trim() ||
    message.card ||
    message.cardResponse ||
    message.userInputRequest ||
    message.userInputReply ||
    message.forkedFromConversationId ||
    (message.origin && message.origin !== 'agent') ||
    (message.source &&
      (message.source.kind !== 'speak' || message.source.conversationId !== chat.conversationId))
  )
    return;
  const runId = message.source?.runId ?? message.runId;
  if (chat.runId && runId && runId !== chat.runId) return;
  const run = chat.runs?.find((item) => item.runId === (runId ?? chat.runId));
  if (run && (run.status !== 'succeeded' || run.trigger.kind !== 'human')) return;
  return message;
}

export interface SidechatGoalSource {
  title: string;
  passages: string[];
  partial: boolean;
}

// Freeze only the displayed reply at the user's request. Never read an earlier
// page, native files, quoted messages, attachments or tool activity.
export function sidechatGoalSource(title: string, reply: ChatMessage): SidechatGoalSource {
  const passages: string[] = [];
  const text = reply.text.trim().replace(/\r\n?/g, '\n');
  for (const part of text.split(/\n[ \t]*\n(?:[ \t]*\n)*/, maxPassages + 1)) {
    let remaining = part.trim();
    while (remaining) {
      if (passages.length === maxPassages) return { title, passages, partial: true };
      if (remaining.length <= passageSize) {
        passages.push(remaining);
        break;
      }
      // Prefer complete lines or words. Avoid splitting a UTF-16 surrogate pair.
      let end = remaining.lastIndexOf('\n', passageSize);
      if (end < passageSize / 2) end = remaining.lastIndexOf(' ', passageSize);
      if (end < passageSize / 2) end = passageSize;
      if (/[\uD800-\uDBFF]/.test(remaining[end - 1]!)) end--;
      passages.push(remaining.slice(0, end).trimEnd());
      remaining = remaining.slice(end).trimStart();
    }
  }
  return { title, passages, partial: false };
}

export function selectedPassages(source: SidechatGoalSource, selected: ReadonlySet<number>) {
  return source.passages.filter((_, index) => selected.has(index)).join('\n\n');
}
