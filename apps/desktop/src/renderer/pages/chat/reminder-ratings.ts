import type { ChatMessage, ChatSnapshot, OutputRating } from '@hi-harness/contracts';

export function reminderTargets({
  conversationId,
  messages,
  runs,
}: Pick<ChatSnapshot, 'conversationId' | 'messages' | 'runs'>) {
  const human = new Set(
    runs?.filter((run) => run.trigger.kind === 'human').map((run) => run.runId),
  );
  const targets: { runId: string; messageId: string }[] = [];
  for (let i = messages.length - 1; i >= 0 && targets.length < 20; i--) {
    const message = messages[i]!;
    const source = message.source;
    if (
      message.role === 'assistant' &&
      source?.kind === 'speak' &&
      source.conversationId === conversationId &&
      source.runId &&
      !human.has(source.runId) &&
      message.id &&
      !message.card
    )
      targets.push({ messageId: message.id, runId: source.runId });
  }
  return targets;
}

export function ratingForMessage(
  ratings: readonly OutputRating[],
  conversationId: string,
  message: ChatMessage,
) {
  if (
    message.role !== 'assistant' ||
    message.source?.kind !== 'speak' ||
    message.source.conversationId !== conversationId
  )
    return;
  return ratings.find(
    (row) =>
      row.conversationId === conversationId &&
      row.messageId === message.id &&
      row.runId === message.source?.runId,
  );
}

export function sameRatingTarget(left: OutputRating, right: OutputRating) {
  return (
    left.conversationId === right.conversationId &&
    left.messageId === right.messageId &&
    left.runId === right.runId &&
    left.requestId === right.requestId
  );
}
