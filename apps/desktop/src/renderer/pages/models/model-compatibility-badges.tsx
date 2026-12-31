import type {
  ChatProfile,
  ModelProviderEndpoint,
  ResolvedModelMetadata,
  RuntimeModelProtocol,
} from '@hi-harness/contracts';
import { t } from '../../i18n/locale.js';
import { runtimeLabel } from './model-picker-rail.js';
import { driverProtocol } from './use-model-settings.js';

export const protocolNames = {
  responses: 'OpenAI Responses',
  'chat-completions': 'OpenAI Chat Completions',
  'anthropic-messages': 'Anthropic Messages',
  gemini: 'Gemini',
} satisfies Record<RuntimeModelProtocol, string>;
export const allProtocols = Object.keys(protocolNames) as RuntimeModelProtocol[];

export function capacity(value?: number) {
  if (!value) return t('providers.unknown');
  return value % 1000 === 0 ? value / 1000 + 'K' : String(value);
}

export function ModelCompatibilityBadges({
  endpoints,
  metadata,
  profiles,
}: {
  endpoints: readonly ModelProviderEndpoint[];
  metadata?: ResolvedModelMetadata | undefined;
  profiles: readonly ChatProfile[];
}) {
  return (
    <div className="provider-badges">
      {(['contextWindow', 'maxInputTokens', 'maxOutputTokens'] as const).map((field) => {
        const source = metadata?.sources[field];
        if (field !== 'contextWindow' && !metadata?.[field]) return null;
        return (
          <span key={field} title={t(`providers.${field}`)}>
            {field !== 'contextWindow' && t(`providers.${field}`) + ' '}
            {capacity(metadata?.[field])}
            {metadata?.[field] &&
              source &&
              source !== 'unknown' &&
              ' · ' + t(`providers.${source}`)}
          </span>
        );
      })}
      {endpoints.map((endpoint) => (
        <span key={endpoint.protocol}>{protocolNames[endpoint.protocol]}</span>
      ))}
      <small>{t('providers.compatible')}</small>
      {profiles.map((profile) => {
        const native = profile.externalProviderMode === 'native-only';
        const supported = endpoints.map((endpoint) => driverProtocol(endpoint, profile.kind));
        const compatible = !native && profile.modelProtocols?.some((p) => supported.includes(p));
        return (
          <span key={profile.profileId} title={profile.profileId} data-compatible={!!compatible}>
            {runtimeLabel(profile.kind)}
            {!compatible && ' · ' + t(native ? 'providers.native' : 'providers.unsupported')}
          </span>
        );
      })}
    </div>
  );
}
