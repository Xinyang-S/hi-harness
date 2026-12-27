import { parseArgs } from 'node:util';
import { TaskConfirmationReplySchema } from '@hi-harness/contracts';
import type { createChatClient } from './chat.js';

export const taskUsage = [
  'hh task list [--view needs_me|decisions|human|agent|all] [--limit N] [--cursor CURSOR]',
  'hh task get <task-id>',
  'hh task complete <task-id> --revision N',
  'hh task reply <task-id> --revision N --confirmation ID --decision approve|revise [--feedback-stdin]',
].join('\n  ');

type Tasks = Pick<
  ReturnType<typeof createChatClient>,
  'allTasks' | 'task' | 'setTaskState' | 'confirmTask'
>;

function positive(value: string | undefined, name: string, max = Number.MAX_SAFE_INTEGER) {
  const number = Number(value);
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < 1 || number > max)
    throw new Error('--' + name + ' must be a positive integer up to ' + max);
  return number;
}

async function feedback() {
  if (process.stdin.isTTY) throw new Error('Pipe feedback into --feedback-stdin');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 48000) throw new Error('Feedback exceeds the input limit');
    chunks.push(bytes);
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)).trim();
  if (!text) throw new Error('Feedback on stdin is empty');
  return text;
}

export async function taskCommand(
  command: string | undefined,
  args: string[],
  client: () => Tasks,
) {
  const string = { type: 'string' } as const;
  if (command !== 'list' && command !== 'get' && command !== 'complete' && command !== 'reply')
    throw new Error('Run hh task --help for usage.');
  const allowed: string[] = {
    list: ['view', 'limit', 'cursor'],
    get: [],
    complete: ['revision'],
    reply: ['revision', 'confirmation', 'decision', 'feedback-stdin'],
  }[command];
  const { values, positionals, tokens } = parseArgs({
    args,
    options: {
      view: string,
      limit: string,
      cursor: string,
      revision: string,
      confirmation: string,
      decision: string,
      'feedback-stdin': { type: 'boolean' },
    },
    allowPositionals: true,
    tokens: true,
  });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (!allowed.includes(token.name)) throw new Error('Unexpected option --' + token.name);
    if (seen.has(token.name)) throw new Error('Duplicate option --' + token.name);
    seen.add(token.name);
  }
  if (command === 'list') {
    const { view = 'needs_me', cursor } = values;
    const limit = values.limit === undefined ? 20 : positive(values.limit, 'limit', 100);
    if (positionals.length || (cursor !== undefined && !cursor.trim()))
      throw new Error('Expected hh task list options and a nonempty cursor if provided');
    if (view === 'decisions')
      return client().allTasks(cursor, limit, 'all', { state: 'awaiting_confirmation' });
    if (view !== 'all' && view !== 'needs_me' && view !== 'human' && view !== 'agent')
      throw new Error('Invalid --view. Run hh task --help for usage.');
    return client().allTasks(cursor, limit, view);
  }
  const [id] = positionals;
  if (positionals.length !== 1 || !id?.trim() || id === '.' || id === '..' || id === 'counts')
    throw new Error('Expected a single task ID');
  if (command === 'get') return client().task(id);
  const revision = positive(values.revision, 'revision');
  if (command === 'complete') {
    const tasks = client();
    const task = await tasks.task(id);
    if (task.taskId !== id || task.revision !== revision)
      throw new Error('Task changed. Review it with hh task get before completing it.');
    if (task.worker !== 'human' || (task.state !== 'open' && task.state !== 'in_progress'))
      throw new Error('Only open or in-progress human tasks can be completed here.');
    return tasks.setTaskState(id, 'done', revision);
  }

  const parsed = TaskConfirmationReplySchema.safeParse({
    expectedRevision: revision,
    confirmationId: values.confirmation,
    decision: values.decision,
    feedback: values['feedback-stdin'] ? await feedback() : '',
  });
  if (!parsed.success)
    throw new Error(
      'Provide a confirmation UUID, approve or revise, and up to 12000 characters of feedback. Revising requires --feedback-stdin.',
    );
  const { taskId, confirmationId, decision, respondedAt, delivery } = await client().confirmTask(
    id,
    parsed.data,
  );
  if (
    taskId !== id ||
    confirmationId !== parsed.data.confirmationId ||
    decision !== parsed.data.decision ||
    !respondedAt ||
    (delivery !== 'pending' && delivery !== 'delivered')
  )
    throw new Error('Unexpected decision receipt. Check the task before retrying.');
  return { taskId, confirmationId, decision, respondedAt, delivery };
}
