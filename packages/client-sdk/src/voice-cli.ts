import { parseArgs } from 'node:util';
import {
  voiceCallEventCategories,
  voiceCallRecordStates,
  voiceCallQuietModes,
  type VoiceCallListQuery,
  type VoiceCallRecord,
  type VoiceCallSettings,
} from '@hi-harness/contracts';
import type { createChatClient } from './chat.js';
import { GatewayClientError } from './client.js';

export const voiceUsage = `hh voice status
  hh voice list [--state active|all|STATE] [--conversation ID] [--limit 1..100] [--cursor OFFSET]
  hh voice info <callId>
  hh voice cancel <callId>                                  Cancel one scheduled call
  Voice states: ${voiceCallRecordStates.join(', ')}`;

const callId = /^vc_[a-f0-9]{32}$/;
const conversationId = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
const offset = (value: string) =>
  /^(0|[1-9][0-9]*)$/.test(value) && Number.isSafeInteger(Number(value));
const usage = () => new Error('Usage: ' + voiceUsage);

function listQuery(args: string[]): VoiceCallListQuery {
  const option = { type: 'string' } as const;
  try {
    const { values, tokens } = parseArgs({
      args,
      tokens: true,
      options: { state: option, conversation: option, limit: option, cursor: option },
    });
    // Duplicate flags can silently widen a conversation or status filter.
    if (tokens.length !== Object.keys(values).length) throw usage();
    const { state = 'active', conversation, limit, cursor } = values;
    if (
      state !== 'all' &&
      state !== 'active' &&
      !voiceCallRecordStates.some((item) => item === state)
    )
      throw usage();
    if (conversation !== undefined && !conversationId.test(conversation)) throw usage();
    if (limit !== undefined && (!offset(limit) || Number(limit) < 1 || Number(limit) > 100))
      throw usage();
    if (cursor !== undefined && !offset(cursor)) throw usage();
    return {
      ...(state !== 'all' && { state: state as 'active' | VoiceCallRecord['state'] }),
      ...(conversation && { conversationId: conversation }),
      ...(limit && { limit: Number(limit) }),
      ...(cursor && { cursor }),
    };
  } catch {
    throw usage();
  }
}

function clock(hour: number, minute: number) {
  if (
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59
  )
    throw new Error('Invalid quiet hours');
  return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
}

// Allowlist individual fields. Settings also include the destination phone number,
// provider configuration and secret metadata, which do not belong in shell logs.
function settingsView(settings: VoiceCallSettings) {
  const { enabled, phoneNumberVerified, events, quietHours, provider } = settings;
  const { approvalPending, approvalDelayMinutes, urgentAlert, taskAttention } = events;
  const { mode } = quietHours;
  if (
    ![enabled, phoneNumberVerified, approvalPending, urgentAlert, taskAttention].every(
      (value) => typeof value === 'boolean',
    ) ||
    !Number.isSafeInteger(approvalDelayMinutes) ||
    !voiceCallQuietModes.includes(mode)
  )
    throw new Error('Invalid voice settings');
  return {
    enabled,
    phoneNumberVerified,
    providerSelected: !!provider,
    events: { approvalPending, approvalDelayMinutes, urgentAlert, taskAttention },
    quietHours:
      mode === 'custom'
        ? {
            mode,
            start: clock(quietHours.quietStart, quietHours.quietStartMinute),
            end: clock(quietHours.quietEnd, quietHours.quietEndMinute),
          }
        : { mode },
  };
}

function timestamp(value: string) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))
    throw new Error('Invalid timestamp');
  return new Date(value).toISOString();
}

function recordView(record: VoiceCallRecord) {
  const { callId: id, category, state, triggerSource, conversationId: conversation } = record;
  if (
    typeof id !== 'string' ||
    !callId.test(id) ||
    !voiceCallEventCategories.includes(category) ||
    !voiceCallRecordStates.includes(state) ||
    !['agent_request', 'test', 'policy'].includes(triggerSource)
  )
    throw new Error('Invalid voice call record');
  return {
    callId: id,
    category,
    state,
    triggerSource,
    canCancel: state === 'scheduled',
    ...(typeof conversation === 'string' &&
      conversationId.test(conversation) && { conversationId: conversation }),
    scheduledFor: timestamp(record.scheduledFor),
    createdAt: timestamp(record.createdAt),
    updatedAt: timestamp(record.updatedAt),
    ...(record.attemptedAt && { attemptedAt: timestamp(record.attemptedAt) }),
    ...(record.completedAt && { completedAt: timestamp(record.completedAt) }),
  };
}

export async function voiceCommand(
  command: string | undefined,
  args: string[],
  client: () => ReturnType<typeof createChatClient>,
) {
  const [id] = args;
  const query = command === 'list' ? listQuery(args) : undefined;
  if (
    !(
      query ||
      (command === 'status' && !args.length) ||
      ((command === 'info' || command === 'cancel') && args.length === 1 && id && callId.test(id))
    )
  )
    throw usage();
  const chat = client();
  try {
    if (command === 'status')
      return { ok: true, result: settingsView(await chat.voiceCallSettings()) };
    if (query) {
      const { items, nextCursor } = await chat.voiceCallRecords(query);
      if (nextCursor !== undefined && (typeof nextCursor !== 'string' || !offset(nextCursor)))
        throw new Error('Invalid cursor');
      return {
        ok: true,
        result: { items: items.map(recordView), ...(nextCursor && { nextCursor }) },
      };
    }
    const call = recordView(
      await (command === 'info' ? chat.voiceCallRecord(id!) : chat.cancelVoiceCall(id!)),
    );
    if (call.callId !== id) throw new Error('Unexpected call ID');
    if (command === 'info') return { ok: true, result: call };
    const status =
      call.state === 'cancelled'
        ? 'cancelled'
        : call.state === 'unknown_outcome'
          ? 'unknown_outcome'
          : ['dialing', 'placed', 'answered', 'unanswered'].includes(call.state)
            ? 'too_late'
            : 'not_cancelled';
    return { ok: status === 'cancelled', result: { status, call } };
  } catch (error) {
    // The provider message and transport can include personal details. A lost
    // cancellation receipt does not authorize a second write.
    const hint =
      command === 'cancel'
        ? 'Cancellation unconfirmed. Check hh voice info before retrying.'
        : 'Could not read voice reminders.';
    throw new Error(hint + (error instanceof GatewayClientError ? ' HTTP ' + error.status : ''));
  }
}
