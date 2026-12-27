import {
  ApplicationError,
  goalReferenceSourceId,
  type Goal,
  type RequestContext,
  type SessionReferenceProvider,
} from '@hi-harness/contracts';
import type { SqliteStorageHandle } from '@hi-harness/storage';

function line(value: string, limit: number) {
  const text = Array.from(value.replace(/\s+/gu, ' ').trim());
  return text.length > limit ? text.slice(0, limit - 1).join('') + '…' : text.join('');
}

function item(goal: Goal) {
  return { id: goal.goalId, title: goal.title, updatedAt: goal.updatedAt };
}

/** Goal context is opted into one snapshot at a time. No native session or workspace file is opened. */
export function goalReferenceSource(
  storage: Pick<SqliteStorageHandle, 'goals' | 'tasks' | 'goalProgress'>,
  context: RequestContext,
): SessionReferenceProvider {
  const { scope, principalId } = context;
  const page = (limit: number, query?: string, cursor?: string) =>
    storage.goals.list(scope, {
      visibleToPrincipal: principalId,
      limit,
      ...(query && { searchText: query }),
      ...(cursor && { cursor }),
    });
  return {
    id: goalReferenceSourceId,
    label: 'Goals',
    searchable: true,
    async isAvailable() {
      return (await page(1)).items.some((goal) => goal.ownerPrincipalId === principalId);
    },
    async list(query, cursor, options) {
      options?.signal?.throwIfAborted();
      const result = await page(20, query, cursor);
      return {
        ...result,
        items: result.items.filter((goal) => goal.ownerPrincipalId === principalId).map(item),
      };
    },
    async read({ id }) {
      const goal = id ? await storage.goals.get(scope, id) : null;
      if (!goal || goal.ownerPrincipalId !== principalId)
        throw new ApplicationError('not_found', 'Goal not found');
      const [progress, tasks] = await Promise.all([
        storage.goalProgress.list(scope, { type: 'goal', id: goal.goalId }, { limit: 3 }),
        storage.tasks.listAll(scope, {
          goalId: goal.goalId,
          visibleToPrincipal: principalId,
          unfinished: true,
          limit: 5,
        }),
      ]);
      const updates = progress.items
        .filter((entry) => !entry.legacy)
        .map(
          (entry) =>
            '- ' +
            line(entry.recordedAt + ' · ' + (entry.kind ?? 'update') + ' · ' + entry.summary, 220),
        );
      const open = tasks.items.map(
        (task) =>
          '- ' +
          line(
            [
              task.worker,
              task.state,
              ...(task.blockedBy.length ? ['blocked'] : []),
              ...(task.dueAt ? ['due ' + task.dueAt] : []),
              task.title,
            ].join(' · '),
            210,
          ),
      );
      const content = [
        'Goal · ' + line(goal.title, 120),
        line(goal.goalId, 128) +
          ' · ' +
          goal.kind +
          ' · ' +
          goal.state +
          ' · revision ' +
          goal.revision,
        line(goal.description, 560),
        '',
        'Latest updates' + (progress.nextCursor ? ' (3 most recent)' : ''),
        ...(updates.length ? updates : ['No updates recorded.']),
        '',
        'Unfinished tasks' + (tasks.nextCursor ? ' (first 5)' : ''),
        ...(open.length ? open : ['No unfinished tasks.']),
      ].join('\n');
      return { ...item(goal), content };
    },
  };
}
