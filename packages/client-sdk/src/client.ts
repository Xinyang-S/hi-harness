import {
  CHAT_ATTACHMENT_ID_PATTERN,
  CHAT_ATTACHMENT_MAX_BYTES,
  type ChatAttachmentView,
  type AccountScope,
  type AgentView,
  type ConversationSnapshot,
  type ConversationView,
  type GatewayStatus,
  type MessageReceipt,
  type MessageView,
  type Page,
  type TurnView,
} from '@hi-harness/contracts';

import {
  createSyncConnection,
  webSocketTransport,
  type SyncOptions,
  type SyncConnection,
} from './sync.js';
import { chatAttachmentUploadPath } from './chat.js';
import { createRequestId, createTimeoutSignal } from './runtime-compat.js';
export type { SyncOptions, SyncConnection } from './sync.js';

export function cancelTurnPath(conversationId: string, turnId: string) {
  return `/v1/conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/cancel`;
}

export class GatewayClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId: string,
  ) {
    super(message);
  }
}
export interface GatewayClientOptions {
  baseUrl: string;
  token: string;
  /** Omit to select this account's default Agent. Changing identity requires a new client. */
  agentId?: string;
  /** Optional custom fetch implementation (e.g., pinned TLS adapter on mobile). */
  fetch?: typeof fetch;
}

export function createGatewayClient(configuration: GatewayClientOptions) {
  const options = { ...configuration };
  const base = new URL(options.baseUrl);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password)
    throw new Error('Expected HTTP service URL');
  const baseUrl = base.origin;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  function request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    extraHeaders?: Readonly<Record<string, string>>,
  ): Promise<T> {
    return execute(
      method,
      path,
      body === undefined ? undefined : { json: body },
      signal,
      extraHeaders,
    );
  }
  async function execute<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: { json: unknown } | { bytes: Uint8Array<ArrayBuffer> },
    signal?: AbortSignal,
    extraHeaders?: Readonly<Record<string, string>>,
  ): Promise<T> {
    if (!path.startsWith('/v1/') && path !== '/healthz')
      throw new Error('Only product API paths are supported');
    const timeout = createTimeoutSignal(
      path === '/v1/plugins/install' ||
        path === '/v1/plugins/update' ||
        path === '/v1/plugins/uninstall'
        ? 1_900_000
        : body && 'bytes' in body
          ? 120_000
          : 15_000,
      signal,
    );
    try {
      const response = await fetchImpl(baseUrl + path, {
        method,
        headers: {
          Authorization: 'Bearer ' + options.token,
          ...(options.agentId ? { 'X-Agent-Id': options.agentId } : {}),
          ...(body && {
            'Content-Type': 'bytes' in body ? 'application/octet-stream' : 'application/json',
          }),
          ...extraHeaders,
        },
        ...(body &&
          ('bytes' in body
            ? { body: body.bytes, redirect: 'error' as const }
            : { body: JSON.stringify(body.json) })),
        signal: timeout.signal,
      });
      const result = (await response.json()) as {
        error?: string | { code?: string; message?: string; requestId?: string };
      };
      if (!response.ok) {
        const error = typeof result.error === 'string' ? { code: result.error } : result.error;
        throw new GatewayClientError(
          response.status,
          error?.code ?? 'http_error',
          error?.message ?? 'Request failed',
          error?.requestId ?? '',
        );
      }
      return result as T;
    } finally {
      timeout.cleanup();
    }
  }
  return {
    request,
    async uploadChatAttachment(
      name: string,
      bytes: Uint8Array,
      signal?: AbortSignal,
    ): Promise<ChatAttachmentView> {
      if (
        !name.trim() ||
        /[/\\\u0000-\u001f\u007f]/.test(name) ||
        !bytes.byteLength ||
        bytes.byteLength > CHAT_ATTACHMENT_MAX_BYTES
      )
        throw new Error('Expected a filename and 1 byte to 20 MiB of attachment data');
      const result = await execute<ChatAttachmentView>(
        'POST',
        chatAttachmentUploadPath(name),
        { bytes: Uint8Array.from(bytes) },
        signal,
      );
      if (
        !result ||
        typeof result.attachmentId !== 'string' ||
        !CHAT_ATTACHMENT_ID_PATTERN.test(result.attachmentId) ||
        typeof result.name !== 'string' ||
        !result.name.trim() ||
        /[/\\\u0000-\u001f\u007f]/.test(result.name) ||
        (result.kind !== 'file' && result.kind !== 'image') ||
        result.sizeBytes !== bytes.byteLength
      )
        throw new Error('Invalid chat attachment receipt');
      return {
        attachmentId: result.attachmentId,
        name: result.name,
        kind: result.kind,
        sizeBytes: result.sizeBytes,
      };
    },
    status: () => request<GatewayStatus>('GET', '/v1/status'),
    me: () => request<AccountScope & { principalId: string }>('GET', '/v1/me'),
    agents: () => request<{ items: readonly AgentView[] }>('GET', '/v1/agents'),
    createAgent: (name: string, clientAgentId: string = createRequestId()) =>
      request<AgentView>('POST', '/v1/agents', { name, clientAgentId }),
    renameAgent: (agentId: string, name: string) =>
      request<AgentView>('POST', '/v1/agents/' + encodeURIComponent(agentId) + '/name', { name }),
    main: () => request<ConversationView>('GET', '/v1/conversations/main'),
    markNotificationsRead: (conversationId: string, messageIds: readonly string[]) =>
      request<{ ok: boolean }>('POST', '/v1/notifications/read', {
        conversationId,
        messageIds: [...messageIds],
      }),
    create: (title: string, clientConversationId: string = createRequestId()) =>
      request<ConversationView>('POST', '/v1/conversations', { title, clientConversationId }),
    snapshot: () => request<ConversationSnapshot>('GET', '/v1/sync/snapshot'),
    send: (conversationId: string, text: string, clientMessageId: string = createRequestId()) =>
      request<MessageReceipt>(
        'POST',
        '/v1/conversations/' + encodeURIComponent(conversationId) + '/messages',
        { clientMessageId, text },
      ),
    history: (conversationId: string, afterSeq = 0) =>
      request<Page<MessageView>>(
        'GET',
        '/v1/conversations/' +
          encodeURIComponent(conversationId) +
          '/messages?afterSeq=' +
          afterSeq,
      ),
    cancel: (conversationId: string, turnId: string) =>
      request<TurnView>('POST', cancelTurnPath(conversationId, turnId)),
    reconcile: (conversationId: string, turnId: string) =>
      request<TurnView>(
        'POST',
        '/v1/conversations/' +
          encodeURIComponent(conversationId) +
          '/turns/' +
          encodeURIComponent(turnId) +
          '/reconcile',
      ),
    /** Invalidate mode signals which conversations changed so clients can fetch their own view. */
    connect(syncOptions: SyncOptions & { mode?: 'invalidate' }): SyncConnection {
      return createSyncConnection(
        webSocketTransport(baseUrl.replace(/^http/, 'ws') + '/v1/sync', {
          token: options.token,
          ...(options.agentId ? { agentId: options.agentId } : {}),
          ...(syncOptions.mode ? { mode: syncOptions.mode } : {}),
        }),
        syncOptions,
      );
    },
  };
}
export type GatewayClient = ReturnType<typeof createGatewayClient>;
