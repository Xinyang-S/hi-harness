import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@heroui/react/button';
import type { Task, GoalBlocker, GoalBlockerReport } from '@hi-harness/contracts';
import { t, desktopLanguage } from '../../i18n/locale.js';
import { client } from '../../host/chat-client.js';
import { desktopIdentity } from '../../host/account-client.js';
import { Drawer, Icon } from '../../ui/components.js';
import { LoadingLabel } from '../../ui/loading.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { assigneeLabel, taskStatusLabel } from './task-status.js';
import './goal-blockers.css';

function BlockerInfo({ item, agentName }: { item: GoalBlocker; agentName: string }) {
  return (
    <span className="goal-blocker-info">
      <strong>{item.title}</strong>
      <span>
        {taskStatusLabel(item.state)} · {assigneeLabel(item.worker, agentName)}
        {item.dueAt && (
          <>
            {' '}
            ·{' '}
            <time dateTime={item.dueAt}>
              {t('desktop.blockers.due', {
                date: new Date(item.dueAt).toLocaleString(desktopLanguage(), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }),
              })}
            </time>
          </>
        )}
      </span>
    </span>
  );
}

export function GoalBlockers({
  goalId,
  agentName,
  onOpen,
  onClose,
}: {
  goalId: string;
  agentName: string;
  onOpen(task: Task): void;
  onClose(): void;
}) {
  const [report, setReport] = useState<GoalBlockerReport>();
  const [trail, setTrail] = useState<GoalBlocker[]>([]);
  const [reload, setReload] = useState(0);
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [changed, setChanged] = useState(false);
  const version = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  const selected = trail.at(-1);
  const items = report?.status === 'ready' ? report.items : [];
  const roots = items.filter((item) => !item.blockedBy.length && item.affectedCount);
  const parents = selected ? items.filter((item) => selected.blockedBy.includes(item.taskId)) : [];
  const children = selected ? items.filter((item) => item.blockedBy.includes(selected.taskId)) : [];
  useLayoutEffect(() => {
    body.current?.scrollTo(0, 0);
    if (body.current && report) body.current.focus({ preventScroll: true });
  }, [selected, report]);
  useEffect(() => {
    const request = ++version.current;
    const identity = desktopIdentity();
    const current = () => request === version.current && identity === desktopIdentity();
    void client.goalBlockers(goalId).then(
      (value) => {
        if (!current()) return;
        if (value.goalId !== goalId) setFailed(true);
        else setReport(value);
      },
      () => {
        if (current()) setFailed(true);
      },
    );
    return () => {
      version.current++;
    };
  }, [goalId, reload]);

  function refresh() {
    version.current++;
    setTrail([]);
    setReport(undefined);
    setOpening(false);
    setChanged(false);
    setFailed(false);
    setReload(reload + 1);
  }
  async function openTask(item: GoalBlocker) {
    if (opening) return;
    const request = ++version.current;
    const identity = desktopIdentity();
    const current = () => request === version.current && identity === desktopIdentity();
    setOpening(true);
    try {
      const task = await client.task(item.taskId);
      if (!current()) return;
      if (
        task.goalId !== goalId ||
        task.taskId !== item.taskId ||
        task.revision !== item.revision
      ) {
        setChanged(true);
        return;
      }
      onOpen(task);
    } catch {
      if (current()) setChanged(true);
    } finally {
      if (current()) setOpening(false);
    }
  }
  function navigate(path: GoalBlocker[]) {
    version.current++;
    setChanged(false);
    setOpening(false);
    setTrail(path);
  }
  function list(title: string, rows: GoalBlocker[]) {
    if (!rows.length) return null;
    return (
      <section>
        <h3>{title}</h3>
        <ul>
          {rows.map((item) => (
            <li key={item.taskId}>
              <button
                type="button"
                onClick={() => {
                  const index = trail.findIndex((step) => step.taskId === item.taskId);
                  navigate(index < 0 ? [...trail, item] : trail.slice(0, index + 1));
                }}
              >
                <span>
                  <BlockerInfo item={item} agentName={agentName} />
                  {!selected && (
                    <span className="goal-blocker-impact">
                      {t('desktop.blockers.impact', {
                        sole: item.soleCount,
                        total: item.affectedCount,
                      })}
                    </span>
                  )}
                </span>
                <Icon name="chevron" />
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return (
    <Drawer
      title={t('desktop.blockers.title')}
      placement="center"
      className="prd-dialog goal-blockers"
      onClose={() => {
        version.current++;
        onClose();
      }}
      {...(selected ? { onBack: () => navigate(trail.slice(0, -1)) } : {})}
      actions={
        <Button
          size="sm"
          type="button"
          variant="ghost"
          isDisabled={!failed && !report}
          onPress={refresh}
        >
          {t('desktop.items.reload')}
        </Button>
      }
    >
      <div className="goal-blocker-body" ref={body} tabIndex={-1}>
        {failed ? (
          <p role="alert">{t('desktop.blockers.failed')}</p>
        ) : !report ? (
          <LoadingLabel>{t('settings.App.loading')}</LoadingLabel>
        ) : report.status === 'too_large' ? (
          <p>{t('desktop.blockers.large', { limit: report.limit })}</p>
        ) : !selected ? (
          <>
            <p role="status">
              {report.blockedCount
                ? t('desktop.blockers.summary', { count: report.blockedCount })
                : t('desktop.blockers.empty')}
            </p>
            {list(
              t('desktop.blockers.yours'),
              roots.filter(
                (item) =>
                  item.state !== 'closed' &&
                  (item.worker === 'human' || item.state === 'awaiting_confirmation'),
              ),
            )}
            {list(
              t('desktop.blockers.delegated', { name: agentName }),
              roots.filter(
                (item) =>
                  item.state !== 'closed' &&
                  item.worker === 'agent' &&
                  item.state !== 'awaiting_confirmation',
              ),
            )}
            {list(
              t('desktop.blockers.closed'),
              roots.filter((item) => item.state === 'closed'),
            )}
          </>
        ) : (
          <>
            <BlockerInfo item={selected} agentName={agentName} />
            {selected.state === 'closed' && <p>{t('desktop.blockers.closedHint')}</p>}
            <Button
              variant="secondary"
              type="button"
              size="sm"
              isDisabled={opening || changed}
              onPress={() => void openTask(selected)}
            >
              {t(opening ? 'settings.App.loading' : 'desktop.blockers.open')}
            </Button>
            {changed && (
              <FeedbackToast tone="danger">{t('desktop.blockers.changed')}</FeedbackToast>
            )}
            {list(t('desktop.blockers.prerequisites'), parents)}
            {list(
              t('desktop.blockers.sole'),
              children.filter((item) => item.blockedBy.length === 1),
            )}
            {list(
              t('desktop.blockers.shared'),
              children.filter((item) => item.blockedBy.length > 1),
            )}
          </>
        )}
      </div>
    </Drawer>
  );
}
