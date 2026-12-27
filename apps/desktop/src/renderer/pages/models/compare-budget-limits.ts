import { backgroundBudgetLimits, type BackgroundBudgetSnapshot } from '@hi-harness/contracts';

type Report = Pick<BackgroundBudgetSnapshot, 'usedTokens' | 'usage'>;
export const largestLimit = backgroundBudgetLimits[backgroundBudgetLimits.length - 1]!;

function count(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 0;
}

// Use the account's current cycle. Calendar reports are filtered to one assistant
// and have different boundaries. Never add user, unclassified or cached tokens.
export function compareBudgetLimits(snapshot: Report, input: string) {
  const extra = input === '' ? 0 : Number(input);
  if (!/^\d*$/.test(input) || !count(extra) || extra > largestLimit)
    return { kind: 'invalid' } as const;
  const { calls, usageCalls, totalTokens } = snapshot.usage.background;
  const used = snapshot.usedTokens;
  if (
    !count(calls) ||
    !count(usageCalls) ||
    usageCalls > calls ||
    !count(used) ||
    (calls === 0 ? used !== 0 : usageCalls === 0 || used !== totalTokens) ||
    !count(used + extra)
  )
    return { kind: 'missing' } as const;
  const total = used + extra;
  return {
    kind: 'ready',
    used,
    extra,
    total,
    missing: calls - usageCalls,
    options: backgroundBudgetLimits.map((limit) => ({
      limit,
      delta: limit - total,
      fraction: Math.min(total / limit, 1),
    })),
  } as const;
}
