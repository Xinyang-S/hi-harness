import { ApplicationError, ScheduleFieldsSchema, type RequestContext } from '@hi-harness/contracts';
import type { ConversationService } from '@hi-harness/conversations';
import { previewNewSchedule, type SchedulerService } from '@hi-harness/scheduler';
import type { SqliteStorageHandle } from '@hi-harness/storage';
import { z } from 'zod';

const base = {
  goalId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  requestId: z.uuid(),
};
const request = z.union([
  z.strictObject({ ...base, preview: ScheduleFieldsSchema.pick({ rule: true, timezone: true }) }),
  z.strictObject({
    ...base,
    expectedGoalRevision: z.int().positive(),
    create: ScheduleFieldsSchema.pick({ rule: true, timezone: true, instruction: true }),
  }),
]);

export function createGoalScheduleHandler(
  storage: SqliteStorageHandle,
  conversations: ConversationService,
  scheduler: SchedulerService,
) {
  return async (context: RequestContext, raw: unknown) => {
    const parsed = request.safeParse(raw);
    if (!parsed.success) throw new ApplicationError('invalid_request', 'Invalid goal schedule');
    const data = parsed.data;
    const goal = await storage.goals.get(context.scope, data.goalId);
    if (!goal || goal.ownerPrincipalId !== context.principalId)
      throw new ApplicationError('not_found', 'Goal not found');
    const operationId = 'user-goal:' + data.goalId + ':' + data.requestId;
    if ('preview' in data) {
      if (goal.state !== 'active') throw new ApplicationError('conflict', 'Goal is not active');
      const preview = previewNewSchedule(context, operationId, data.preview);
      if (!preview.upcoming.length)
        throw new ApplicationError('invalid_request', 'Choose a future time');
      return { ...preview, goalRevision: goal.revision, goalTitle: goal.title };
    }

    // Recover an unconfirmed write using the original source, even if the goal was
    // paused or renamed in the meantime. The scheduler checks the full creation input.
    const existing = await scheduler.findByOperationId(context, operationId);
    if (!existing && (goal.state !== 'active' || goal.revision !== data.expectedGoalRevision))
      throw new ApplicationError('conflict', 'Goal changed since preview');
    const conversationId =
      existing?.source.conversationId ??
      (await conversations.goal(context, { goalId: goal.goalId, title: goal.title }))
        .conversationId;
    if (!existing) {
      const latest = await storage.goals.get(context.scope, goal.goalId);
      if (
        latest?.revision !== goal.revision ||
        latest.state !== 'active' ||
        latest.ownerPrincipalId !== context.principalId
      )
        throw new ApplicationError('conflict', 'Goal changed since preview');
    }
    return scheduler.create(context, {
      operationId,
      source: { goalId: goal.goalId, conversationId },
      target: { type: 'goal_session', id: goal.goalSessionId },
      sessionPolicy: 'reuse',
      missedFirePolicy: 'once',
      ...data.create,
    });
  };
}
