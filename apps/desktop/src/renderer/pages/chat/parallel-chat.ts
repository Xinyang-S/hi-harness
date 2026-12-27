import type { createChatClient } from '@hi-harness/client-sdk';
import type { ChatSnapshot, SidechatWorkspace } from '@hi-harness/contracts';

export type PanelClient = Pick<
  ReturnType<typeof createChatClient>,
  'createHistoryDraft' | 'send' | 'get'
>;
export type Participant = SidechatWorkspace['sources'][number];
export type Branch = Participant & {
  clientConversationId: string;
  clientMessageId: string;
  conversationId?: string;
  messageId?: string;
  phase: 'sending' | 'accepted' | 'unconfirmed' | 'unavailable' | 'changed';
};

export function newBranches(sources: readonly Participant[]): Branch[] {
  if (
    sources.length < 2 ||
    sources.length > 3 ||
    new Set(sources.map((s) => s.profileId)).size !== sources.length
  )
    throw new Error('invalid_participants');
  return sources.map(({ profileId, kind }) => ({
    profileId,
    kind,
    clientConversationId: crypto.randomUUID(),
    clientMessageId: crypto.randomUUID(),
    phase: 'sending',
  }));
}

// Keep both client IDs across a lost draft or message response. A confirmed
// sibling is never part of a retry.
export async function sendBranch(
  client: PanelClient,
  branch: Branch,
  text: string,
  current: () => boolean,
): Promise<Branch> {
  if (branch.phase !== 'sending' && branch.phase !== 'unconfirmed') return branch;
  let draft: ChatSnapshot;
  try {
    draft = await client.createHistoryDraft(branch.profileId, branch.clientConversationId, {
      permission: 'ask',
    });
  } catch (error) {
    const unavailable =
      error instanceof Error &&
      ['unavailable', 'invalid_request', 'sidechat_model_required'].includes(error.message);
    return { ...branch, phase: unavailable ? 'unavailable' : 'unconfirmed' };
  }
  if (
    !current() ||
    draft.purpose !== 'history' ||
    draft.profileId !== branch.profileId ||
    draft.kind !== branch.kind ||
    (branch.conversationId && draft.conversationId !== branch.conversationId)
  )
    return { ...branch, phase: 'changed' };
  const next = { ...branch, conversationId: draft.conversationId };
  const prior = draft.messages.find(
    (m) => m.role === 'user' && m.clientMessageId === branch.clientMessageId,
  );
  if (prior) return { ...next, messageId: prior.id, phase: 'accepted' };
  if (draft.permission !== 'ask' || draft.messages.length || draft.hasEarlier)
    return { ...next, phase: 'changed' };
  try {
    const receipt = await client.send(draft.conversationId, text, branch.clientMessageId, {
      response: 'receipt',
    });
    return { ...next, phase: 'accepted', messageId: receipt.messageId };
  } catch {
    return { ...next, phase: 'unconfirmed' };
  }
}

export type BranchResult = {
  status: 'waiting' | 'working' | 'action' | 'failed' | 'answered' | 'inspect' | 'offline';
  preview?: string;
};

export function branchResult(branch: Branch, view: ChatSnapshot): BranchResult {
  if (
    !branch.messageId ||
    view.purpose !== 'history' ||
    view.conversationId !== branch.conversationId ||
    view.profileId !== branch.profileId ||
    view.kind !== branch.kind
  )
    return { status: 'inspect' };
  const question = view.messages.find((m) => m.role === 'user' && m.id === branch.messageId);
  // Never attribute a later follow-up or a question from a tool to this submission.
  const reply =
    question?.runId &&
    [...view.messages]
      .reverse()
      .find(
        (m) =>
          m.role === 'assistant' &&
          m.runId === question.runId &&
          !m.userInputRequest &&
          m.text.trim(),
      );
  if (reply) {
    const preview = Array.from(reply.text.slice(0, 1202));
    return {
      status: 'answered',
      preview: preview.slice(0, 600).join('') + (preview.length > 600 ? '…' : ''),
    };
  }
  if (view.turnMessageId && view.turnMessageId !== branch.messageId) return { status: 'inspect' };
  if (question?.runId && view.runId && question.runId !== view.runId) return { status: 'inspect' };
  if (view.status === 'awaiting_approval' || view.userInputRequests?.length)
    return { status: 'action' };
  if (view.status === 'failed' || view.status === 'cancelled' || question?.preparationTimedOut)
    return { status: 'failed' };
  if (view.status === 'unknown_outcome' || view.status === 'succeeded')
    return { status: 'inspect' };
  if (view.status === 'running' || view.status === 'starting') return { status: 'working' };
  return { status: 'waiting' };
}
