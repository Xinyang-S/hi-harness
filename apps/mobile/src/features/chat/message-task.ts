import type { GoalSummary, Task } from '@hi-harness/contracts';
import type { ChatClientInstance } from '../../session/chat-coordinator';

export type TaskDraft = {
  title: string;
  description: string;
  criteria: string;
  worker?: Task['worker'];
};

export type TaskDestination = Pick<
  GoalSummary,
  'goalId' | 'title' | 'description' | 'revision' | 'state'
>;

export async function getDestinations(
  client: Pick<ChatClientInstance, 'goals'>,
  cursors: readonly string[],
) {
  const page = await client.goals(cursors.at(-1), 20);
  const next = page.nextCursor;
  if (next && cursors.includes(next)) throw new Error('Repeated goal cursor');
  const items = page.items.filter((goal) => goal.state === 'active');
  return { items, next };
}

export function taskDefinition(goal: TaskDestination, draft: TaskDraft) {
  const title = draft.title.trim();
  const description = draft.description.trim();
  const { worker } = draft;
  if (!worker || !title || !description || goal.state !== 'active') return null;
  return {
    title,
    description,
    worker,
    dependsOn: [],
    doneWhen: draft.criteria
      .split(/\r\n?|\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  };
}

export type TaskReview = NonNullable<ReturnType<typeof reviewTask>>;

export function reviewTask(goal: TaskDestination, draft: TaskDraft, clientRequestId: string) {
  const definition = taskDefinition(goal, draft);
  if (!definition) return null;
  const goalId = goal.goalId;
  const input = { ...definition, fromMessage: { clientRequestId, goalRevision: goal.revision } };
  let pending = false;
  return {
    input,
    get pending() {
      return pending;
    },
    async submit(client: Pick<ChatClientInstance, 'createTask'>) {
      if (pending) return;
      pending = true;
      try {
        const task = await client.createTask(goalId, input);
        if (!task?.taskId || task.goalId !== goalId) throw new Error('Missing task receipt');
        return {
          id: task.taskId,
          title: task.title,
          checkDelivery: !!(
            task.replayed ||
            task.notificationUnconfirmed?.length ||
            task.notificationWarnings?.length ||
            task.warnings?.length
          ),
        };
      } finally {
        pending = false;
      }
    },
  };
}

export function failureKind(error: unknown) {
  if (error && typeof error === 'object' && 'status' in error) {
    if (error.status === 409 || error.status === 404) return 'conflict';
    if (error.status === 400 || error.status === 403 || error.status === 413) return 'rejected';
  }
  return 'unknown';
}
