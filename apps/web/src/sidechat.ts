import type {
  ChatProfile,
  ChatSnapshot,
  SidechatDraftOptions,
  SidechatFolder,
  SidechatWorkspace,
} from '@hi-harness/contracts';
import type { createChatClient } from '@hi-harness/client-sdk';

type Chat = Pick<
  ReturnType<typeof createChatClient>,
  'profiles' | 'sidechats' | 'models' | 'sidechatPermission' | 'createHistoryDraft'
>;
export type Draft = {
  profileId: string;
  clientConversationId: string;
  draft: SidechatDraftOptions;
};

function supported(profile: ChatProfile) {
  const caps = profile.capabilities;
  const create = caps?.actions?.createConversation?.available;
  const resume = caps?.actions?.continueConversation?.available;
  if (profile.availability !== 'ready' || profile.recovering) return false;
  if (profile.kind === 'openclaw')
    return create === true && resume === true && caps?.supportsTurnStart === true;
  return create !== false && resume !== false;
}

export function sidechatProfiles(sources: SidechatWorkspace['sources']) {
  const seen = new Set<string>(),
    duplicate = new Set<string>();
  for (const { profileId } of sources) {
    if (seen.has(profileId)) duplicate.add(profileId);
    seen.add(profileId);
  }
  return sources.filter((source) => source.profileId && !duplicate.has(source.profileId));
}

export function folderOptions(folders: SidechatFolder[]) {
  const byId = new Map(folders.map((row) => [row.id, row]));
  const choices = folders.flatMap((row) => {
    const names = [row.name];
    const seen = new Set([row.id]);
    let id = row.parentId;
    while (id) {
      const parent = byId.get(id);
      if (!parent || seen.has(id)) return [];
      seen.add(id);
      names.push(parent.name);
      id = parent.parentId;
    }
    return [{ id: row.id, label: names.reverse().join(' / ') }];
  });
  const seen = new Set<string>(),
    duplicate = new Set<string>();
  for (const { label } of choices) {
    if (seen.has(label)) duplicate.add(label);
    seen.add(label);
  }
  return choices
    .map(({ id, label }) => ({ id, label: duplicate.has(label) ? label + ' · ' + id : label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function createdSidechat(
  profileId: string,
  chat: Pick<ChatSnapshot, 'conversationId' | 'purpose' | 'profileId' | 'permission' | 'title'>,
) {
  if (!chat.conversationId || chat.purpose !== 'history' || chat.profileId !== profileId)
    throw new Error('unexpected_sidechat');
  return { id: chat.conversationId, title: chat.title, permission: chat.permission };
}

export function sidechatClient(chat: Chat) {
  return {
    async catalog() {
      const workspace = await chat.sidechats({ limit: 1 });
      return {
        profiles: sidechatProfiles(workspace.sources),
        folders: folderOptions(workspace.folders),
      };
    },
    async inspect(profile: { profileId: string; kind: string }) {
      const { profileId, kind } = profile;
      // Probing readiness may connect a driver. Do this only for the selected kind.
      const matches = (await chat.profiles(kind)).filter((row) => row.profileId === profileId);
      const row = matches[0];
      if (matches.length !== 1 || !row || row.kind !== kind || !supported(row))
        return { permission: undefined, ready: false };
      const [permission, models] = await Promise.all([
        chat.sidechatPermission(profileId),
        kind === 'pi' || kind === 'antigravity' ? chat.models(profileId) : undefined,
      ]);
      return {
        permission: permission.permission,
        ready: !models || models.some((m) => m.available !== false),
      };
    },
    async create({ profileId, clientConversationId, draft }: Draft) {
      return createdSidechat(
        profileId,
        await chat.createHistoryDraft(profileId, clientConversationId, draft),
      );
    },
    async active(id: string, profileId: string) {
      const { sessions } = await chat.sidechats({ limit: 1, onlyId: id });
      return sessions.some(
        (s) => s.conversationId === id && s.profileId === profileId && !s.archived && !s.external,
      );
    },
  };
}
