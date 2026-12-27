import { TaskMuteIdSchema } from '@hi-harness/contracts';

const pageSize = 5;
export function mutedTaskPage(mutedItems: readonly string[], page: number) {
  const tasks = [
    ...new Set(
      mutedItems
        .filter((key) => key.startsWith('task:'))
        .map((key) => key.slice(5))
        .filter((id) => TaskMuteIdSchema.safeParse(id).success),
    ),
  ];
  const pages = Math.ceil(tasks.length / pageSize);
  const index = Math.max(0, Math.min(page, pages - 1));
  return {
    ids: tasks.slice(index * pageSize, (index + 1) * pageSize),
    index,
    pages,
    total: tasks.length,
  };
}
