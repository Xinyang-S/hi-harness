import { FeedbackToast } from '../../ui/result-toast.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { useEffect, useState } from 'react';
import type { ComputerUseAppGrant } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { SettingsFormCopy, SettingsFormRow } from './settings-form-row.js';

export function ComputerUseAccessPanel() {
  const [grants, setGrants] = useState<ComputerUseAppGrant[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [revoking, setRevoking] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (revoking) return;
    let active = true;
    let timer: number | undefined;
    void client
      .computerUseApps()
      .then((items) => {
        if (active) {
          setGrants(items);
          setLoaded(true);
          let next = Infinity;
          for (const item of items)
            if (item.remainingMs !== undefined) next = Math.min(next, item.remainingMs);
          if (Number.isFinite(next))
            timer = window.setTimeout(() => refresh((n) => n + 1), Math.max(250, next));
        }
      })
      .catch(() => {
        if (active) setError(t('settings.computerUseAccess.couldNotLoadAppPermissions'));
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [revision, revoking]);
  async function revoke(id: string) {
    if (revoking) return;
    setRevoking(id);
    setError('');
    try {
      await client.revokeComputerUseApp(id);
      setGrants((items) => items.filter((item) => item.id !== id));
    } catch {
      setError(t('settings.computerUseAccess.revocationUnconfirmed'));
    } finally {
      setRevoking('');
    }
  }
  return (
    <SettingsFormRow
      label={t('settings.computerUseAccess.computerUseAppPermissions')}
      description={
        loaded &&
        t(
          grants.length
            ? 'settings.computerUseAccess.theseAppsAreAlwaysAllowed'
            : 'settings.computerUseAccess.noPersistentPermissionsSelectAlways',
        )
      }
      action={
        loaded && (
          <span className="settings-list-status" role="status">
            {grants.length
              ? t('settings.computerUseAccess.allowedCount', { count: grants.length })
              : t('settings.computerUseAccess.noneAllowed')}
          </span>
        )
      }
    >
      {!loaded && !error && <LoadingLabel>{t('settings.computerUseAccess.loading')}</LoadingLabel>}
      {error && <FeedbackToast tone="danger">{error}</FeedbackToast>}
      {grants.length > 0 && (
        <ul className="local-access-grants">
          {grants.map((grant) => (
            <li key={grant.id}>
              <SettingsFormCopy
                className="settings-list-copy"
                label={grant.appName}
                description={
                  <>
                    {t('settings.computerUseAccess.runtime', { profile: grant.profileId })} ·{' '}
                    {grant.expiresAt ? (
                      <time dateTime={grant.expiresAt}>
                        {t('settings.computerUseAccess.until', {
                          time: new Date(grant.expiresAt).toLocaleString(desktopLanguage(), {
                            dateStyle: 'short',
                            timeStyle: 'medium',
                          }),
                        })}
                      </time>
                    ) : (
                      t('settings.computerUseAccess.permanent')
                    )}
                  </>
                }
              />
              <button
                type="button"
                className="settings-row-action"
                aria-label={t('settings.computerUseAccess.revokeApp', { app: grant.appName })}
                disabled={Boolean(revoking)}
                onClick={() => void revoke(grant.id)}
              >
                {revoking === grant.id ? (
                  <LoadingLabel>{t('settings.computerUseAccess.revoking')}</LoadingLabel>
                ) : (
                  t('settings.computerUseAccess.revokeAccess')
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </SettingsFormRow>
  );
}
