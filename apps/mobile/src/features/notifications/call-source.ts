import type { Goal, Task, VoiceCallRecord } from '@hi-harness/contracts';
import type { MobileMessageKey } from '../../i18n/locale';
import type { ChatClientInstance } from '../../session/chat-coordinator';
import type { derivePendingApprovals } from '../chat/chat-projection';

// The list is a delivery log. A failed or completed call says nothing about the
// current state of the task or the approval that prompted it.
export type Reminder = Pick<
  VoiceCallRecord,
  | 'callId'
  | 'state'
  | 'category'
  | 'triggerSource'
  | 'scheduledFor'
  | 'attemptedAt'
  | 'itemRef'
  | 'conversationId'
  | 'runId'
  | 'approvalId'
>;

const safeId = (id: string) =>
  typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,255}$/.test(id);

const taskLabels: Record<Task['state'], MobileMessageKey> = {
  awaiting_confirmation: 'calls.needsDecision',
  open: 'work.todo',
  in_progress: 'calls.inProgress',
  done: 'work.completed',
  closed: 'calls.closed',
};
const goalLabels: Record<Goal['state'], MobileMessageKey> = {
  active: 'work.active',
  paused: 'work.paused',
  achieved: 'work.completed',
  cancelled: 'calls.goalCancelled',
};
export const categoryLabels: Record<Reminder['category'], MobileMessageKey> = {
  approval_pending: 'calls.approval',
  urgent_alert: 'calls.urgent',
  task_attention: 'calls.task',
};
export const callLabels: Record<Reminder['state'], MobileMessageKey> = {
  scheduled: 'calls.scheduled',
  dialing: 'calls.dialing',
  placed: 'calls.placed',
  answered: 'calls.answered',
  unanswered: 'calls.unanswered',
  failed: 'calls.failed',
  unknown_outcome: 'calls.unknown',
  skipped: 'calls.skipped',
  cancelled: 'calls.cancelled',
};

// Do not retain destination numbers, free-form provider errors, reasons or keys.
export function reminder(record: VoiceCallRecord): Reminder | undefined {
  const {
    callId,
    state,
    category,
    triggerSource,
    scheduledFor,
    attemptedAt,
    itemRef,
    conversationId,
    runId,
    approvalId,
  } = record;
  if (
    typeof callId !== 'string' ||
    !/^vc_[a-f0-9]{32}$/.test(callId) ||
    !Object.hasOwn(callLabels, state) ||
    !Object.hasOwn(categoryLabels, category) ||
    !['policy', 'agent_request', 'test'].includes(triggerSource)
  )
    return;
  return {
    callId,
    state,
    category,
    triggerSource,
    scheduledFor,
    ...(attemptedAt && { attemptedAt }),
    ...(itemRef && { itemRef: { type: itemRef.type, id: itemRef.id } }),
    ...(conversationId && { conversationId }),
    ...(runId && { runId }),
    ...(approvalId && { approvalId }),
  };
}

export interface CallSource {
  kind: 'task' | 'goal' | 'chat';
  id: string;
  title?: string;
  status: MobileMessageKey;
}

export async function resolveCallSource(
  client: Pick<ChatClientInstance, 'task' | 'goal' | 'get'>,
  call: Reminder,
  pending: typeof derivePendingApprovals,
): Promise<CallSource | undefined> {
  if (call.triggerSource === 'test') return;
  const ref = call.itemRef;
  if (ref && call.category !== 'approval_pending') {
    if (!safeId(ref.id)) return;
    if (ref.type === 'task') {
      const task = await client.task(ref.id);
      if (task.taskId !== ref.id || !Object.hasOwn(taskLabels, task.state)) return;
      return { kind: 'task', id: task.taskId, title: task.title, status: taskLabels[task.state] };
    }
    if (ref.type === 'goal') {
      const goal = await client.goal(ref.id);
      if (goal.goalId !== ref.id || !Object.hasOwn(goalLabels, goal.state)) return;
      return { kind: 'goal', id: goal.goalId, title: goal.title, status: goalLabels[goal.state] };
    }
    // Event references cannot be mapped safely to a task or chat on mobile.
    return;
  }
  if (!call.conversationId || !safeId(call.conversationId)) return;
  const chat = await client.get(call.conversationId, 1);
  if (chat.conversationId !== call.conversationId) return;
  let status: MobileMessageKey = 'calls.sourceChat';
  if (call.category === 'approval_pending') {
    status = 'calls.unverified';
    if (call.runId && call.approvalId && chat.runId === call.runId) {
      if (pending(chat).some((request) => request.id === call.approvalId)) status = 'calls.pending';
      else if (
        chat.events.some(
          ({ runId, event }, index) =>
            runId === call.runId &&
            event.type === 'approval_required' &&
            event.request.id === call.approvalId &&
            chat.events
              .slice(index + 1)
              .some(
                (later) =>
                  later.runId === runId &&
                  later.event.type === 'approval_resolved' &&
                  later.event.approvalRef === event.approvalRef,
              ),
        )
      )
        status = 'calls.notPending';
    }
  }
  return {
    kind: 'chat',
    id: chat.conversationId,
    ...(chat.title && { title: chat.title }),
    status,
  };
}

export async function cancelReminder(
  client: Pick<ChatClientInstance, 'cancelVoiceCall'>,
  call: Reminder,
): Promise<Reminder | undefined> {
  if (call.state !== 'scheduled' || !/^vc_[a-f0-9]{32}$/.test(call.callId)) return;
  const receipt = reminder(await client.cancelVoiceCall(call.callId));
  if (!receipt || receipt.callId !== call.callId || receipt.state === 'scheduled') return;
  return receipt;
}
