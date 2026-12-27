import type { createChatClient } from '@hi-harness/client-sdk';
import { stripSidechatSystemText, type SidechatMessageHit } from '@hi-harness/contracts';
import { extractAttachmentViews } from '@hi-harness/contracts/chat-attachment';

type Client = Pick<ReturnType<typeof createChatClient>, 'sidechats' | 'get'>;

/** A single local sequence disambiguates repeated message IDs and avoids native transcript echoes. */
export async function readSearchSource(
  client: Client,
  hit: SidechatMessageHit,
  signal?: AbortSignal,
) {
  const workspace = await client.sidechats({ limit: 1, onlyId: hit.conversationId });
  if (
    signal?.aborted ||
    !workspace.sessions.some(
      (session) =>
        session.conversationId === hit.conversationId &&
        session.sidechatOrigin === 'hh' &&
        !session.archived &&
        !session.external &&
        session.profileId === hit.profileId &&
        session.folderId === hit.folderId,
    )
  )
    return;
  const view = await client.get(hit.conversationId, 1, {
    paged: true,
    source: 'conversation',
    beforeSeq: hit.seq + 1,
  });
  if (
    signal?.aborted ||
    view.conversationId !== hit.conversationId ||
    view.purpose !== 'history' ||
    view.profileId !== hit.profileId ||
    view.messageWindow?.lastSeq !== hit.seq
  )
    return;
  const message = view.messages.find(
    (item) => item.id === hit.messageId && item.role === hit.role && !item.origin,
  );
  if (!message) return;
  const text = stripSidechatSystemText(message.text);
  const body = text.includes('/.hh-attachments/') ? extractAttachmentViews(text).text : text;
  const start = body.indexOf(hit.match);
  return start < 0
    ? undefined
    : { before: body.slice(0, start), after: body.slice(start + hit.match.length) };
}
