import {
  stripSidechatSystemText,
  type ChatMessage,
  type ConversationView,
} from '@hi-harness/contracts';
import { extractAttachmentLinks } from '@hi-harness/contracts/chat-attachment';
import type { createChatClient } from './chat.js';
import { GatewayClientError, type GatewayClient } from './client.js';

interface ExportOptions {
  conversation: string;
  limit: number;
  beforeSeq?: number;
  speaker?: ChatMessage['role'];
  redactLocations: boolean;
  format: 'json' | 'markdown';
}

interface Excerpt {
  role: ChatMessage['role'];
  createdAt: string;
  text: string;
}

// Mask the entire line so a path containing spaces cannot leave its tail behind.
const location = /:\/\/|www\.|mailto:|[A-Za-z]:[\\/]|\\\\|(?:^|[^a-zA-Z0-9])(?:~?\/|\.\.?[\\/])\S/i;

function excerpt(message: ChatMessage, options: ExportOptions): Excerpt | undefined {
  const { role, origin, source } = message;
  if (
    (options.speaker && role !== options.speaker) ||
    message.userInputRequest ||
    message.userInputReply ||
    message.extension ||
    message.card ||
    message.cardResponse
  )
    return;

  if (source) {
    if (
      role !== 'assistant' ||
      source.kind !== 'speak' ||
      source.conversationId !== options.conversation
    )
      return;
  } else if (role === 'user') {
    if (origin && origin !== 'human') return;
  } else if (role !== 'assistant' || (origin && origin !== 'agent')) return;

  const visible = stripSidechatSystemText(message.text);
  let text = (
    visible.includes('/.hh-attachments/') ? extractAttachmentLinks(visible).text : visible
  )
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '');
  if (!text.trim()) return;
  if (options.redactLocations) {
    text = text
      .split('\n')
      .map((line) => (location.test(line) ? '[location removed]' : line))
      .join('\n');
  }
  return { role, createdAt: new Date(message.createdAt).toISOString(), text };
}

function markdown(messages: Excerpt[], nextBeforeSeq: number | undefined): string {
  const sections = ['# Chat excerpt'];
  if (!messages.length) sections.push('No matching messages in this window.');
  for (const { role, createdAt, text } of messages) {
    sections.push('## ' + (role === 'user' ? 'User' : 'Assistant') + ' · ' + createdAt);
    // Indented blocks keep arbitrary HTML, images and Markdown fences literal.
    sections.push(text.replace(/^/gm, '    '));
  }
  if (nextBeforeSeq) sections.push('Earlier messages: `--before-seq ' + nextBeforeSeq + '`');
  return sections.join('\n\n');
}

export async function exportChat(
  { gateway, chat }: { gateway: GatewayClient; chat: ReturnType<typeof createChatClient> },
  options: ExportOptions,
): Promise<string> {
  const { conversation, beforeSeq, limit } = options;
  // Read only stored identity metadata. Resolving a legacy sidechat via the
  // workspace list can consult the native executor to classify an old binding.
  const view = await gateway
    .request<ConversationView>('GET', '/v1/conversations/' + encodeURIComponent(conversation))
    .catch(readError);
  const purpose = view?.purpose ?? 'main';
  if (
    view?.conversationId !== conversation ||
    view.sidechatArchived ||
    (purpose === 'history'
      ? view.sidechatOrigin !== 'hh'
      : view.historySession || view.sidechatOrigin || (purpose !== 'main' && purpose !== 'goal'))
  ) {
    throw new Error('Select a Main Chat, Goal chat, or active hi harness sidechat.');
  }

  const page = await chat
    .get(conversation, limit, {
      paged: true,
      source: 'conversation',
      ...(beforeSeq !== undefined && { beforeSeq }),
    })
    .catch(readError);
  const window = page?.messageWindow;
  if (
    page?.conversationId !== conversation ||
    page.purpose !== purpose ||
    page.nativeWindow ||
    !Array.isArray(page.messages) ||
    page.messages.some(
      (message) =>
        typeof message?.text !== 'string' ||
        typeof message.createdAt !== 'string' ||
        !Number.isFinite(Date.parse(message.createdAt)),
    ) ||
    (!window && page.messages.length) ||
    (window &&
      (!Number.isSafeInteger(window.firstSeq) ||
        window.firstSeq < 1 ||
        !Number.isSafeInteger(window.lastSeq) ||
        window.lastSeq < window.firstSeq ||
        (beforeSeq !== undefined && window.lastSeq >= beforeSeq)))
  ) {
    throw new Error('Expected a local message window for the selected conversation.');
  }
  const messages = page.messages
    .map((message) => excerpt(message, options))
    .filter((item) => item !== undefined);
  const nextBeforeSeq =
    page.hasEarlier && window && window.firstSeq > 1 ? window.firstSeq : undefined;
  const output =
    options.format === 'markdown'
      ? markdown(messages, nextBeforeSeq)
      : JSON.stringify({ messages, nextBeforeSeq });
  if (Buffer.byteLength(output) > 1024 * 1024)
    throw new Error('Excerpt exceeds 1 MiB. Request fewer rows with --limit.');
  return output;
}

function readError(error: unknown): never {
  if (error instanceof GatewayClientError)
    throw new Error('Cannot read conversation (HTTP ' + error.status + ').');
  throw new Error('Cannot read conversation. Check the Gateway connection.');
}
