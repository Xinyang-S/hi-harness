import {
  ApplicationError,
  type GoalDependency,
  type GoalBlockerReport,
  type GoalBlocker,
} from '@hi-harness/contracts';

export const dependencyLimit = 500;

/** Follow unresolved edges only. Closing a prerequisite does not satisfy it. */
export function goalBlockers(goalId: string, rows: readonly GoalDependency[]): GoalBlockerReport {
  if (rows.length > dependencyLimit) return { status: 'too_large', goalId, limit: dependencyLimit };
  const items = new Map<string, GoalBlocker>();
  const children = new Map<string, string[]>();
  let blockedCount = 0;
  for (const { taskId, title, worker, state, dueAt, revision, blockedBy } of rows) {
    if (state === 'done') continue;
    const parents = state === 'closed' ? [] : [...new Set(blockedBy)];
    if (parents.length) blockedCount++;
    items.set(taskId, {
      taskId,
      title,
      worker,
      state,
      dueAt,
      revision,
      blockedBy: parents,
      affectedCount: 0,
      soleCount: 0,
    });
    for (const parent of parents) {
      const list = children.get(parent) ?? [];
      list.push(taskId);
      children.set(parent, list);
    }
  }
  for (const [id, direct] of children) {
    const source = items.get(id);
    if (!source) throw new ApplicationError('conflict', 'A prerequisite is unavailable');
    source.soleCount = direct.filter((child) => items.get(child)?.blockedBy.length === 1).length;
    // Walk once per upstream task. A diamond contributes only once to the affected count.
    const downstream = new Set(direct);
    for (const node of downstream) {
      if (node === id) throw new ApplicationError('conflict', 'Cyclic task dependencies');
      for (const child of children.get(node) ?? []) downstream.add(child);
    }
    source.affectedCount = downstream.size;
  }
  return {
    status: 'ready',
    goalId,
    blockedCount,
    items: [...items.values()]
      .filter((item) => item.blockedBy.length || item.affectedCount)
      .sort(
        (a, b) =>
          b.soleCount - a.soleCount ||
          b.affectedCount - a.affectedCount ||
          a.taskId.localeCompare(b.taskId),
      ),
  };
}
