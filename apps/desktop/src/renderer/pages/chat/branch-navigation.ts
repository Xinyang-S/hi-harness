import type { createChatClient } from '@hi-harness/client-sdk';
import type { ChatSnapshot, SidechatBranch } from '@hi-harness/contracts';
import type { NavigationIntentGuard } from './conversation-search.js';

type Client = Pick<ReturnType<typeof createChatClient>, 'sidechatBranches' | 'get'>;

/** Never open a cached source after its permissions, archive state or selected profile change. */
export async function openBranch(
  client: Client,
  navigation: NavigationIntentGuard,
  signal: AbortSignal,
  target: SidechatBranch,
  sourceMessageId: string | undefined,
  apply: (snapshot: ChatSnapshot, anchor?: string) => void,
) {
  const { conversationId } = target;
  return navigation.openLatest(
    async () => {
      const { current } = await client.sidechatBranches({ conversationId }, signal);
      if (
        signal.aborted ||
        current.conversationId !== conversationId ||
        current.runtimeKind !== target.runtimeKind ||
        current.profileId !== target.profileId
      )
        return;
      const view = await client.get(conversationId, 200, { paged: true, source: 'conversation' });
      if (
        signal.aborted ||
        view.conversationId !== conversationId ||
        view.purpose !== 'history' ||
        view.kind !== current.runtimeKind ||
        view.profileId !== current.profileId
      )
        return;
      return view;
    },
    (view) => {
      if (signal.aborted) return;
      if (!view) throw new Error('Branch unavailable');
      const anchor =
        sourceMessageId &&
        view.messages.some((item) => item.id === sourceMessageId && item.role === 'assistant')
          ? sourceMessageId
          : undefined;
      apply(view, anchor);
    },
  );
}
