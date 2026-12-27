import type {
  ChatProfile,
  RuntimeModel,
  RuntimeModelConfiguration,
  RuntimeModelProtocol,
} from '@hi-harness/contracts';

export const protocolLabels = {
  responses: 'Responses',
  'chat-completions': 'Chat Completions',
} satisfies Record<RuntimeModelProtocol, string>;

export function protocolSupport(profile: ChatProfile, protocol: RuntimeModelProtocol) {
  if (!profile.modelProtocols) return 'unknown';
  if (profile.modelProtocols.includes(protocol)) return 'supported';
  return profile.modelProtocols.length ? 'other' : 'none';
}

/** A catalog may list a native subscription or another service under the same model ID. */
export function catalogMatch(saved: RuntimeModelConfiguration, catalog: readonly RuntimeModel[]) {
  let other = false;
  let unavailable = false;
  for (const model of catalog) {
    if (model.id !== saved.model) continue;
    if (
      model.source !== 'custom' ||
      model.configurationId !== saved.id ||
      model.accountProviderId
    ) {
      other = true;
      continue;
    }
    if (model.available !== false) return 'listed';
    unavailable = true;
  }
  return unavailable ? 'unavailable' : other ? 'differentSource' : 'missing';
}

export async function checkModelCatalog(
  api: {
    models(profileId: string): Promise<RuntimeModel[]>;
    modelConfigurations(): Promise<RuntimeModelConfiguration[]>;
  },
  profileId: string,
  saved: RuntimeModelConfiguration,
  current: () => boolean,
) {
  const models = await api.models(profileId);
  if (!current()) return;
  const fresh = await api.modelConfigurations();
  if (!current()) return;
  const item = fresh.find((entry) => entry.id === saved.id);
  if (
    !item ||
    item.revision !== saved.revision ||
    item.model !== saved.model ||
    item.protocol !== saved.protocol
  )
    return 'changed';
  return catalogMatch(item, models);
}
