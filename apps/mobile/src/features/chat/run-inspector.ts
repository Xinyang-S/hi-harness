import type { DerivedRunStep } from './chat-projection';

export type StepFilter = 'all' | 'failed' | 'running';
export const stepPageSize = 12;
export const textPageSize = 800;
export const queryLimit = 120;
export interface TextMatch {
  start: number;
  end: number;
}

// Keep source offsets even when folding case would change a string's length.
function literal(raw: string) {
  const query = raw.trim();
  return query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu') : null;
}

function findMatch(text: string | undefined, pattern: RegExp | null, from = 0): TextMatch | null {
  if (!text || !pattern) return null;
  pattern.lastIndex = from;
  const match = pattern.exec(text);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}

export function nextMatch(text: string, query: string, from: number) {
  const pattern = literal(query);
  return findMatch(text, pattern, from) ?? findMatch(text, pattern);
}

export function filterSteps(steps: readonly DerivedRunStep[], query: string, filter: StepFilter) {
  const pattern = literal(query);
  const counts = { all: 0, running: 0, failed: 0 };
  const rows = steps.flatMap((step, index) => {
    const input = findMatch(step.detail, pattern);
    const output = findMatch(step.output, pattern);
    if (pattern && !input && !output && !findMatch(step.title, pattern)) return [];
    counts.all++;
    if (step.status !== 'done') counts[step.status]++;
    if (filter !== 'all' && step.status !== filter) return [];
    return [{ step, index, input, output }];
  });
  return { rows, counts };
}

export type StepRow = ReturnType<typeof filterSteps>['rows'][number];

function boundary(text: string, offset: number) {
  if (offset <= 0) return 0;
  if (offset >= text.length) return text.length;
  const a = text.charCodeAt(offset - 1);
  const b = text.charCodeAt(offset);
  // Keep CRLF pairs and UTF-16 surrogate pairs on a single page.
  return (a === 13 && b === 10) || (a >= 0xd800 && a <= 0xdbff && b >= 0xdc00 && b <= 0xdfff)
    ? offset - 1
    : offset;
}

// Keep only the displayed range and the active match, even for very long results.
export function textRange(text: string, anchor = 0, backward = false) {
  const cursor = boundary(text, anchor);
  return backward
    ? { start: boundary(text, cursor - textPageSize), end: cursor }
    : { start: cursor, end: boundary(text, cursor + textPageSize) };
}

export function matchRange(text: string, hit: TextMatch | null) {
  return textRange(text, hit && text.length > textPageSize ? Math.max(0, hit.start - 64) : 0);
}
