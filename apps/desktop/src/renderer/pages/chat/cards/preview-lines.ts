// Exact line alignment uses at most (2,001 ** 2) two-byte cells per comparison.
export const previewLimits = { characters: 120000, lines: 2000 };

export function previewLines(text: string): string[] | undefined {
  if (text.length > previewLimits.characters) return;
  if (!text) return [];
  const lines = text.split(/\r\n?|\n/u, previewLimits.lines + 1);
  return lines.length <= previewLimits.lines ? lines : undefined;
}

export type ComparedLine =
  | { kind: 'same'; text: string; before: number; after: number }
  | { kind: 'removed'; text: string; before: number }
  | { kind: 'added'; text: string; after: number };

export function compareLines(baseline: readonly string[], current: readonly string[]) {
  if (baseline.length > previewLimits.lines || current.length > previewLimits.lines)
    throw new RangeError('Too many preview lines');
  // Intern lines so repeated long strings are compared once, outside the alignment loop.
  const ids = new Map<string, number>();
  const token = (line: string) => {
    const found = ids.get(line);
    if (found !== undefined) return found;
    const next = ids.size;
    ids.set(line, next);
    return next;
  };
  const left = baseline.map(token);
  const right = current.map(token);
  const stride = right.length + 1;
  const common = new Uint16Array((left.length + 1) * stride);
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      const k = i * stride + j;
      common[k] =
        left[i] === right[j]
          ? 1 + common[k + stride + 1]!
          : Math.max(common[k + stride]!, common[k + 1]!);
    }
  }

  const lines: ComparedLine[] = [];
  let removed = 0,
    added = 0;
  let i = 0,
    j = 0;
  while (i < left.length || j < right.length) {
    const k = i * stride + j;
    if (i < left.length && j < right.length && left[i] === right[j]) {
      lines.push({ kind: 'same', text: baseline[i]!, before: i + 1, after: j + 1 });
      i++;
      j++;
    } else if (j === right.length || (i < left.length && common[k + stride]! >= common[k + 1]!)) {
      lines.push({ kind: 'removed', text: baseline[i]!, before: i + 1 });
      removed++;
      i++;
    } else {
      lines.push({ kind: 'added', text: current[j]!, after: j + 1 });
      added++;
      j++;
    }
  }

  // Merge overlapping context windows. A change never appears on two pages.
  const spans: { start: number; end: number }[] = [];
  lines.forEach((line, index) => {
    if (line.kind === 'same') return;
    const start = Math.max(0, index - 2);
    const end = Math.min(lines.length, index + 3);
    const last = spans.at(-1);
    if (last && last.end >= start) last.end = end;
    else spans.push({ start, end });
  });
  return { added, removed, groups: spans.map((s) => lines.slice(s.start, s.end)) };
}
