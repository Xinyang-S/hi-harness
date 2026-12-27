import { parseArgs } from 'node:util';
import type { GoalUpdateV2FeedItem, GoalUpdateV2Detail } from '@hi-harness/contracts';
import type { createChatClient } from './chat.js';
import { GatewayClientError } from './client.js';

type ProgressClient = Pick<
  ReturnType<typeof createChatClient>,
  'goalUpdatesFeedV2' | 'goalUpdateDetailV2'
>;
const option = { type: 'string', multiple: true } as const;
const id = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s);
const cursor = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-zA-Z0-9_-]{1,1024}$/.test(s);
const nonnegative = (n: number) => Number.isSafeInteger(n) && n >= 0;

function integer(value: string, min: number, max: number) {
  const n = Number(value);
  if (!/^(?:0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max)
    throw new Error();
  return n;
}

function options(command: string | undefined, args: string[]) {
  try {
    if (command !== 'list' && command !== 'since' && command !== 'show') throw new Error();
    const { values } = parseArgs({
      args: command === 'list' ? args : args.slice(1),
      options: { goal: option, limit: option, cursor: option, days: option, timezone: option },
    });
    if (Object.values(values).some((a) => a.length !== 1)) throw new Error();
    const goalId = values.goal?.[0];
    if (goalId !== undefined && !id(goalId)) throw new Error();
    const scope = goalId ? { goalId } : {};
    if (command === 'show') {
      if (!id(args[0]) || values.limit || values.cursor || values.days || values.timezone)
        throw new Error();
      return { command, updateId: args[0], ...scope } as const;
    }
    const limit = integer(values.limit?.[0] ?? '30', 1, 100);
    if (command === 'since') {
      if (values.cursor || values.days || values.timezone) throw new Error();
      return {
        command,
        query: { ...scope, limit, afterSeq: integer(args[0] ?? '', 0, Number.MAX_SAFE_INTEGER) },
      } as const;
    }
    const token = values.cursor?.[0];
    if (token !== undefined && (!cursor(token) || values.timezone)) throw new Error();
    const days = integer(values.days?.[0] ?? '2', 1, 14);
    const timezone = values.timezone?.[0] ?? 'UTC';
    if (!timezone || timezone.length > 100) throw new Error();
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return {
      command,
      query: { ...scope, limit, days, ...(token ? { cursor: token } : { timezone }) },
    } as const;
  } catch {
    throw new Error('Invalid progress arguments. Run hh --help for usage.');
  }
}

function text(value: string) {
  if (typeof value !== 'string' || value.length > 64000) throw new Error();
  return value.replace(
    /[\p{Cs}\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/gu,
    '\ufffd',
  );
}

function header(item: GoalUpdateV2FeedItem | GoalUpdateV2Detail, goalId?: string) {
  if (
    !id(item.updateId) ||
    !id(item.goalId) ||
    (goalId && item.goalId !== goalId) ||
    (item.taskId !== undefined && !id(item.taskId)) ||
    !nonnegative(item.seq) ||
    !item.seq ||
    !['update', 'insight', 'risk'].includes(item.kind) ||
    !Number.isFinite(Date.parse(item.publishedAt))
  )
    throw new Error();
  return {
    updateId: item.updateId,
    seq: item.seq,
    kind: item.kind,
    publishedAt: text(item.publishedAt),
    goalId: item.goalId,
    goalTitle: text(item.goalTitle),
    ...(item.taskId && {
      taskId: item.taskId,
      ...(item.taskTitle && { taskTitle: text(item.taskTitle) }),
    }),
    title: text(item.title),
  };
}

function detail(item: GoalUpdateV2Detail, updateId: string, goalId?: string) {
  if (
    item.updateId !== updateId ||
    !Array.isArray(item.attachments) ||
    !Array.isArray(item.inlineImages) ||
    !Array.isArray(item.evidenceRefs)
  )
    throw new Error();
  return {
    ...header(item, goalId),
    content: text(item.content),
    attachmentCount: item.attachments.length,
    inlineImageCount: item.inlineImages.length,
    evidenceCount: item.evidenceRefs.length,
    ...(item.card && {
      card: {
        title: text(item.card.title),
        metrics: item.card.metrics.map(({ label, value, target, note }) => ({
          label: text(label),
          value: text(value),
          target: text(target),
          note: text(note),
        })),
      },
    }),
  };
}

export async function progressCommand(
  command: string | undefined,
  args: string[],
  getClient: () => ProgressClient,
) {
  const input = options(command, args);
  const client = getClient();
  try {
    if (input.command === 'show')
      return detail(await client.goalUpdateDetailV2(input.updateId), input.updateId, input.goalId);
    const { query } = input;
    const page = await client.goalUpdatesFeedV2(query);
    if (
      !Array.isArray(page.items) ||
      page.items.length > query.limit ||
      !nonnegative(page.latestSeq)
    )
      throw new Error();
    const counts = { risk: 0, insight: 0, update: 0 };
    const seen = new Set<string>();
    const sequences = new Set<number>();
    const items = page.items.map((item) => {
      const summary = header(item, query.goalId);
      if (
        seen.has(item.updateId) ||
        sequences.has(item.seq) ||
        item.seq > page.latestSeq ||
        typeof item.hasDetail !== 'boolean'
      )
        throw new Error();
      seen.add(item.updateId);
      sequences.add(item.seq);
      counts[summary.kind]++;
      return { ...summary, preview: text(item.preview), hasDetail: item.hasDetail };
    });
    const result = { goalId: query.goalId ?? null, counts, items };
    if (input.command === 'since') {
      // A delta is selected in insertion order but the API displays it by report date.
      const after = input.query.afterSeq;
      items.sort((a, b) => a.seq - b.seq);
      if (
        page.nextCursor !== undefined ||
        (page.hasMoreNewer !== undefined && typeof page.hasMoreNewer !== 'boolean') ||
        (page.hasMoreNewer && !items.length) ||
        (items.length && items[0]!.seq <= after) ||
        (items.at(-1)?.seq ?? after) !== page.latestSeq
      )
        throw new Error();
      return { ...result, nextAfterSeq: page.latestSeq, hasMoreNewer: page.hasMoreNewer ?? false };
    }
    const previous = 'cursor' in input.query ? input.query.cursor : undefined;
    if (!previous && !items.length && page.latestSeq !== 0) throw new Error();
    if (
      page.nextCursor !== undefined &&
      (!cursor(page.nextCursor) || !items.length || page.nextCursor === previous)
    )
      throw new Error();
    // Going backwards in an old feed must never advance a consumer's saved sequence.
    return {
      ...result,
      ...(previous ? {} : { latestSeq: page.latestSeq }),
      ...(page.nextCursor && { nextCursor: page.nextCursor }),
    };
  } catch (error) {
    if (error instanceof GatewayClientError) {
      if (error.status === 401 || error.status === 403)
        throw new Error('Access denied. Check the account and selected assistant.');
      if (error.status === 404)
        throw new Error('Report unavailable. Check the report ID and Runtime version.');
    }
    throw new Error(
      'Could not verify progress. Keep your previous position and check the assistant, goal and cursor.',
    );
  }
}
