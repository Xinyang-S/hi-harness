import { useRef, useState } from 'react';
import { Button } from '@heroui/react/button';
import type { ChannelSendReview, SendDecision } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { Icon } from '../../ui/components.js';
import { LoadingLabel } from '../../ui/loading.js';
import './send-reviews.css';

function sourceLabel({ kind }: ChannelSendReview['source']) {
  switch (kind) {
    case 'event':
      return t('settings.sendReviews.event');
    case 'platform':
      return t('settings.sendReviews.platform');
    case 'session':
      return t('settings.sendReviews.session');
    default:
      return t('settings.sendReviews.unknownSource');
  }
}

export function SendReviews({ connectionId }: { connectionId: string }) {
  const [rows, setRows] = useState<ChannelSendReview[]>();
  const [confirm, setConfirm] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const locked = useRef(false);
  const panel = useRef<HTMLDetailsElement>(null);
  async function update(decision?: SendDecision) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setFailed(false);
    setConfirm(undefined);
    try {
      const result = await client.sendReviews(connectionId, decision);
      setRows(panel.current?.open ? result : undefined);
    } catch {
      // A network error can follow a successful send. Require a fresh read.
      setRows(undefined);
      setFailed(true);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return (
    <details
      ref={panel}
      className="settings-form-group feishu-detail-group send-reviews"
      onToggle={(event) => {
        if (event.currentTarget.open) void update();
        else {
          setRows(undefined);
          setConfirm(undefined);
        }
      }}
    >
      <summary>
        {t('settings.sendReviews.heading')}
        <Icon name="chevron" />
      </summary>
      <p>{t('settings.sendReviews.why')}</p>
      <div className="send-review-actions">
        <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => void update()}>
          {t('settings.sendReviews.refresh')}
        </Button>
        <span role="status">
          {busy ? (
            <LoadingLabel>{t('desktop.action.loading')}</LoadingLabel>
          ) : failed ? (
            t('settings.sendReviews.error')
          ) : (
            rows?.length === 0 && t('settings.sendReviews.empty')
          )}
        </span>
      </div>
      {rows?.map((row) => (
        <article key={row.id} className="send-review">
          <dl>
            <dt>{t('settings.sendReviews.from')}</dt>
            <dd>
              <bdi>{row.account}</bdi>
            </dd>
            <dt>{t('settings.sendReviews.target')}</dt>
            <dd>
              <bdi>{row.target}</bdi>
            </dd>
            <dt>{t('settings.sendReviews.source')}</dt>
            <dd>
              {sourceLabel(row.source)}
              {row.source.sourceId && (
                <>
                  {' '}
                  · <bdi>{row.source.sourceId}</bdi>
                </>
              )}
              {row.source.runId && (
                <>
                  {' '}
                  · <bdi>{row.source.runId}</bdi>
                </>
              )}
            </dd>
          </dl>
          {row.state === 'pending' ? (
            <>
              <time dateTime={row.expiresAt}>
                {t('settings.sendReviews.expires', {
                  when: new Date(row.expiresAt).toLocaleString(desktopLanguage()),
                })}
              </time>
              <pre dir="auto">{row.text}</pre>
              {confirm === row.id ? (
                <>
                  <p>{t('settings.sendReviews.intent', { target: row.target })}</p>
                  <div className="send-review-actions">
                    <Button size="sm" variant="secondary" onPress={() => setConfirm(undefined)}>
                      {t('settings.connections.cancel')}
                    </Button>
                    <Button
                      size="sm"
                      isDisabled={busy}
                      onPress={() => void update({ id: row.id, action: 'send' })}
                    >
                      {t('settings.sendReviews.approve')}
                    </Button>
                  </div>
                </>
              ) : (
                <div className="send-review-actions">
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={busy}
                    onPress={() => void update({ id: row.id, action: 'dismiss' })}
                  >
                    {t('settings.sendReviews.dismiss')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={busy}
                    onPress={() => setConfirm(row.id)}
                  >
                    {t('settings.sendReviews.check')}
                  </Button>
                </div>
              )}
            </>
          ) : (
            <p role="status" data-state={row.state}>
              {t(`settings.sendReviews.${row.state}`)}
            </p>
          )}
        </article>
      ))}
    </details>
  );
}
