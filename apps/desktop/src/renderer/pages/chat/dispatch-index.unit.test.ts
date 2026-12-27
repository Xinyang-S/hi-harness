import assert from 'node:assert/strict';
import test from 'node:test';
import type { SidechatSummary, SidechatDispatchReview } from '@hi-harness/contracts';
import { dispatchIndex, matchesDispatch } from './dispatch-index.js';

const receivedAt = '2026-01-03T02:03:04Z';
const row = (conversationId: string, reportMessageId?: string): SidechatSummary => ({
  conversationId,
  title: 'Review',
  createdAt: receivedAt,
  profileId: 'codex',
  folderId: null,
  archived: false,
  sidechatOrigin: 'hh',
  status: 'running',
  handoff: reportMessageId
    ? {
        status: 'reported',
        turnId: 'turn-' + conversationId,
        receivedAt,
        reportedAt: receivedAt,
        reportMessageId,
      }
    : { status: 'received', turnId: 'turn-' + conversationId, receivedAt },
});

test('only a recorded citation attaches review actions to a report, regardless of newer turns and matching titles', () => {
  const index = dispatchIndex([
    row('first', 'report'),
    row('second', 'report'),
    row('other', 'separate'),
    row('received'),
    { ...row('unconfirmed', 'report'), handoff: { status: 'pending' } },
    { ...row('hidden', 'report'), archived: true },
    { ...row('external', 'report'), sidechatOrigin: 'external' },
  ]);
  assert.deepEqual(
    index.reports.get('report')?.map((item) => item.conversationId),
    ['first', 'second'],
  );
  assert.deepEqual(
    index.available.map((item) => item.conversationId),
    ['first', 'second', 'other', 'received'],
  );
  assert.equal(index.reports.has('Review'), false);
  assert.equal(index.reports.has('unrelated'), false);
});

test('a late response must belong to the selected worker, turn and first report', () => {
  const candidate = dispatchIndex([row('first', 'report')]).available[0]!;
  const handoff = {
    status: 'reported',
    turnId: candidate.turnId,
    receivedAt,
    reportedAt: receivedAt,
    reportMessageId: 'report',
  } as const;
  const review: SidechatDispatchReview = { conversationId: 'first', handoff, status: 'succeeded' };
  assert.equal(matchesDispatch(candidate, review), true);
  assert.equal(matchesDispatch(candidate, { ...review, conversationId: 'other' }), false);
  assert.equal(
    matchesDispatch(candidate, { ...review, handoff: { ...handoff, turnId: 'other' } }),
    false,
  );
  assert.equal(
    matchesDispatch(candidate, { ...review, handoff: { ...handoff, reportMessageId: 'unknown' } }),
    false,
  );
});
