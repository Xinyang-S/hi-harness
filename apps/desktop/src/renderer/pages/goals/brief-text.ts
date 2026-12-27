import type { Goal, GoalUpdateV2FeedPage, Page, Task } from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { orderedGoalTasks, taskStatusLabel } from './task-status.js';

type BriefSource = {
  goal(id: string): Promise<Pick<Goal, 'goalId' | 'state' | 'title'>>;
  tasks(id: string, cursor: undefined, limit: number): Promise<Page<Task>>;
  goalUpdatesFeedV2(query: {
    goalId: string;
    days: number;
    limit: number;
    timezone: string;
  }): Promise<GoalUpdateV2FeedPage>;
};

export type BriefRow = { key: string; title: string; detail: string; excerpt?: string };
export type BriefData = Awaited<ReturnType<typeof readBrief>>;
export type Days = 1 | 7 | 14;

function line(text: string) {
  return text.replace(/\s+/gu, ' ').trim();
}

export async function readBrief(source: BriefSource, goalId: string) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [goal, updates, tasks] = await Promise.all([
    source.goal(goalId),
    source.goalUpdatesFeedV2({ goalId, days: 14, limit: 100, timezone }),
    source.tasks(goalId, undefined, 100),
  ]);
  if (
    goal.goalId !== goalId ||
    updates.items.some((row) => row.goalId !== goalId) ||
    tasks.items.some((row) => row.goalId !== goalId)
  )
    throw Error('goal_mismatch');
  // Keep only fields the picker can actually display. Never read update bodies or attachments.
  return {
    title: line(goal.title),
    state: goal.state,
    asOf: new Date(),
    clipped: Boolean(updates.nextCursor || tasks.nextCursor),
    updates: updates.items.map(({ updateId, title, preview, publishedAt }) => ({
      key: 'update/' + updateId,
      title: line(title),
      excerpt: line(preview),
      publishedAt,
    })),
    tasks: orderedGoalTasks(tasks.items).map(
      ({ taskId, title, state, worker, dueAt, blockedBy }) => ({
        key: 'task/' + taskId,
        title: line(title),
        state,
        worker,
        dueAt,
        blocked: blockedBy.length,
      }),
    ),
  };
}

export function briefRows(data: BriefData, days: Days) {
  const instant = new Intl.DateTimeFormat(desktopLanguage(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'shortOffset',
  });
  const date = new Intl.DateTimeFormat(desktopLanguage(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  // Feed pages count distinct days with activity. A brief counts local calendar days, including gaps.
  const start = new Date(data.asOf);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - days + 1);
  const updates: BriefRow[] = data.updates
    .filter(
      ({ publishedAt }) =>
        Date.parse(publishedAt) >= +start && Date.parse(publishedAt) <= +data.asOf,
    )
    .map(({ key, title, excerpt, publishedAt }) => ({
      key,
      title,
      excerpt,
      detail: instant.format(new Date(publishedAt)),
    }));
  const tasks: BriefRow[] = data.tasks.map(({ key, title, state, worker, dueAt, blocked }) => ({
    key,
    title,
    detail: [
      taskStatusLabel(state),
      t(`desktop.brief.${worker}`),
      dueAt &&
        Number.isFinite(Date.parse(dueAt)) &&
        t('desktop.brief.due', { date: instant.format(new Date(dueAt)) }),
      blocked > 0 &&
        state !== 'done' &&
        state !== 'closed' &&
        t('desktop.brief.blocked', { count: blocked }),
    ]
      .filter(Boolean)
      .join(' · '),
  }));
  return {
    updates,
    tasks,
    header: data.title + ' · ' + t(`desktop.brief.${data.state}`),
    at: t('desktop.brief.at', { time: instant.format(data.asOf) }),
    period: t('desktop.brief.period', { start: date.format(start), end: date.format(data.asOf) }),
  };
}

export function prepareBrief(
  rows: ReturnType<typeof briefRows>,
  selected: ReadonlySet<string>,
  excerpts: boolean,
) {
  const lines = [rows.header, rows.at];
  for (const [items, heading] of [
    [rows.updates, rows.period],
    [rows.tasks, t('desktop.brief.tasks')],
  ] as const) {
    const choices = items.filter((item) => selected.has(item.key));
    if (!choices.length) continue;
    lines.push('', heading);
    for (const item of choices) {
      lines.push('- ' + item.title + ' · ' + item.detail);
      if (excerpts && item.excerpt && item.excerpt !== item.title) lines.push('  ' + item.excerpt);
    }
  }
  return lines.join('\n');
}
