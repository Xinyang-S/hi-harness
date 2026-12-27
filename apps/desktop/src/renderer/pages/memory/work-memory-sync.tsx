import { useEffect, useRef, useState } from 'react';
import type { WorkMemoryCommand, WorkMemoryRule, WorkMemoryView } from '@hi-harness/contracts';
import { Button } from '@heroui/react/button';
import { Checkbox } from '@heroui/react/checkbox';
import { desktopIdentity } from '../../host/account-client.js';
import { client } from '../../host/chat-client.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { WorkMemoryPicker } from './work-memory-picker.js';
import './work-memory-sync.css';

export function WorkMemoryPanel() {
  const [owner] = useState(desktopIdentity);
  const [view, setView] = useState<WorkMemoryView>();
  const [choosing, setChoosing] = useState(false);
  const [includeExisting, setIncludeExisting] = useState(false);
  const [revoke, setRevoke] = useState<WorkMemoryRule>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [changed, setChanged] = useState(false);
  const generation = useRef(0);
  async function run(input: WorkMemoryCommand) {
    if (desktopIdentity() !== owner || changed) return;
    const request = ++generation.current;
    const current = () => generation.current === request && desktopIdentity() === owner;
    setBusy(true);
    setError(false);
    try {
      const result = await client.workMemorySync(input);
      if (!current()) return;
      setView(result);
      setIncludeExisting(false);
      setChoosing(false);
      setRevoke(undefined);
    } catch {
      if (current()) setError(true);
    } finally {
      if (current()) setBusy(false);
    }
  }
  const refresh = () => void run({ action: 'list' });
  useEffect(() => {
    const reset = () => {
      generation.current++;
      setChanged(true);
      setView(undefined);
      setRevoke(undefined);
    };
    window.addEventListener('hh-identity-changed', reset);
    refresh();
    return () => {
      generation.current++;
      window.removeEventListener('hh-identity-changed', reset);
    };
  }, []);
  if (changed) return <p role="status">{t('desktop.workMemory.account')}</p>;
  const review = view?.review;
  return (
    <div className="work-sync" aria-busy={busy}>
      <p>{t('desktop.workMemory.explain')}</p>
      {error && <p role="alert">{t('desktop.workMemory.error')}</p>}
      {busy && <p role="status">{t('desktop.workMemory.loading')}</p>}
      <div className="work-sync-actions">
        <Button type="button" size="sm" variant="secondary" isDisabled={busy} onPress={refresh}>
          {t(
            choosing || review || revoke ? 'desktop.workMemory.back' : 'desktop.workMemory.refresh',
          )}
        </Button>
        {view &&
          !choosing &&
          !review &&
          !revoke &&
          view.sources.length > 0 &&
          view.rules.length < 8 && (
            <Button type="button" size="sm" onPress={() => setChoosing(true)} isDisabled={busy}>
              {t('desktop.workMemory.add')}
            </Button>
          )}
      </div>
      {view &&
        (choosing ? (
          <WorkMemoryPicker
            view={view}
            owner={owner}
            busy={busy}
            onReview={(sourceId, threadId) => void run({ action: 'preview', sourceId, threadId })}
          />
        ) : review ? (
          <section className="work-sync-review">
            <h3>{review.title}</h3>
            <p>
              {review.sourceId} · {review.threadId}
            </p>
            <p>{t('desktop.workMemory.scope', { count: review.userMessages })}</p>
            <p>{t('desktop.workMemory.privacy')}</p>
            <Checkbox isSelected={includeExisting} onChange={setIncludeExisting} isDisabled={busy}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                {t('desktop.workMemory.existing')}
              </Checkbox.Content>
            </Checkbox>
            <div className="work-sync-actions">
              <Button
                type="button"
                size="sm"
                isDisabled={busy || error}
                onPress={() =>
                  void run({
                    action: 'enable',
                    sourceId: review.sourceId,
                    threadId: review.threadId,
                    review: review.review,
                    includeExisting,
                  })
                }
              >
                {t('desktop.workMemory.authorize')}
              </Button>
            </div>
          </section>
        ) : revoke ? (
          <section className="work-sync-review">
            <h3>{revoke.title}</h3>
            <p>
              {revoke.sourceId} · {revoke.threadId}
            </p>
            <p>{t('desktop.workMemory.revokeInfo')}</p>
            <Button
              type="button"
              size="sm"
              isDisabled={busy}
              onPress={() =>
                void run({ action: 'revoke', id: revoke.id, revision: revoke.revision })
              }
            >
              {t('desktop.workMemory.confirmRevoke')}
            </Button>
          </section>
        ) : (
          <>
            {!view.sources.length && <p>{t('desktop.workMemory.noSources')}</p>}
            {!view.rules.length && <p>{t('desktop.workMemory.empty')}</p>}
            {view.rules.map((rule) => {
              const command = (action: 'pause' | 'resume' | 'check') =>
                void run({ action, id: rule.id, revision: rule.revision });
              return (
                <section key={rule.id}>
                  <h3>{rule.title}</h3>
                  <p>
                    {rule.sourceId} · {rule.threadId}
                  </p>
                  <p>
                    {rule.paused && t('desktop.workMemory.paused') + ' · '}
                    {t(statusLabels[rule.status])}
                  </p>
                  <p>
                    {t('desktop.workMemory.processed', { count: rule.processed })}
                    {rule.lastCheck &&
                      ' · ' +
                        t('desktop.workMemory.last', {
                          date: new Date(rule.lastCheck).toLocaleString(desktopLanguage()),
                        })}
                  </p>
                  <div className="work-sync-actions">
                    {rule.status !== 'changed' && (
                      <Button
                        type="button"
                        size="sm"
                        isDisabled={busy}
                        variant="secondary"
                        onPress={() => command(rule.paused ? 'resume' : 'pause')}
                      >
                        {t(rule.paused ? 'desktop.workMemory.resume' : 'desktop.workMemory.pause')}
                      </Button>
                    )}
                    {!rule.paused && (
                      <Button
                        type="button"
                        size="sm"
                        isDisabled={busy}
                        variant="secondary"
                        onPress={() => command('check')}
                      >
                        {t('desktop.workMemory.check')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      isDisabled={busy}
                      variant="secondary"
                      onPress={() => setRevoke(rule)}
                    >
                      {t('desktop.workMemory.revoke')}
                    </Button>
                  </div>
                </section>
              );
            })}
          </>
        ))}
    </div>
  );
}
const statusLabels = {
  waiting: 'desktop.workMemory.waiting',
  current: 'desktop.workMemory.current',
  catchingUp: 'desktop.workMemory.catchingUp',
  unavailable: 'desktop.workMemory.unavailable',
  changed: 'desktop.workMemory.changed',
  tooLarge: 'desktop.workMemory.tooLarge',
  failed: 'desktop.workMemory.failed',
} as const;
