import { createChatClient } from '@hi-harness/client-sdk';
import { transport } from './transport.mjs';

function summary({ goalId, title, description }) {
  return { goalId, title, description };
}

// Traverse the public board in a fresh account. Never assume a stable ordering
// between Goals created in the same clock tick.
export async function execute(handle, { title, descriptions, limit }, { capture, trace, window }) {
  const chat = createChatClient(transport(handle));
  const before = await chat.goals();
  if (before.items.length || before.nextCursor) throw Error('Expected an empty account');
  const ids = [];
  for (const description of descriptions) {
    const { goalId } = await chat.followGoal({ title, description, rules: [] });
    ids.push(goalId);
    trace('goal.created', { stage: 'goal-create', goalId });
  }
  const created = { ids, completeByStage: { 'goal-create': true } };
  capture(created);

  const start = performance.now();
  const pages = [];
  const seen = new Set();
  let cursor;
  do {
    const page = await chat.goals(cursor, limit);
    pages.push(page.items.map(summary));
    cursor = page.nextCursor;
    trace('goals.page', {
      stage: 'goal-pages',
      count: page.items.length,
      complete: !cursor,
    });
    // A repeated cursor is an observed protocol error. Bound fresh but
    // non-terminating cursors too, without recording opaque cursor values.
    if (cursor && (seen.has(cursor) || pages.length > ids.length)) break;
    if (cursor) seen.add(cursor);
  } while (cursor);
  const board = {
    ids,
    pages,
    limit,
    exhausted: !cursor,
    completeByStage: { ...created.completeByStage, 'goal-pages': true },
  };
  capture(board);

  const details = [];
  for (const id of ids) {
    details.push(summary(await chat.goal(id)));
    trace('goal.read', { stage: 'task', goalId: id });
  }
  const latencyMs = performance.now() - start;
  return {
    observation: {
      ...board,
      details,
      latencyMs,
      onTime: latencyMs <= window.deadlineMs,
      complete: true,
    },
    usage: { operations: [], complete: true },
  };
}
