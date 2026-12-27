import type { ConversationView, EventRecord, MessageEventReference } from '@hi-harness/contracts';
import type { createChatClient } from '@hi-harness/client-sdk';

export type ActivityReference = Pick<MessageEventReference, 'eventId' | 'title'> & {
  batchId?: string;
};
export const excerptLimit = 4000;
// The durable Main view may omit its purpose. A goal and a side chat always specify theirs.
export function isActivityMain(view: Pick<ConversationView, 'purpose' | 'goalId'>) {
  return !view.goalId && (view.purpose === undefined || view.purpose === 'main');
}
type ActivityClient = Pick<
  ReturnType<typeof createChatClient>,
  'mainConversation' | 'get' | 'send'
>;

function valid({ eventId, title }: ActivityReference) {
  return (
    typeof eventId === 'string' &&
    /^[a-zA-Z0-9_-]{1,200}$/.test(eventId) &&
    typeof title === 'string' &&
    !!title.trim() &&
    title.length <= 2000
  );
}

export function activityNotice({
  eventId,
  received: { event, receive_timestamp },
  evaluation,
}: EventRecord) {
  const summary = typeof event.body === 'string' ? event.body : JSON.stringify(event.body);
  const title = event.client.app;
  const reference = {
    eventId,
    title: title.trim(),
    ...(evaluation?.batchId ? { batchId: evaluation.batchId } : {}),
  };
  return {
    title,
    summary,
    createdAt: receive_timestamp,
    conversationId: '',
    seen: true,
    ...(valid(reference) && summary.trim() ? { reference } : {}),
  };
}

export function selectedExcerpt(source: string, start: number, end: number) {
  if (start < 0 || end > source.length || end <= start || end - start > excerptLimit) return '';
  const value = source.slice(start, end);
  return value.trim() && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(value) ? value : '';
}

export function activityMessage(
  title: string,
  createdAt: string,
  excerpt: string,
  question: string,
) {
  if (!question.trim() || !selectedExcerpt(excerpt, 0, excerpt.length)) return '';
  return [
    title + ' · ' + createdAt,
    ...excerpt.split('\n').map((line) => '> ' + line),
    '',
    question.trim(),
  ].join('\n');
}

export interface ActivityQuestion {
  mainId: string;
  clientMessageId: string;
  text: string;
  reference: ActivityReference;
}

export function activityClient(chat: ActivityClient) {
  return {
    async ask(
      question: ActivityQuestion,
      signal: AbortSignal,
    ): Promise<'sent' | 'unavailable' | 'unconfirmed'> {
      const { mainId, clientMessageId, text, reference } = question;
      if (signal.aborted || !mainId || !clientMessageId || !text.trim() || !valid(reference))
        return 'unavailable';
      const main = await chat.mainConversation();
      if (!isActivityMain(main) || main.conversationId !== mainId || signal.aborted)
        return 'unavailable';
      const snapshot = await chat.get(mainId, 1, { paged: true });
      if (
        signal.aborted ||
        snapshot.conversationId !== mainId ||
        !isActivityMain(snapshot) ||
        !snapshot.canSend ||
        !['idle', 'succeeded', 'failed', 'cancelled'].includes(snapshot.status)
      )
        return 'unavailable';
      // A decisionBatchId would include the host's entire model request. Only cite the event.
      const citation = { eventId: reference.eventId, title: reference.title };
      try {
        const receipt = await chat.send(
          mainId,
          text,
          clientMessageId,
          { response: 'receipt' },
          undefined,
          undefined,
          citation,
        );
        return receipt?.messageId ? 'sent' : 'unconfirmed';
      } catch {
        return 'unconfirmed';
      }
    },
  };
}
