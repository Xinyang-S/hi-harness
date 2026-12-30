import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ConfiguredModelProvider,
  ConfiguredProviderModel,
  GatewayStatus,
  ModelProviderEndpoint,
  RuntimeModelProtocol,
  SaveConfiguredModelProvider,
} from '@hi-harness/contracts';
import { client, gatewayRequest } from '../../host/chat-client.js';
import { desktopIdentity } from '../../host/account-client.js';
import { t } from '../../i18n/locale.js';

function errorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error
    ? error.code
    : error instanceof Error
      ? error.message
      : undefined;
}

export function modelFailure(error: unknown) {
  switch (errorCode(error)) {
    case 'conflict':
      return t('settings.modelSettings.theConfigurationChangedOrThe');
    case 'unauthenticated':
      return t('settings.modelSettings.signInAgainToConfigure');
    case 'forbidden':
      return t('settings.modelSettings.thisAccountLacksAccessTo');
    case 'invalid_request':
      return t('settings.modelSettings.checkTheModelNameProtocol');
    case 'too_large':
      return t('providers.tooLarge');
    default:
      return t('settings.modelSettings.theActionIsUnconfirmedReopen');
  }
}

type ModelReads = Pick<typeof client, 'configuredModelProviders' | 'modelConfigurations'>;
const readStatus = async () => (await gatewayRequest('/v1/status', 'GET')) as GatewayStatus;

// A hidden route can look like an old Gateway. Only the paired read proves legacy support.
export async function readProviders(api: ModelReads = client, status = readStatus) {
  const advertised = (await status()).capabilities?.configuredModelProviders;
  try {
    return { providers: await api.configuredModelProviders(), legacy: false as const };
  } catch (error) {
    if (advertised !== undefined || errorCode(error) !== 'not_found') throw error;
    return { providers: [], legacy: true as const, items: await api.modelConfigurations() };
  }
}

export async function readInferenceCatalog() {
  const result = await readProviders();
  const items = result.legacy ? result.items : await client.modelConfigurations();
  return { items, providers: result.providers, legacy: result.legacy };
}

export function modelEndpoints(provider: ConfiguredModelProvider, model: ConfiguredProviderModel) {
  return provider.endpoints.filter(
    ({ protocol }) => !model.allowedProtocols || model.allowedProtocols.includes(protocol),
  );
}

export function driverProtocol(
  { protocol, authHeader }: ModelProviderEndpoint,
  kind?: string,
): RuntimeModelProtocol | undefined {
  if (!authHeader) return protocol;
  if (protocol === 'gemini') return authHeader === 'x-goog-api-key' ? protocol : undefined;
  if (protocol === 'anthropic-messages')
    return authHeader === 'x-api-key' || (kind === 'claude-code' && authHeader === 'authorization')
      ? protocol
      : undefined;
  return authHeader === 'authorization' ? protocol : undefined;
}

// Drop display metadata and discovery responses before crossing the installed Windows pipe.
export function providerInput(provider: ConfiguredModelProvider): SaveConfiguredModelProvider {
  const { revision, hasApiKey: _key, presetUnavailable: _missing, models, ...fields } = provider;
  return {
    ...fields,
    expectedRevision: revision,
    models: models.map(({ resolvedMetadata: _metadata, ...model }) => model),
  };
}

export function saveProvider(input: SaveConfiguredModelProvider) {
  if (new TextEncoder().encode(JSON.stringify(input)).length > 112 * 1024)
    throw new Error('too_large');
  return client.saveConfiguredModelProvider(input);
}

async function loadSettings() {
  const result = await readInferenceCatalog();
  if (result.legacy) return { ...result, presets: [], profiles: [], policies: [] };
  const [presets, profiles, policies] = await Promise.all([
    client.modelProviderPresets(),
    client.profiles(undefined, 'selection'),
    client.runtimeModelPolicies(),
  ]);
  return {
    ...result,
    presets,
    profiles: profiles.map((profile) => {
      const policy = policies.find((p) => p.profileId === profile.profileId);
      return policy
        ? {
            ...profile,
            externalProviderMode: policy.mode,
            externalProviderModeLocked: policy.lockedByHost,
          }
        : profile;
    }),
    policies,
  };
}

export function useModelScope(profileId?: string) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const invalidate = () => setRevision((n) => n + 1);
    window.addEventListener('hh-identity-changed', invalidate);
    window.addEventListener('hh-gateways-changed', invalidate);
    return () => {
      window.removeEventListener('hh-identity-changed', invalidate);
      window.removeEventListener('hh-gateways-changed', invalidate);
    };
  }, []);
  return JSON.stringify([desktopIdentity(), profileId, revision]);
}

export function useModelSettings(onChanged: () => void) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadSettings>>>();
  const [error, setError] = useState('');
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    setError('');
    try {
      const next = await loadSettings();
      if (id === request.current) setData(next);
    } catch (failure) {
      if (id === request.current) {
        setData(undefined);
        setError(modelFailure(failure));
      }
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => {
      request.current++;
    };
  }, [refresh]);
  async function changed() {
    onChanged();
    await refresh();
  }
  return { data, error, refresh, changed };
}
