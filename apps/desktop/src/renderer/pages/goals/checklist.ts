import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type { createChatClient } from '@hi-harness/client-sdk';
import type { Task } from '@hi-harness/contracts';

const parser = unified().use(remarkParse).use(remarkGfm);
type Node = {
  type: string;
  value?: string;
  children?: readonly Node[];
  checked?: boolean | null | undefined;
};
export interface Entry {
  title: string;
  note: string;
  include: boolean;
  worker: Task['worker'];
  prerequisite: number | null;
}
export const maxChecklistItems = 20;
export const maxSourceSize = 12_000;

// Use displayed prose only. A markdown link contributes its label, never its target.
function text(node: Node): string {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value ?? '';
  if (node.type === 'break') return '\n';
  return (node.children ?? []).map(text).join('');
}
const titleKey = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

export function parseChecklist(source: string) {
  if (source.length > maxSourceSize) return { error: 'long' } as const;
  const entries: Entry[] = [];
  let completed = 0;
  const lists = (parent: Node) => {
    for (const list of parent.children ?? []) {
      if (list.type !== 'list') continue;
      for (const item of list.children ?? []) {
        const paragraphs = (item.children ?? [])
          .filter((child) => child.type === 'paragraph')
          .map(text);
        const [line, ...notes] = paragraphs.join('\n\n').trim().split(/\r?\n/);
        const title = line?.trim();
        if (item.checked) completed++;
        else if (title)
          entries.push({
            title,
            note: notes.join('\n').trim(),
            include: true,
            worker: 'human',
            prerequisite: null,
          });
        lists(item);
      }
    }
  };
  lists(parser.parse(source));
  if (!entries.length) return { error: 'empty' } as const;
  if (entries.length > maxChecklistItems) return { error: 'many' } as const;
  return { entries, completed };
}

type Client = Pick<ReturnType<typeof createChatClient>, 'tasks' | 'createTask' | 'goal'>;
export async function taskTitles(
  client: Pick<Client, 'tasks'>,
  goalId: string,
  current: () => boolean,
) {
  const titles = new Set<string>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  let version: string | undefined;
  for (let page = 0; page < 10; page++) {
    if (!current()) throw Error('identity_changed');
    const next = await client.tasks(goalId, cursor, 100);
    if (!page) version = next.version;
    if (next.version !== version) throw Error('tasks_changed');
    for (const task of next.items) {
      if (task.goalId !== goalId) throw Error('wrong_goal');
      titles.add(titleKey(task.title));
    }
    cursor = next.nextCursor;
    if (!cursor) return titles;
    if (seen.has(cursor)) throw Error('repeated_cursor');
    seen.add(cursor);
  }
  throw Error('too_many_tasks');
}

export function issues(entries: readonly Entry[], titles: ReadonlySet<string>) {
  const seen = new Set<string>();
  return entries.map((entry, index) => {
    const key = titleKey(entry.title);
    if (!key) return 'missing';
    if (titles.has(key)) return 'exists';
    if (seen.has(key)) return 'duplicate';
    if (!entry.include) return;
    seen.add(key);
    const prior = entry.prerequisite;
    if (prior !== null && (prior >= index || !entries[prior]?.include)) return 'dependency';
    return;
  });
}

export type Outcome = 'saved' | 'warning' | 'uncertain';
export async function createChecklist(
  client: Client,
  goal: { goalId: string; revision: number },
  entries: readonly Entry[],
  current: () => boolean,
  progress: (index: number, status: Outcome) => void,
) {
  if (!current() || !entries.some((row) => row.include) || entries.length > maxChecklistItems)
    return 'stale';
  const { goalId } = goal;
  const titles = await taskTitles(client, goalId, current);
  if (!current()) return 'stale';
  const live = await client.goal(goalId);
  if (
    live.goalId !== goalId ||
    live.revision !== goal.revision ||
    (live.state !== 'active' && live.state !== 'paused')
  )
    return 'stale';
  if (issues(entries, titles).some((issue, i) => issue && entries[i]!.include)) return 'conflict';
  const saved = new Map<number, string>();
  for (const [index, item] of entries.entries()) {
    if (!item.include) continue;
    if (!current()) return 'stale';
    const prior = item.prerequisite;
    const title = item.title.trim();
    try {
      const task = await client.createTask(goalId, {
        title,
        description: item.note.trim() || title,
        worker: item.worker,
        doneWhen: [],
        dependsOn: prior === null ? [] : [saved.get(prior)!],
      });
      if (!current()) return 'stale';
      if (
        task.goalId !== goalId ||
        !task.taskId ||
        task.title !== title ||
        task.worker !== item.worker
      )
        throw Error('unconfirmed');
      saved.set(index, task.taskId);
      progress(
        index,
        task.notificationUnconfirmed?.length || task.notificationWarnings?.length
          ? 'warning'
          : 'saved',
      );
    } catch {
      if (current()) progress(index, 'uncertain');
      return 'paused';
    }
  }
  return 'complete';
}
