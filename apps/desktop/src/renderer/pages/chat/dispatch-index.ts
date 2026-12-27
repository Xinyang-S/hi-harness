import type { SidechatSummary, SidechatDispatchReview } from '@hi-harness/contracts';

export interface DispatchCandidate {
  conversationId: string;
  turnId: string;
  title: string;
  receivedAt: string;
  reportMessageId?: string;
}

/** Only the committed report ID is evidence. Titles and current turn status can both change. */
export function dispatchIndex(sessions: readonly SidechatSummary[]) {
  const available: DispatchCandidate[] = [];
  const reports = new Map<string, DispatchCandidate[]>();
  for (const session of sessions) {
    const h = session.handoff;
    if (
      session.archived ||
      session.external ||
      session.sidechatOrigin !== 'hh' ||
      !h ||
      h.status === 'pending'
    )
      continue;
    const reportMessageId = h.status === 'reported' ? h.reportMessageId : undefined;
    const candidate = {
      conversationId: session.conversationId,
      title: session.title,
      turnId: h.turnId,
      receivedAt: h.receivedAt,
      ...(reportMessageId && { reportMessageId }),
    };
    available.push(candidate);
    if (reportMessageId) {
      const group = reports.get(reportMessageId) ?? [];
      group.push(candidate);
      reports.set(reportMessageId, group);
    }
  }
  return { available, reports };
}

export function matchesDispatch(
  candidate: Pick<DispatchCandidate, 'conversationId' | 'turnId' | 'reportMessageId'>,
  review: SidechatDispatchReview,
) {
  return (
    review.conversationId === candidate.conversationId &&
    review.handoff.turnId === candidate.turnId &&
    (!candidate.reportMessageId ||
      (review.handoff.status === 'reported' &&
        review.handoff.reportMessageId === candidate.reportMessageId))
  );
}
