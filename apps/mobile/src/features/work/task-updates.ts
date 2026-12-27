import type { GoalUpdateV2FeedItem, Task } from '@hi-harness/contracts';
import type { ChatClientInstance } from '../../session/chat-coordinator';

export type TaskScope = Pick<Task, 'taskId' | 'goalId'>;
export type TaskUpdatePage = {
  items: readonly GoalUpdateV2FeedItem[];
  cursors: readonly string[];
  nextCursor?: string | undefined;
};

export const pageSize = 16;

function checkScope(
  scope: TaskScope,
  item: Pick<GoalUpdateV2FeedItem, 'taskId' | 'goalId' | 'updateId'>,
) {
  if (
    !item.updateId ||
    !item.goalId ||
    item.taskId !== scope.taskId ||
    item.goalId !== scope.goalId
  ) {
    throw new Error('Unexpected task update.');
  }
}

// Only keep the page being read. A cursor points to older records in a stable time order.
export async function loadTaskUpdates(
  client: Pick<ChatClientInstance, 'taskProgress'>,
  scope: TaskScope,
  cursors: readonly string[],
): Promise<TaskUpdatePage> {
  if (!scope.goalId) throw new Error('Task is not linked to a goal.');
  const page = await client.taskProgress(scope.taskId, cursors.at(-1), pageSize, scope.goalId);
  if (
    page.items.length > pageSize ||
    (page.nextCursor && (!page.items.length || cursors.includes(page.nextCursor)))
  )
    throw new Error('Invalid task update page.');
  const seen = new Set<string>();
  for (const item of page.items) {
    checkScope(scope, item);
    if (seen.has(item.updateId)) throw new Error('Duplicate task update.');
    seen.add(item.updateId);
  }
  return { items: page.items, cursors, nextCursor: page.nextCursor };
}

export async function loadTaskUpdate(
  client: Pick<ChatClientInstance, 'goalUpdateDetailV2'>,
  scope: TaskScope,
  item: GoalUpdateV2FeedItem,
) {
  checkScope(scope, item);
  const detail = await client.goalUpdateDetailV2(item.updateId);
  checkScope(scope, detail);
  if (detail.updateId !== item.updateId || detail.goalId !== item.goalId)
    throw new Error('Unexpected task update detail.');
  return detail;
}
