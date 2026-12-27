import { useEffect, useRef, useState } from 'react';
import type {
  ChatProfile,
  RuntimeModelConfiguration,
  RuntimeModelProtocol,
} from '@hi-harness/contracts';
import { desktopIdentity } from '../../host/account-client.js';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { UiSelect } from '../../ui/ui-select.js';
import { harnessLabels } from '../harnesses/runtime-labels.js';
import { SettingsFormDialog } from '../settings/settings-form-dialog.js';
import { checkModelCatalog, protocolLabels, protocolSupport } from './model-availability.js';
import './model-availability.css';

type Directory = { profiles: ChatProfile[]; models: RuntimeModelConfiguration[] };
type Verdict = NonNullable<Awaited<ReturnType<typeof checkModelCatalog>>> | 'failed';

export function ModelAvailabilityDialog({ onClose }: { onClose(): void }) {
  const [revision, setRevision] = useState(0);
  const [directory, setDirectory] = useState<Directory | 'failed'>();
  const [selection, setSelection] = useState('');
  const [checks, setChecks] = useState(new Map<string, Verdict>());
  const [pending, setPending] = useState<string>();
  const [changed, setChanged] = useState(false);
  const generation = useRef(0);
  const [identity] = useState(desktopIdentity);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const stop = () => {
      generation.current++;
      close.current();
    };
    window.addEventListener('hh-identity-changed', stop);
    const id = ++generation.current;
    const current = () => generation.current === id && desktopIdentity() === identity;
    Promise.all([client.profiles(undefined, 'selection'), client.modelConfigurations()]).then(
      ([profiles, models]) => {
        if (!current()) return;
        setDirectory({ profiles, models });
        setSelection((value) =>
          value.startsWith('plan:') || models.some((model) => model.id === value)
            ? value
            : (models[0]?.id ?? 'plan:responses'),
        );
      },
      () => {
        if (current()) setDirectory('failed');
      },
    );
    return () => {
      generation.current++;
      window.removeEventListener('hh-identity-changed', stop);
    };
  }, [identity, revision]);

  const models = directory && directory !== 'failed' ? directory.models : [];
  const counts = new Map<string, number>();
  for (const model of models) counts.set(model.name, (counts.get(model.name) ?? 0) + 1);
  const profiles = directory && directory !== 'failed' ? directory.profiles : [];
  const chosen = models.find((model) => model.id === selection);
  const protocol: RuntimeModelProtocol =
    chosen?.protocol ?? (selection === 'plan:chat-completions' ? 'chat-completions' : 'responses');
  const label = protocolLabels[protocol];
  const supported = profiles.filter(
    (profile) => protocolSupport(profile, protocol) === 'supported',
  ).length;
  function clearChecks() {
    generation.current++;
    setChecks(new Map());
    setPending(undefined);
    setChanged(false);
  }
  async function check(profileId: string) {
    if (!chosen || pending || changed || desktopIdentity() !== identity) return;
    const id = ++generation.current;
    const current = () => generation.current === id && desktopIdentity() === identity;
    setPending(profileId);
    try {
      const verdict = await checkModelCatalog(client, profileId, chosen, current);
      if (!verdict || !current()) return;
      if (verdict === 'changed') {
        setChanged(true);
        setChecks(new Map());
      } else setChecks((previous) => new Map(previous).set(profileId, verdict));
    } catch {
      if (current()) setChecks((previous) => new Map(previous).set(profileId, 'failed'));
    } finally {
      if (current()) setPending(undefined);
    }
  }
  return (
    <SettingsFormDialog
      title={t('settings.compatibility.title')}
      className="model-availability"
      description={t('settings.compatibility.intro')}
      onClose={() => {
        generation.current++;
        onClose();
      }}
      headerActions={
        <button
          className="pill"
          type="button"
          disabled={!directory || !!pending}
          onClick={() => {
            clearChecks();
            setDirectory(undefined);
            setRevision((n) => n + 1);
          }}
        >
          {t('settings.compatibility.refresh')}
        </button>
      }
    >
      {!directory ? (
        <p role="status">{t('first.loading')}</p>
      ) : directory === 'failed' ? (
        <FeedbackToast blocking>{t('settings.compatibility.error')}</FeedbackToast>
      ) : !profiles.length ? (
        <p>{t('settings.compatibility.empty')}</p>
      ) : (
        <>
          <UiSelect
            label={t('settings.compatibility.choice')}
            value={selection}
            onChange={(value) => {
              clearChecks();
              setSelection(value);
            }}
            options={[
              ...models.map((item) => ({
                value: item.id,
                label:
                  counts.get(item.name) === 1 ? item.name : item.name + ' · ' + item.id.slice(0, 8),
                detail: item.model + ' · ' + protocolLabels[item.protocol],
              })),
              ...Object.entries(protocolLabels).map(([key, name]) => ({
                value: 'plan:' + key,
                label: t('settings.compatibility.plan', { protocol: name }),
              })),
            ]}
          />
          <div className="model-availability-summary">
            {chosen && (
              <p>
                <strong>{chosen.model}</strong> · {label}
              </p>
            )}
            <p>
              {t('settings.compatibility.summary', {
                count: supported,
                total: profiles.length,
                protocol: label,
              })}
            </p>
          </div>
          {changed && <FeedbackToast blocking>{t('settings.compatibility.changed')}</FeedbackToast>}
          <ul className="model-availability-list">
            {profiles.map((profile) => {
              const { profileId, kind } = profile;
              const support = protocolSupport(profile, protocol);
              const name = Object.hasOwn(harnessLabels, kind)
                ? harnessLabels[kind as keyof typeof harnessLabels]
                : kind;
              const result = checks.get(profileId);
              const checking = pending === profileId;
              const action = t(
                checking
                  ? 'settings.compatibility.checking'
                  : result
                    ? 'settings.compatibility.again'
                    : 'settings.compatibility.check',
              );
              const status = checking ? 'checking' : (result ?? support);
              return (
                <li key={profileId}>
                  <div>
                    <strong>{name}</strong> <span>{profileId}</span>
                    <p role="status" data-state={status}>
                      {t(`settings.compatibility.${status}`, { protocol: label })}
                      {support === 'other' && (
                        <>
                          {' '}
                          · {profile.modelProtocols?.map((p) => protocolLabels[p] ?? p).join(', ')}
                        </>
                      )}
                    </p>
                  </div>
                  {chosen && (support === 'supported' || support === 'unknown') && (
                    <button
                      className="pill"
                      type="button"
                      disabled={!!pending || changed}
                      aria-label={t('settings.compatibility.forProfile', {
                        action,
                        profile: profileId,
                      })}
                      onClick={() => void check(profileId)}
                    >
                      {action}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {chosen && (
            <p className="settings-form-description">{t('settings.compatibility.note')}</p>
          )}
        </>
      )}
    </SettingsFormDialog>
  );
}
