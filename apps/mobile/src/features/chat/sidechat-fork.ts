import { createRequestId } from '@hi-harness/client-sdk';
import type { ChatProfile, ChatSnapshot } from '@hi-harness/contracts';
import type { ChatClientInstance } from '../../session/chat-coordinator';
import { getMobileDatabase } from '../../storage/profiles';

export function canForkReply(
  chat: ChatSnapshot | null,
  messageId: string,
  profiles: readonly ChatProfile[],
) {
  if (chat?.purpose !== 'history' || chat.extensions?.externalCodex) return false;
  const message = chat.messages.find((item) => item.id === messageId);
  const profile = profiles.find((item) => item.profileId === chat.profileId);
  return (
    message?.role === 'assistant' &&
    message.canFork === true &&
    profile?.availability !== 'unavailable' &&
    profile?.capabilities?.actions?.forkConversation?.available !== false
  );
}

export type ForkResult =
  | { kind: 'created'; conversationId: string; title?: string | undefined }
  | { kind: 'unavailable' | 'history' | 'busy' | 'uncertain' | 'storage' };

export function forkFailure(error: unknown): ForkResult {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'sidechat_running':
      return { kind: 'busy' };
    case 'sidechat_history_mismatch':
      return { kind: 'history' };
    case 'invalid_request':
    case 'invalid_input':
    case 'forbidden':
    case 'not_found':
    case 'conflict':
      return { kind: 'unavailable' };
    default:
      return { kind: 'uncertain' };
  }
}

/** Save only identifiers before dispatch. A retry after a disconnect or restart uses the same request. */
export async function forkReply(
  client: Pick<ChatClientInstance, 'forkSidechat'>,
  scope: string,
  conversationId: string,
  messageId: string,
  isCurrent: () => boolean,
): Promise<ForkResult> {
  const key = [scope, conversationId, messageId];
  let requestId: string;
  try {
    const db = getMobileDatabase();
    db.runSync(
      'INSERT INTO scoped_pending_forks (scope_key, conversation_id, message_id, request_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
      [...key, createRequestId()],
    );
    const row = db.getFirstSync<{ request_id: string }>(
      'SELECT request_id FROM scoped_pending_forks WHERE scope_key = ? AND conversation_id = ? AND message_id = ?',
      key,
    );
    if (!row?.request_id) return { kind: 'storage' };
    requestId = row.request_id;
  } catch {
    return { kind: 'storage' };
  }
  const copy = await client.forkSidechat({ conversationId, messageId, requestId });
  if (copy.purpose !== 'history' || !copy.conversationId || copy.conversationId === conversationId)
    return { kind: 'uncertain' };
  // If the sheet has gone away, a later tap should recover this copy, not dispatch another fork.
  if (isCurrent()) {
    try {
      getMobileDatabase().runSync(
        'DELETE FROM scoped_pending_forks WHERE scope_key = ? AND conversation_id = ? AND message_id = ? AND request_id = ?',
        [...key, requestId],
      );
    } catch {
      // A confirmed result can still be opened. A retained ID will recover the same copy.
    }
  }
  return { kind: 'created', conversationId: copy.conversationId, title: copy.title };
}
