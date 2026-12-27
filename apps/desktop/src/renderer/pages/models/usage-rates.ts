import type { ModelUsageTotals } from '@hi-harness/contracts';

export const rateFields = ['input', 'reads', 'writes', 'output'] as const;
export type RateField = (typeof rateFields)[number];
export type Rates = Record<RateField, string>;

export const emptyRates: Rates = { input: '', reads: '', writes: '', output: '' };

export type TokenSplit = Record<RateField, number>;

export function splitTokens(totals: ModelUsageTotals): TokenSplit | undefined {
  const { inputTokens, outputTokens, cachedInputTokens, cacheWriteTokens } = totals;
  if (!totals.usageCalls || inputTokens === null || outputTokens === null) return;
  const reads = cachedInputTokens ?? 0;
  const writes = cacheWriteTokens ?? 0;
  if (
    ![inputTokens, outputTokens, reads, writes].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    reads + writes > inputTokens
  )
    return;
  // The normalized input includes both cache categories. Reasoning is already in output.
  return { input: inputTokens - reads - writes, reads, writes, output: outputTokens };
}

// Store millionths of one unit per million tokens. Keep exact integer amounts through subtraction.
function rate(value: string) {
  const text = value.trim();
  if (!/^(?:\d{1,9}(?:\.\d{0,6})?|\.\d{1,6})$/.test(text)) return;
  const [integer = '', fraction = ''] = text.split('.');
  return BigInt(integer + fraction.padEnd(6, '0'));
}

export function estimate(split: TokenSplit, rates: Rates) {
  const input = rate(rates.input);
  const output = rate(rates.output);
  const reads = rates.reads.trim() ? rate(rates.reads) : input;
  const writes = rates.writes.trim() ? rate(rates.writes) : input;
  const parsed = { input, reads, writes, output };
  const invalid = rateFields.filter((field) => rates[field].trim() && parsed[field] === undefined);
  if (input === undefined || reads === undefined || writes === undefined || output === undefined)
    return { invalid };
  const amounts = {
    input: input * BigInt(split.input),
    reads: reads * BigInt(split.reads),
    writes: writes * BigInt(split.writes),
    output: output * BigInt(split.output),
  };
  return {
    invalid,
    amounts,
    total: amounts.input + amounts.reads + amounts.writes + amounts.output,
  };
}

export function formatAmount(amount: bigint, language: string) {
  const absolute = amount < 0n ? -amount : amount;
  const fraction = String(absolute % 1_000_000_000_000n)
    .padStart(12, '0')
    .replace(/0+$/, '');
  const units = (absolute / 1_000_000_000_000n).toLocaleString(language);
  // Both supported display languages use a decimal point.
  return (amount < 0n ? '−' : '') + units + (fraction ? '.' + fraction : '');
}
