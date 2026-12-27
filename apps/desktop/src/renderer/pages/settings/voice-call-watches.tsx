import { useState } from 'react';
import { Button } from '@heroui/react/button';
import type { Page, SavedVoiceCallWatch } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { SettingsFieldGroup } from './settings-field-group.js';
import { SettingsFormDialog } from './settings-form-dialog.js';

function WatchDetails({ watch }: { watch: SavedVoiceCallWatch }) {
  return (
    <div className="voice-call-history-copy voice-call-watch">
      <span className="voice-call-history-title">
        {watch.scope === 'run'
          ? t('settings.voiceCall.watch.run', { minutes: watch.delayMinutes })
          : t('settings.voiceCall.watch.conversation', { minutes: watch.delayMinutes })}
      </span>
      <div className="voice-call-history-meta">
        <span>
          {t('settings.voiceCall.watch.chatId')} <bdi>{watch.conversationId}</bdi>
        </span>
        {watch.runId && (
          <span>
            {t('settings.voiceCall.watch.runId')} <bdi>{watch.runId}</bdi>
          </span>
        )}
      </div>
      <span className="voice-call-history-meta">
        {t('settings.voiceCall.watch.changed', {
          date: new Date(watch.updatedAt).toLocaleString(),
        })}
      </span>
    </div>
  );
}

export function VoiceCallWatches({
  enabled,
  busy,
  refreshRecords,
}: {
  enabled: boolean;
  busy: boolean;
  refreshRecords(): Promise<void>;
}) {
  const [page, setPage] = useState<Page<SavedVoiceCallWatch>>();
  const [selected, setSelected] = useState<SavedVoiceCallWatch>();
  const [loading, setLoading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<{ tone: 'default' | 'danger'; text: string }>();
  const blocked = busy || loading || removing;

  async function load(cursor?: string) {
    setLoading(true);
    setFailed(false);
    try {
      const next = await client.voiceCallWatches(cursor);
      setPage((previous) =>
        cursor && previous ? { ...next, items: [...previous.items, ...next.items] } : next,
      );
    } catch {
      // Never keep a stale selection actionable after a failed refresh.
      setPage(undefined);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  async function remove() {
    if (!selected || blocked) return;
    setRemoving(true);
    try {
      const { cancelledCalls } = await client.removeVoiceCallWatch(selected);
      setResult({
        tone: 'default',
        text: t('settings.voiceCall.watch.removed', { count: cancelledCalls }),
      });
    } catch {
      setResult({ tone: 'danger', text: t('settings.voiceCall.watch.unconfirmed') });
    } finally {
      setSelected(undefined);
      setRemoving(false);
      void load();
      void refreshRecords();
    }
  }

  return (
    <SettingsFieldGroup
      title={t('settings.voiceCall.watch.title')}
      description={
        enabled ? t('settings.voiceCall.watch.hint') : t('settings.voiceCall.watch.inactive')
      }
      cardClassName="settings-form-group settings-rows-card"
      actions={
        <Button size="sm" variant="ghost" isDisabled={blocked} onPress={() => void load()}>
          {page || failed ? t('settings.voiceCall.refresh') : t('settings.voiceCall.watch.review')}
        </Button>
      }
    >
      {loading && (
        <div className="voice-call-history-empty">
          <LoadingLabel>{t('settings.memory.loading')}</LoadingLabel>
        </div>
      )}
      {failed && (
        <div role="alert" className="voice-call-history-empty">
          {t('settings.voiceCall.watch.failed')}
        </div>
      )}
      {page &&
        (page.items.length === 0 ? (
          <div className="voice-call-history-empty">{t('settings.voiceCall.watch.empty')}</div>
        ) : (
          <div className="voice-call-history-list">
            {page.items.map((watch) => (
              <div key={watch.watchId} className="voice-call-history-row">
                <WatchDetails watch={watch} />
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={blocked}
                  onPress={() => setSelected(watch)}
                >
                  {t('settings.voiceCall.watch.remove')}
                </Button>
              </div>
            ))}
            {page.nextCursor && (
              <div className="voice-call-history-row">
                <Button
                  size="sm"
                  variant="ghost"
                  isDisabled={blocked}
                  onPress={() => void load(page.nextCursor)}
                >
                  {t('settings.voiceCall.watch.more')}
                </Button>
              </div>
            )}
          </div>
        ))}
      {selected && (
        <SettingsFormDialog
          title={t('settings.voiceCall.watch.confirm')}
          description={t('settings.voiceCall.watch.effect')}
          submitLabel={t('settings.voiceCall.watch.remove')}
          submitVariant="danger"
          busy={removing}
          submitDisabled={blocked}
          onClose={() => setSelected(undefined)}
          onSubmit={remove}
        >
          <WatchDetails watch={selected} />
        </SettingsFormDialog>
      )}
      {result && (
        <FeedbackToast tone={result.tone} event={result}>
          {result.text}
        </FeedbackToast>
      )}
    </SettingsFieldGroup>
  );
}
