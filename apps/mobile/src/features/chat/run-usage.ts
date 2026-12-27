import type { ChatSnapshot, ConversationRun, ConversationRunSummary } from '@hi-harness/contracts';
import type { deriveRunHistory } from './chat-projection';

export type HistoryRow = ReturnType<typeof deriveRunHistory>[number];
type UsageSource = Pick<ConversationRunSummary, 'status' | 'tokenUsage'>;

const count = (n: number | undefined): n is number =>
  Number.isSafeInteger(n) && n !== undefined && n >= 0;

export function reportedUsage(run?: UsageSource) {
  const u = run?.tokenUsage;
  if (!u || !count(u.totalTokens) || !count(u.inputTokens) || !count(u.outputTokens)) return;
  const subset = (n: number | undefined, maximum: number) =>
    count(n) && n <= maximum ? n : undefined;
  return {
    total: u.totalTokens,
    input: u.inputTokens,
    output: u.outputTokens,
    cached: subset(u.cachedInputTokens, u.inputTokens),
    written: subset(u.cacheWriteTokens, u.inputTokens),
    reasoning: subset(u.reasoningOutputTokens, u.outputTokens),
    live:
      run.status === 'running' || run.status === 'starting' || run.status === 'awaiting_approval',
  };
}

// The history projection deduplicates overlapping pages. A forwarded Goal update belongs to
// its source conversation and must not add to this conversation's total.
export function runUsageOverview(rows: readonly HistoryRow[], highestFirst: boolean) {
  let local = 0,
    reported = 0,
    total = 0,
    peak = 0,
    live = false;
  const entries = rows.map((row) => {
    const usage = reportedUsage(row.summary);
    if (row.summary) local++;
    if (usage) {
      reported++;
      total += usage.total;
      peak = Math.max(peak, usage.total);
      if (usage.live) live = true;
    }
    return { row, usage };
  });
  if (highestFirst) entries.sort((a, b) => (b.usage?.total ?? -1) - (a.usage?.total ?? -1));
  return {
    entries,
    local,
    reported,
    total: reported > 0 && count(total) ? total : undefined,
    peak,
    live,
  };
}

export function selectedUsage(
  chat: ChatSnapshot | null | undefined,
  detail: ConversationRun | null,
  runId: string | undefined,
  source: string | undefined,
) {
  if (!runId || !chat) return;
  const conversationId = source ?? chat.conversationId;
  if (detail?.runId === runId && detail.conversationId === conversationId)
    return reportedUsage(detail);
  if (conversationId !== chat.conversationId) return;
  return reportedUsage(chat.runs?.find((run) => run.runId === runId));
}
