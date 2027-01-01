import type { Composio } from '@composio/core';
import { z } from 'zod';

const legacyTrigger = z.object({
  appName: z.string(),
  metadata: z.object({
    nanoId: z.string(),
    triggerName: z.string(),
    connection: z.object({
      clientUniqueUserId: z.string(),
      connectedAccountNanoId: z.string(),
    }),
  }),
  payload: z.unknown().refine((value) => value !== undefined),
});

export async function normalizeTriggerPayload(sdk: Pick<Composio, 'triggers'>, raw: unknown) {
  try {
    const { payload: message } = await sdk.triggers.parse({ body: raw, headers: {} });
    return {
      id: message.id,
      triggerSlug: message.triggerSlug,
      userId: message.userId,
      connectedAccountId: message.metadata.connectedAccount.id,
      payload: message.payload,
    };
  } catch {
    const result = legacyTrigger.safeParse(raw);
    if (!result.success) return null;
    const { metadata, payload } = result.data;
    return {
      id: metadata.nanoId,
      triggerSlug: metadata.triggerName,
      userId: metadata.connection.clientUniqueUserId,
      connectedAccountId: metadata.connection.connectedAccountNanoId,
      payload,
    };
  }
}
