import type { GoalScheduleRun, Schedule } from '@hi-harness/contracts';
import type { ChatClientInstance } from '../../session/chat-coordinator';

export function hasGoalTarget(schedule: Schedule) {
  return schedule.target ? schedule.target.type === 'goal_session' : !!schedule.source.goalId;
}

export interface RunHistory {
  scheduleId: string;
  items: GoalScheduleRun[];
  nextCursor: string | undefined;
  visited: ReadonlySet<string>;
}

const runStates = new Set<GoalScheduleRun['state']>([
  'unconfirmed',
  'succeeded',
  'failed',
  'cancelled',
  'running',
  'queued',
  'awaiting_approval',
]);

export async function readRunHistory(
  client: Pick<ChatClientInstance, 'goalScheduleRuns'>,
  scheduleId: string,
  previous?: RunHistory,
): Promise<RunHistory> {
  if (previous && (previous.scheduleId !== scheduleId || !previous.nextCursor)) {
    throw new Error('No earlier page for this schedule.');
  }
  const cursor = previous?.nextCursor;
  const page = await client.goalScheduleRuns(scheduleId, cursor);
  const visited = new Set(previous?.visited);
  if (cursor) visited.add(cursor);
  if (page.nextCursor && visited.has(page.nextCursor)) throw new Error('Repeated history cursor.');
  const records = new Map(previous?.items.map((run) => [run.plannedAt, run]));
  const conversation = previous?.items[0]?.conversationId ?? page.items[0]?.conversationId;
  for (const run of page.items) {
    if (
      !run.conversationId ||
      run.conversationId !== conversation ||
      !Number.isFinite(Date.parse(run.plannedAt))
    ) {
      throw new Error('Invalid scheduled run.');
    }
    records.set(run.plannedAt, runStates.has(run.state) ? run : { ...run, state: 'unconfirmed' });
  }
  return {
    scheduleId,
    items: [...records.values()].sort((a, b) => Date.parse(b.plannedAt) - Date.parse(a.plannedAt)),
    nextCursor: page.nextCursor,
    visited,
  };
}

export function runTime(value: string, language: string, timeZone?: string) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '—';
  try {
    return new Date(time).toLocaleString(language, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZoneName: 'short',
      ...(timeZone ? { timeZone } : {}),
    });
  } catch {
    return new Date(time).toISOString();
  }
}

export function runElapsed(run: GoalScheduleRun) {
  if (!run.startedAt || !run.endedAt) return;
  const ms = Date.parse(run.endedAt) - Date.parse(run.startedAt);
  if (!Number.isFinite(ms) || ms < 0) return;
  const pad = (value: number) => String(Math.floor(value)).padStart(2, '0');
  const fraction = ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0') : '';
  return [pad(ms / 3600000), pad((ms / 60000) % 60), pad((ms / 1000) % 60)].join(':') + fraction;
}

type RuntimeFailureReason = NonNullable<GoalScheduleRun['failureReason']>;
const failures = {
  model_quota_exhausted: 'quota',
  model_authorization_failed: 'authorization',
  model_rate_limited: 'rate',
  model_tools_require_responses: 'tools',
  model_tool_regex_unsupported: 'tools',
  model_tool_schema_invalid: 'tools',
  model_request_rejected: 'refused',
  model_context_exceeded: 'context',
  model_service_unavailable: 'service',
  runtime_preparation_failed: 'start',
  background_start_expired: 'expired',
  runtime_session_busy: 'busy',
  runtime_session_validation_unavailable: 'session',
  runtime_rejected: 'rejected',
  runtime_failed: 'failed',
  runtime_timeout: 'timeout',
  runtime_wake_interrupted: 'interrupted',
  runtime_connection_lost: 'connection',
  image_input_unavailable: 'image',
  image_input_limit: 'image',
  image_input_unsupported: 'image',
} as const satisfies Record<RuntimeFailureReason, string>;

export function runFailure(reason: RuntimeFailureReason) {
  return Object.hasOwn(failures, reason) ? failures[reason] : 'unknown';
}
