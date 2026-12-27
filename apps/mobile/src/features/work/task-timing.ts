import {
  resolveTaskTime,
  TaskTimeInputSchema,
  type Task,
  type TaskTimeInput,
} from '@hi-harness/contracts';
import type { TaskPatchInput } from '@hi-harness/client-sdk';
import type { ChatClientInstance } from '../../session/chat-coordinator';

export const timeFields = ['checkAt', 'dueAt'] as const;
export type TimeField = (typeof timeFields)[number];
export type TimeDraft = Record<TimeField, string>;
type TimePatch = Pick<TaskPatchInput, TimeField>;
interface TimingChange {
  patch: TimePatch;
  result: Pick<Task, TimeField>;
  checkAfterDue: boolean;
}

export function canEditTiming(task: Task): task is Task & { goalId: string } {
  return !!task.goalId && (task.state === 'open' || task.state === 'in_progress');
}

/** Wall-clock fields stay in the phone zone captured when the editor opened. */
export function taskClock(timezone: string) {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  function local(iso: string | null) {
    if (!iso) return '';
    const parts = format.formatToParts(new Date(iso));
    const part = (name: string) => parts.find((p) => p.type === name)!.value;
    const hour = part('hour');
    return (
      part('year') +
      '-' +
      part('month') +
      '-' +
      part('day') +
      ' ' +
      (hour === '24' ? '00' : hour) +
      ':' +
      part('minute')
    );
  }
  function draft(task: Task): TimeDraft {
    return { checkAt: local(task.checkAt), dueAt: local(task.dueAt) };
  }
  function display(iso: string) {
    const wall = local(iso);
    const instant = new Date(iso);
    const localMinute = Date.parse(wall.replace(' ', 'T') + ':00Z') / 60_000;
    const offset = localMinute - Math.floor(instant.getTime() / 60_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const sign = offset < 0 ? '-' : '+';
    const suffix = sign + pad(Math.floor(Math.abs(offset) / 60)) + ':' + pad(Math.abs(offset) % 60);
    const seconds = instant
      .toISOString()
      .slice(16, 23)
      .replace(/\.000$/, '')
      .replace(/^:00$/, '');
    return wall + seconds + ' ' + suffix;
  }
  function read(raw: string): TaskTimeInput | undefined {
    const [date, time, extra] = raw.trim().split(/[ T]/);
    if (!date || !time || extra !== undefined) return;
    return TaskTimeInputSchema.safeParse({ date, time, timezone }).data;
  }
  function review(task: Task, input: TimeDraft): { invalid: TimeField } | TimingChange {
    const patch: TimePatch = {};
    const result = { checkAt: task.checkAt, dueAt: task.dueAt };
    for (const field of timeFields) {
      const value = input[field].trim();
      // Do not round-trip untouched seconds, milliseconds, offsets or repeated local times.
      if (value === local(task[field])) continue;
      if (!value) {
        patch[field] = null;
        result[field] = null;
        continue;
      }
      const parsed = read(value);
      if (!parsed) return { invalid: field };
      try {
        const resolved = resolveTaskTime(parsed);
        // A spring-forward gap would otherwise silently move the user's choice.
        if (local(resolved) !== parsed.date + ' ' + parsed.time) return { invalid: field };
        if (local(resolved) === local(task[field])) continue;
        patch[field] = parsed;
        result[field] = resolved;
      } catch {
        return { invalid: field };
      }
    }
    return {
      patch,
      result,
      checkAfterDue: !!(
        result.checkAt &&
        result.dueAt &&
        Date.parse(result.checkAt) > Date.parse(result.dueAt)
      ),
    };
  }
  function shortcut(kind: 'hour' | 'tomorrow', now: Date) {
    if (kind === 'hour') {
      const target = Math.floor(now.getTime() / 60_000) * 60_000 + 3_600_000;
      const value = local(new Date(target).toISOString());
      const parsed = read(value);
      // The wall-time contract cannot select the later occurrence of a repeated hour.
      return parsed && Date.parse(resolveTaskTime(parsed)) === target ? value : undefined;
    }
    const date = new Date(local(now.toISOString()).slice(0, 10) + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10) + ' 09:00';
  }
  return { timezone, draft, review, shortcut, display };
}

type UpdateResult =
  | { kind: 'saved' | 'observed' | 'conflict'; task: Task; warning?: boolean }
  | { kind: 'inactive' };

/** One conditional write. If the response is lost, reconcile with the Runtime before offering a retry. */
export async function saveTaskTiming(
  client: Pick<ChatClientInstance, 'updateTask' | 'task'>,
  base: Task,
  change: TimingChange,
  current: () => boolean,
  authError: (error: unknown) => boolean,
): Promise<UpdateResult> {
  if (!current() || !canEditTiming(base) || !Object.keys(change.patch).length)
    return { kind: 'inactive' };
  const matches = (value: Task) =>
    value.taskId === base.taskId && value.goalId === base.goalId && value.revision > base.revision;
  const reflected = (value: Task) =>
    timeFields.every((key) => {
      if (!(key in change.patch)) return true;
      const at = change.result[key];
      return at === null
        ? value[key] === null
        : !!value[key] && Date.parse(at) === Date.parse(value[key]);
    });
  try {
    const updated = await client.updateTask(base.goalId, base.taskId, change.patch, base.revision);
    if (!current()) return { kind: 'inactive' };
    if (!matches(updated) || !reflected(updated)) throw new Error('Unexpected task update');
    return {
      kind: 'saved',
      task: updated,
      warning: !!(updated.notificationWarnings?.length || updated.notificationUnconfirmed?.length),
    };
  } catch (error) {
    if (!current()) return { kind: 'inactive' };
    if (authError(error)) throw error;
    const latest = await client.task(base.taskId);
    if (!current()) return { kind: 'inactive' };
    if (!matches(latest)) throw error;
    return { kind: reflected(latest) ? 'observed' : 'conflict', task: latest };
  }
}
