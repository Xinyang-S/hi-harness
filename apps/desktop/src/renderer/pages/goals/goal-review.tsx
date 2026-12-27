import { useEffect, useState } from 'react';
import type { GoalReview, GoalSummary, Task } from '@hi-harness/contracts';
import { Button } from '@heroui/react/button';
import { ProgressBar } from '@heroui/react/progress-bar';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import { LoadingLabel } from '../../ui/loading.js';
import { GoalStatusChip } from './goal-status-chip.js';
import { formatDayDividerLabel, formatUpdateClock } from './goal-updates.js';
import { assigneeLabel, taskStatusLabel } from './task-status.js';
import './goal-review.css';

export type OpenGoalReview = (
  goal: GoalSummary,
  target: 'goal' | 'chat' | Pick<Task, 'taskId' | 'title'>,
) => void;

type ReviewedGoal = GoalSummary & { review: GoalReview };

function ReviewRow({
  goal,
  open,
  agentName,
}: {
  goal: ReviewedGoal;
  open: OpenGoalReview;
  agentName: string;
}) {
  const { nextTask, latestProgress, completed, total } = goal.review;
  const count = t('desktop.goal.reviewCount', { completed, total });
  return (
    <li>
      <header>
        <GoalStatusChip state={goal.state} />
        <button type="button" className="goal-review-title" onClick={() => open(goal, 'goal')}>
          {goal.title}
        </button>
        <button
          type="button"
          className="goal-review-chat"
          onClick={() => open(goal, 'chat')}
          aria-label={t('desktop.goal.reviewChat', { goal: goal.title })}
        >
          {t('desktop.goal.conversation')}
        </button>
      </header>
      {total > 0 ? (
        <div className="goal-review-count">
          <ProgressBar size="sm" value={completed} maxValue={total} aria-label={count}>
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
          {count}
        </div>
      ) : (
        <p>{t('desktop.task.empty')}</p>
      )}
      {latestProgress && (
        <p className="goal-review-update" title={latestProgress.summary}>
          <time dateTime={latestProgress.recordedAt}>
            {formatDayDividerLabel(new Date(latestProgress.recordedAt))}{' '}
            {formatUpdateClock(latestProgress.recordedAt)}
          </time>
          {latestProgress.summary}
        </p>
      )}
      {nextTask && (
        <button
          type="button"
          className="goal-review-next"
          onClick={() => open(goal, { taskId: nextTask.taskId, title: nextTask.title })}
        >
          <span>
            {nextTask.state === 'awaiting_confirmation'
              ? taskStatusLabel(nextTask.state)
              : assigneeLabel(nextTask.worker, agentName)}
          </span>
          {nextTask.title}
        </button>
      )}
      {!nextTask && total > completed && <p>{t('desktop.goal.reviewNoNext')}</p>}
    </li>
  );
}

export function GoalReviewDialog({
  onClose,
  onOpen,
  agentName,
}: {
  onClose(): void;
  onOpen: OpenGoalReview;
  agentName: string;
}) {
  const [items, setItems] = useState<readonly ReviewedGoal[]>([]);
  const [next, setNext] = useState<string>();
  const [request, setRequest] = useState<{ cursor?: string }>({});
  const [status, setStatus] = useState<'loading' | 'failed' | 'unsupported' | 'ready'>('loading');
  // Only fetch while the dialog is mounted. A refresh always starts a fresh first page.
  useEffect(() => {
    let live = true;
    setStatus('loading');
    void client
      .goalReview(request.cursor)
      .then((page) => {
        if (!live) return;
        const reviewed = page.items.filter((goal): goal is ReviewedGoal => Boolean(goal.review));
        if (page.view !== 'review' || reviewed.length !== page.items.length) {
          setItems([]);
          setStatus('unsupported');
          return;
        }
        if (page.nextCursor && page.nextCursor === request.cursor)
          throw new Error('Invalid review cursor');
        setItems((current) => (request.cursor ? [...current, ...reviewed] : reviewed));
        setNext(page.nextCursor);
        setStatus('ready');
      })
      .catch(() => {
        if (live) setStatus('failed');
      });
    return () => {
      live = false;
    };
  }, [request]);
  function open(goal: GoalSummary, target: Parameters<OpenGoalReview>[1]) {
    onClose();
    onOpen(goal, target);
  }
  return (
    <Drawer
      title={t('desktop.goal.reviewTitle')}
      className="prd-dialog goal-review"
      placement="center"
      onClose={onClose}
      actions={
        <Button
          variant="ghost"
          size="sm"
          isDisabled={status === 'loading'}
          onPress={() => setRequest({})}
        >
          {t('settings.App.refresh')}
        </Button>
      }
    >
      <div className="goal-review-body" aria-busy={status === 'loading'}>
        {items.length > 0 && (
          <ul role="list">
            {items.map((goal) => (
              <ReviewRow key={goal.goalId} goal={goal} open={open} agentName={agentName} />
            ))}
          </ul>
        )}
        {status === 'loading' && (
          <p role="status">
            <LoadingLabel>{t('desktop.goal.loading')}</LoadingLabel>
          </p>
        )}
        {status === 'unsupported' && <p role="status">{t('desktop.goal.reviewUnsupported')}</p>}
        {status === 'failed' && (
          <div role="alert">
            {t('desktop.goal.reviewFailed')}
            <Button variant="secondary" size="sm" onPress={() => setRequest({ ...request })}>
              {t('desktop.task.timelineRetry')}
            </Button>
          </div>
        )}
        {status === 'ready' && !items.length && (
          <p role="status">{t('desktop.goal.reviewEmpty')}</p>
        )}
        {status === 'ready' && next && (
          <Button variant="secondary" onPress={() => setRequest({ cursor: next })}>
            {t('settings.refinement.loadMore')}
          </Button>
        )}
      </div>
    </Drawer>
  );
}
