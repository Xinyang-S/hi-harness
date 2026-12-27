import { dataScopeKey, type Goal, type GoalSummary, type Task } from '@hi-harness/contracts';
import type { createChatClient } from '@hi-harness/client-sdk';
import { t } from '../../i18n/locale.js';
import type { MessageKey } from '../../i18n/locale-messages.js';

export type BriefClient = Pick<
  ReturnType<typeof createChatClient>,
  'goals' | 'tasks' | 'goal' | 'task'
>;
export type Brief = { goal: Goal; task: Task };
export type Intent = 'plan' | 'check';
export const briefLimit = 8000;

function usable(text: string) {
  return (
    Boolean(text.trim()) &&
    !/\.hh-attachments|[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/iu.test(
      text,
    )
  );
}

export function availableTask(task: Task, goalId: string) {
  return (
    task.goalId === goalId &&
    task.conversationId === null &&
    (task.state === 'open' || task.state === 'in_progress') &&
    !task.confirmation &&
    !task.blockedBy.length &&
    usable(task.title)
  );
}

// Re-read both records at selection and again before inserting the reviewed text.
// A dependency may change without incrementing the selected task revision.
export async function readBrief(
  client: BriefClient,
  scopeKey: string,
  goal: GoalSummary,
  task: Task,
): Promise<Brief | undefined> {
  const [current, latest] = await Promise.all([client.goal(goal.goalId), client.task(task.taskId)]);
  if (
    dataScopeKey(current.scope) !== scopeKey ||
    current.goalId !== goal.goalId ||
    current.state !== 'active' ||
    current.revision !== goal.revision ||
    current.title !== goal.title ||
    latest.taskId !== task.taskId ||
    latest.revision !== task.revision ||
    latest.title !== task.title ||
    latest.worker !== task.worker ||
    latest.state !== task.state ||
    !availableTask(latest, current.goalId)
  )
    return;
  return { goal: current, task: latest };
}

export function briefFields({ goal, task }: Brief) {
  const field = (id: string, label: MessageKey, text: string) => ({
    id,
    label,
    text,
    enabled: usable(text),
  });
  return [
    field('goal', 'desktop.goal.name', goal.title),
    field('description', 'desktop.task.description', task.description),
    ...(task.dueAt ? [field('due', 'desktop.task.deadlineLabel', task.dueAt)] : []),
    ...task.doneWhen.map((text, i) => field('done-' + i, 'desktop.task.criteria', text)),
    ...goal.rules.map((text, i) => field('rule-' + i, 'desktop.goal.rules', text)),
  ].filter((item) => item.text.trim());
}

export function briefText(source: Brief, intent: Intent, checked: ReadonlySet<string>) {
  const quote = (label: MessageKey, text: string) =>
    t(label) +
    '\n' +
    text
      .trim()
      .split(/\r\n?|\n/)
      .map((line) => '> ' + line)
      .join('\n');
  return [
    t(intent === 'plan' ? 'desktop.taskBrief.planText' : 'desktop.taskBrief.checkText'),
    quote('desktop.task.sheetName', source.task.title),
    ...briefFields(source)
      .filter((field) => field.enabled && checked.has(field.id))
      .map((field) => quote(field.label, field.text)),
  ].join('\n\n');
}
