import {
  canQuoteMessage,
  MessageQuoteInputSchema,
  type ChatMessage,
  type ChatSnapshot,
} from '@hi-harness/contracts';

export interface MessageAction {
  conversationId: string;
  message: ChatMessage;
}

export function currentMessageAction(snapshot: ChatSnapshot | null, action: MessageAction | null) {
  if (!snapshot || !action || snapshot.conversationId !== action.conversationId) return;
  const { message } = action;
  const source = snapshot.messages.find((item) => item.id === message.id);
  if (
    !source ||
    source.text !== message.text ||
    source.createdAt !== message.createdAt ||
    source.role !== message.role
  )
    return;
  return {
    message: source,
    quotable:
      canQuoteMessage(source, snapshot) &&
      MessageQuoteInputSchema.safeParse({ mode: 'message', messageId: source.id }).success,
  };
}

export interface LineSelection {
  first: number;
  last?: number;
}

export function selectLine(previous: LineSelection | undefined, line: number): LineSelection {
  return previous && previous.last === undefined
    ? { first: Math.min(previous.first, line), last: Math.max(previous.first, line) }
    : { first: line };
}

/** Keep offsets into the original message, including internal CRLF and blank lines. */
export function indexPassage(text: string) {
  const starts = [0];
  for (const match of text.matchAll(/\r\n?|\n/g)) starts.push(match.index + match[0].length);
  const read = (first: number, last = first) => {
    const start = starts[first];
    if (start === undefined || last < first || last >= starts.length) return '';
    let end = starts[last + 1];
    if (end === undefined) return text.slice(start);
    end--;
    if (text[end] === '\n' && text[end - 1] === '\r') end--;
    return text.slice(start, end);
  };
  return {
    count: starts.length,
    read,
    search(query: string) {
      const needle = query.trim().toLowerCase();
      if (!needle) return;
      const matches: number[] = [];
      for (let i = 0; i < starts.length; i++)
        if (read(i).toLowerCase().includes(needle)) matches.push(i);
      return matches;
    },
  };
}

// Bound the native text layout even when a single log line exceeds the quote limit.
export function passagePages(text: string) {
  const pages: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + 4096);
    if (end < text.length && /[\r\ud800-\udbff]/.test(text[end - 1]!)) end--;
    pages.push(text.slice(start, end));
    start = end;
  }
  return pages;
}

export async function copyMessageText(text: string, write: (value: string) => Promise<boolean>) {
  try {
    return await write(text);
  } catch {
    return false;
  }
}
