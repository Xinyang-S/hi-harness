import type { SidechatHandoff, SidechatSummary } from '@hi-harness/contracts';
import { useState } from 'react';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { Icon, IconButton } from '../../ui/components.js';
import { SettingsFormDialog } from '../settings/settings-form-dialog.js';
import { sidechatDisplayTitle } from './chat-timeline.js';
import './sidechat-dispatches.css';

export interface Dispatch {
  session: SidechatSummary;
  handoff: SidechatHandoff;
  project: string | undefined;
}

const pageSize = 20;
const filters = ['all', 'attention', 'running', 'unreported'] as const;
type Filter = (typeof filters)[number];

function matches({ session, handoff }: Dispatch, filter: Filter) {
  if (filter === 'all') return true;
  if (filter === 'unreported') return handoff.status !== 'reported';
  return session.status === filter;
}

function priority({ session, handoff }: Dispatch) {
  if (session.status === 'attention') return 0;
  if (session.status === 'running') return 1;
  return handoff.status === 'reported' ? 3 : 2;
}

function handoffTime(handoff: SidechatHandoff) {
  if (handoff.status === 'reported') return handoff.reportedAt;
  if (handoff.status === 'received') return handoff.receivedAt;
}

function lastChange({ session, handoff }: Dispatch) {
  return Math.max(
    Date.parse(session.updatedAt ?? session.createdAt) || 0,
    Date.parse(handoffTime(handoff) ?? '') || 0,
  );
}

export function SidechatDispatches({
  dispatches,
  loading,
  failed,
  onRefresh,
  onOpen,
}: {
  dispatches: Dispatch[];
  loading: boolean;
  failed: boolean;
  onRefresh(): void;
  onOpen(session: SidechatSummary): void;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(pageSize);
  if (!anchor && !dispatches.length) return null;
  const title = t('desktop.dispatches.title');
  const counts = { all: dispatches.length, attention: 0, running: 0, unreported: 0 };
  for (const { session, handoff } of dispatches) {
    if (session.status === 'attention' || session.status === 'running') counts[session.status]++;
    if (handoff.status !== 'reported') counts.unreported++;
  }
  const trigger = (
    <button
      type="button"
      className="sidechat-dispatch-trigger"
      aria-haspopup="dialog"
      onClick={(event) => {
        setAnchor(event.currentTarget);
        setFilter('all');
        setLimit(pageSize);
        onRefresh();
      }}
    >
      <Icon name="checklist" />
      <span>{title}</span>
      {counts.attention > 0 ? (
        <span className="dispatch-attention">
          {t('desktop.dispatches.attention', { count: counts.attention })}
        </span>
      ) : (
        dispatches.length
      )}
      <Icon name="chevron" />
    </button>
  );
  if (!anchor) return trigger;
  const visible = dispatches
    .filter((item) => matches(item, filter))
    .sort((a, b) => priority(a) - priority(b) || lastChange(b) - lastChange(a));
  const activity = {
    attention: t('desktop.chat.needsAttention'),
    running: t('desktop.chat.inProgress'),
    review: t('desktop.task.completed'),
    done: t('desktop.dispatches.inactive'),
  };
  const handoffs = {
    pending: t('desktop.dispatches.pending'),
    received: t('desktop.dispatches.received'),
    reported: t('desktop.dispatches.reported'),
  };
  const filterNames = {
    all: t('desktop.chat.all'),
    attention: activity.attention,
    running: activity.running,
    unreported: t('desktop.dispatches.unreported'),
  };
  const date = new Intl.DateTimeFormat(desktopLanguage(), {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  function timestamp(iso?: string) {
    if (!iso) return null;
    const time = Date.parse(iso);
    return Number.isFinite(time) ? <time dateTime={iso}>{date.format(time)}</time> : null;
  }
  return (
    <>
      {trigger}
      <SettingsFormDialog
        className="sidechat-dispatch-dialog"
        title={title}
        description={t('desktop.dispatches.description')}
        returnFocusTo={anchor}
        headerActions={
          <IconButton
            icon="refresh"
            label={t('desktop.sidechats.refreshList')}
            onClick={onRefresh}
            disabled={loading}
          />
        }
        onClose={() => setAnchor(undefined)}
      >
        <div className="dispatch-filters" role="group" aria-label={t('desktop.dispatches.filter')}>
          {filters.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === filter}
              onClick={() => {
                setFilter(key);
                setLimit(pageSize);
              }}
            >
              {filterNames[key]} <span>{counts[key]}</span>
            </button>
          ))}
        </div>
        {failed && <p role="alert">{t('desktop.dispatches.loadFailed')}</p>}
        {loading && <p role="status">{t('settings.App.loadingSessions')}</p>}
        {!loading && !failed && !visible.length && (
          <p role="status">{t('desktop.dispatches.empty')}</p>
        )}
        {visible.length > 0 && (
          <div className="dispatch-results">
            <div className="dispatch-columns" aria-hidden="true">
              <span>{t('settings.App.sideChats')}</span>
              <span>{t('desktop.dispatches.latest')}</span>
              <span>{t('desktop.chat.mainChat')}</span>
            </div>
            {visible.slice(0, limit).map(({ session, handoff, project }) => {
              const meta = [session.sourceLabel ?? session.runtimeKind, project, session.branch]
                .filter(Boolean)
                .join(' · ');
              return (
                <button
                  key={session.conversationId}
                  className="dispatch-row"
                  type="button"
                  onClick={() => {
                    setAnchor(undefined);
                    onOpen(session);
                  }}
                >
                  <span>
                    <strong>{sidechatDisplayTitle(session.title)}</strong>
                    {meta && <small>{meta}</small>}
                  </span>
                  <span>
                    <small className="dispatch-column-label">
                      {t('desktop.dispatches.latest')}
                    </small>
                    <span
                      className={session.status === 'attention' ? 'dispatch-attention' : undefined}
                    >
                      {session.status ? activity[session.status] : t('setup.unknown')}
                    </span>
                    {timestamp(session.updatedAt)}
                  </span>
                  <span>
                    <small className="dispatch-column-label">{t('desktop.chat.mainChat')}</small>
                    {handoffs[handoff.status]}
                    {timestamp(handoffTime(handoff))}
                  </span>
                  <Icon name="chevron" />
                </button>
              );
            })}
          </div>
        )}
        {visible.length > limit && (
          <button
            type="button"
            className="button button--sm button--secondary"
            onClick={() => setLimit(limit + pageSize)}
          >
            {t('desktop.sidechats.showMore', { count: visible.length - limit })}
          </button>
        )}
      </SettingsFormDialog>
    </>
  );
}
