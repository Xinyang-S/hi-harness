import { useEffect, useState } from 'react';
import type { ChatProfile, RuntimeModelPolicy } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { UiSwitch } from '../../ui/ui-switch.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { SettingsFieldGroup } from '../settings/settings-field-group.js';
import { runtimeLabel } from './model-picker-rail.js';
import { modelFailure } from './use-model-settings.js';

function PolicyRow({
  profile,
  policy,
  onChanged,
}: {
  profile: ChatProfile;
  policy: RuntimeModelPolicy;
  onChanged(): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [empty, setEmpty] = useState(false);
  const native = policy.mode === 'native-only';
  const title = runtimeLabel(profile.kind) + ' · ' + profile.profileId;
  useEffect(() => {
    let active = true;
    setEmpty(false);
    if (native && profile.availability === 'ready')
      void client.models(profile.profileId).then(
        (models) => {
          if (active) setEmpty(!models.some((m) => m.source === 'native' && m.available !== false));
        },
        () => {
          if (active) setError(t('desktop.chat.modelListUnavailable'));
        },
      );
    return () => {
      active = false;
    };
  }, [native, profile.profileId, profile.availability]);
  return (
    <div className="provider-line">
      <div>
        <strong>{title}</strong>
        <p>{t('providers.nativeOnly')}</p>
        {policy.lockedByHost && <p>{t('providers.locked')}</p>}
        {native && empty && <p role="status">{t('providers.noNative')}</p>}
        {error && <FeedbackToast tone="danger">{error}</FeedbackToast>}
      </div>
      <UiSwitch
        aria-label={title + ' · ' + t('providers.nativeOnly')}
        checked={native}
        disabled={busy || policy.lockedByHost}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await client.saveRuntimeModelPolicy({
              profileId: profile.profileId,
              mode: native ? 'coexist' : 'native-only',
              expectedRevision: policy.revision || null,
            });
            await onChanged();
          } catch (failure) {
            setError(modelFailure(failure));
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

export function RuntimePolicySettings({
  profiles,
  policies,
  grouped = false,
  onChanged,
}: {
  profiles: readonly ChatProfile[];
  policies: readonly RuntimeModelPolicy[];
  grouped?: boolean;
  onChanged(): Promise<void>;
}) {
  const rows = profiles.flatMap((profile) => {
    const policy = policies.find((item) => item.profileId === profile.profileId);
    return policy && profile.modelProtocols?.length
      ? [
          <PolicyRow
            key={profile.profileId}
            profile={profile}
            policy={policy}
            onChanged={onChanged}
          />,
        ]
      : [];
  });
  if (!rows.length) return null;
  if (grouped) {
    return (
      <SettingsFieldGroup
        title={t('providers.policy')}
        description={t('providers.coexist')}
        cardClassName="settings-form-group provider-settings-card"
        headingInside
      >
        {rows}
      </SettingsFieldGroup>
    );
  }
  return (
    <section className="provider-section">
      <h3>{t('providers.policy')}</h3>
      <p>{t('providers.coexist')}</p>
      {rows}
    </section>
  );
}
