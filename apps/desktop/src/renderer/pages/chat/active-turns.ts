import type { createChatClient } from '@hi-harness/client-sdk';
import type { SidechatSummary, SidechatWorkspace } from '@hi-harness/contracts';

export type ActiveChat = Pick<
  SidechatSummary,
  'conversationId' | 'title' | 'profileId' | 'folderId'
> & {
  activeTurn: NonNullable<SidechatSummary['activeTurn']>;
  project: string;
};
export type StopResult = 'changed' | 'unavailable' | 'requested' | 'cancelled' | 'uncertain';
export const maxStops = 8;
export function activeChats(workspace: SidechatWorkspace): ActiveChat[] {
  const projects = new Map(workspace.folders.map((folder) => [folder.id, folder.name]));
  return workspace.sessions.flatMap(
    ({
      conversationId,
      title,
      profileId,
      folderId,
      activeTurn,
      archived,
      external,
      sidechatOrigin,
    }) => {
      if (!activeTurn || archived || external || sidechatOrigin === 'external') return [];
      return [
        {
          conversationId,
          title,
          profileId,
          folderId,
          activeTurn,
          project: (folderId && projects.get(folderId)) || '',
        },
      ];
    },
  );
}

export function sameSelection(a: ActiveChat, b: ActiveChat) {
  return (
    a.conversationId === b.conversationId &&
    a.activeTurn.turnId === b.activeTurn.turnId &&
    a.title === b.title &&
    a.profileId === b.profileId &&
    a.folderId === b.folderId &&
    a.project === b.project &&
    a.activeTurn.state === b.activeTurn.state &&
    a.activeTurn.queued === b.activeTurn.queued
  );
}

type Controls = Pick<ReturnType<typeof createChatClient>, 'sidechats' | 'cancelTurn'>;

/** Recheck each row just before writing. Only the immutable turn ID crosses the cancellation boundary. */
export async function stopReviewed(
  client: Controls,
  selected: readonly ActiveChat[],
  current: () => boolean,
  result: (item: ActiveChat, outcome: StopResult) => void,
) {
  if (selected.length > maxStops) return;
  for (const item of selected) {
    if (!current()) return;
    const {
      conversationId,
      activeTurn: { turnId },
    } = item;
    let sent = false;
    let outcome: StopResult;
    try {
      const latest = activeChats(await client.sidechats({ limit: 1, onlyId: conversationId }));
      if (!current()) return;
      if (latest.length !== 1 || !sameSelection(item, latest[0]!)) outcome = 'changed';
      else {
        sent = true;
        const receipt = await client.cancelTurn(conversationId, turnId);
        if (receipt.turnId !== turnId || receipt.conversationId !== conversationId)
          outcome = 'uncertain';
        else if (receipt.state === 'cancelled') outcome = 'cancelled';
        else if (receipt.state === 'cancelling') outcome = 'requested';
        else if (receipt.state === 'succeeded' || receipt.state === 'failed') outcome = 'changed';
        else outcome = 'uncertain';
      }
    } catch {
      outcome = sent ? 'uncertain' : 'unavailable';
    }
    if (!current()) return;
    result(item, outcome);
  }
}
