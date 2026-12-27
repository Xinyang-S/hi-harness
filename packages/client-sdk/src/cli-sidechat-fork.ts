import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { ForkSidechatSchema, type ChatMessage, type ChatSnapshot } from '@hi-harness/contracts';
import type { createChatClient } from './chat.js';
import { GatewayClientError } from './client.js';

type ForkClient = Pick<ReturnType<typeof createChatClient>, 'get' | 'forkSidechat'>;

export const forkPointsUsage =
  'hh chat fork-points --conversation ID [--limit 1..200] [--before-seq N] [--preview]';
export const forkUsage = 'hh chat fork --conversation ID --message ID --request-id UUID';

const text = { type: 'string', multiple: true } as const;
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(id);
const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function pointOptions(args: string[]) {
  try {
    const { values } = parseArgs({
      args,
      options: {
        conversation: text,
        limit: text,
        'before-seq': text,
        preview: { type: 'boolean', multiple: true },
      },
    });
    const conversationId = values.conversation?.[0];
    const limit = Number(values.limit?.[0] ?? 60);
    const beforeSeq = values['before-seq'] && Number(values['before-seq'][0]);
    if (
      Object.values(values).every((items) => items.length === 1) &&
      validId(conversationId) &&
      positive(limit) &&
      limit <= 200 &&
      (!values.limit || String(limit) === values.limit[0]) &&
      (!values['before-seq'] ||
        (positive(beforeSeq) && String(beforeSeq) === values['before-seq'][0]))
    )
      return { conversationId, limit, beforeSeq, preview: !!values.preview };
  } catch {
    // The parser's original error can contain arbitrary command arguments.
  }
  throw new Error('Usage: ' + forkPointsUsage);
}

function forkOptions(args: string[]) {
  try {
    const { values } = parseArgs({
      args,
      options: { conversation: text, message: text, 'request-id': text },
    });
    const conversationId = values.conversation?.[0];
    const messageId = values.message?.[0];
    if (
      Object.values(values).every((items) => items.length === 1) &&
      validId(conversationId) &&
      validId(messageId)
    ) {
      const input = ForkSidechatSchema.safeParse({
        action: 'fork',
        conversationId,
        messageId,
        requestId: values['request-id']?.[0],
      });
      if (input.success) return { conversationId, messageId, requestId: input.data.requestId };
    }
  } catch {
    // Never fall back to a whole-chat copy or generate a new ID on a retry.
  }
  throw new Error('Usage: ' + forkUsage);
}

function preview(text: string) {
  const characters = Array.from(text.slice(0, 322).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' '));
  return { preview: characters.slice(0, 160).join(''), truncated: characters.length > 160 };
}

function eligible(message: ChatMessage) {
  return (
    message.role === 'assistant' &&
    message.canFork === true &&
    !message.userInputRequest &&
    !message.userInputReply &&
    message.source?.kind !== 'event' &&
    message.source?.kind !== 'session'
  );
}

export async function forkPoints(args: string[], getClient: () => ForkClient) {
  const options = pointOptions(args);
  const { conversationId, limit, beforeSeq } = options;
  const client = getClient();
  let snapshot: ChatSnapshot;
  try {
    snapshot = await client.get(conversationId, limit, {
      paged: true,
      source: 'conversation',
      ...(beforeSeq && { beforeSeq }),
    });
  } catch (error) {
    if (error instanceof GatewayClientError && [401, 403].includes(error.status))
      throw new Error('Access denied. Check the account and selected assistant.');
    throw new Error('Could not read the selected side chat.');
  }
  const invalid = new Error('Could not verify the selected side chat page.');
  if (
    snapshot?.conversationId !== conversationId ||
    snapshot.purpose !== 'history' ||
    !Array.isArray(snapshot.messages) ||
    (snapshot.messages.length && !snapshot.messageWindow) ||
    snapshot.nativeWindow
  )
    throw invalid;
  const { firstSeq, lastSeq } = snapshot.messageWindow ?? {};
  if (
    snapshot.messageWindow &&
    (!positive(firstSeq) ||
      !positive(lastSeq) ||
      firstSeq > lastSeq ||
      (beforeSeq !== undefined && lastSeq >= beforeSeq))
  )
    throw invalid;
  const seen = new Set<string>();
  const points = [];
  for (const message of snapshot.messages) {
    if (!message || !eligible(message)) continue;
    if (
      points.length >= limit ||
      !validId(message.id) ||
      seen.has(message.id) ||
      typeof message.text !== 'string' ||
      typeof message.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(message.createdAt))
    )
      throw invalid;
    seen.add(message.id);
    points.push({
      messageId: message.id,
      createdAt: new Date(message.createdAt).toISOString(),
      suggestedRequestId: randomUUID(),
      ...(options.preview && preview(message.text)),
    });
  }
  return {
    conversationId,
    points,
    ...(snapshot.hasEarlier && firstSeq && firstSeq > 1 && { nextBeforeSeq: firstSeq }),
  };
}

export async function forkReply(args: string[], getClient: () => ForkClient) {
  const input = forkOptions(args);
  const client = getClient();
  const receipt = {
    sourceConversationId: input.conversationId,
    messageId: input.messageId,
    requestId: input.requestId,
  };
  const unconfirmed = { ...receipt, status: 'unconfirmed', retry: 'reuse_same_arguments' };
  let result: ChatSnapshot;
  try {
    // The Runtime checks the saved point and recovers prior receipts by request key.
    // A new listing could omit an old point or suggest a different request ID.
    result = await client.forkSidechat(input);
  } catch (error) {
    if (error instanceof GatewayClientError) {
      if (error.status === 401 || error.status === 403)
        return { ...receipt, status: 'access_denied' };
      if (error.code === 'unknown_outcome') return unconfirmed;
      if (error.code === 'sidechat_history_mismatch')
        return { ...receipt, status: 'history_mismatch' };
      if (error.status === 400 || error.status === 404 || error.status === 409)
        return { ...receipt, status: 'point_unavailable' };
    }
    return unconfirmed;
  }
  if (
    result?.purpose !== 'history' ||
    !validId(result.conversationId) ||
    result.conversationId === input.conversationId ||
    !Array.isArray(result.messages)
  )
    return unconfirmed;
  const links = result.messages.filter(
    (message) => message?.forkedFromConversationId !== undefined,
  );
  if (
    links.length !== 1 ||
    links[0]!.role !== 'assistant' ||
    links[0]!.forkedFromConversationId !== input.conversationId
  )
    return unconfirmed;
  return { ...receipt, status: 'forked', conversationId: result.conversationId };
}
