export type ProfileChoice = 'draft' | 'latest';
type Edit = { start: number; end: number; lines: string[]; side: ProfileChoice };
export type ProfileChange = {
  start: number;
  end: number;
  original: string[];
  draft: string[];
  latest: string[];
};
export type ProfileComparison = {
  source: string[];
  changes: ProfileChange[];
  wholeDocument: boolean;
};

const lines = (text: string) => (text ? text.replaceAll('\r\n', '\n').split('\n') : []);
export const identical = (a: string[], b: string[]) =>
  a.length === b.length && a.every((line, index) => line === b[index]);

// Anchor matching edges first. Repeated lines at either end are common in Markdown lists.
function edits(source: string[], next: string[], side: ProfileChoice): Edit[] | null {
  let start = 0;
  let a = source.length;
  let b = next.length;
  while (start < a && start < b && source[start] === next[start]) start++;
  while (start < a && start < b && source[a - 1] === next[b - 1]) {
    a--;
    b--;
  }
  if (start === a && start === b) return [];
  const width = b - start + 1;
  const size = (a - start + 1) * width;
  // Bound the longest common subsequence table and keep a manual fallback for dense edits.
  if (size > 500_000) return null;
  const matches = new Uint16Array(size);
  const cell = (i: number, j: number) => (i - start) * width + j - start;
  for (let i = a - 1; i >= start; i--) {
    for (let j = b - 1; j >= start; j--) {
      matches[cell(i, j)] =
        source[i] === next[j]
          ? 1 + matches[cell(i + 1, j + 1)]!
          : Math.max(matches[cell(i + 1, j)]!, matches[cell(i, j + 1)]!);
    }
  }

  const changes: Edit[] = [];
  let i = start;
  let j = start;
  while (i < a || j < b) {
    if (i < a && j < b && source[i] === next[j]) {
      i++;
      j++;
      continue;
    }
    const from = i;
    const first = j;
    while ((i < a || j < b) && (i === a || j === b || source[i] !== next[j])) {
      if (j === b || (i < a && matches[cell(i + 1, j)]! >= matches[cell(i, j + 1)]!)) i++;
      else j++;
    }
    changes.push({ start: from, end: i, lines: next.slice(first, j), side });
  }
  return changes;
}

export function compareProfile(original: string, mine: string, saved: string): ProfileComparison {
  const source = lines(original);
  const draft = lines(mine);
  const latest = lines(saved);
  const left = edits(source, draft, 'draft');
  const right = edits(source, latest, 'latest');
  const whole = (): ProfileComparison => ({
    source,
    changes: [{ start: 0, end: source.length, original: source, draft, latest }],
    wholeDocument: true,
  });
  if (!left || !right) return whole();

  const all = [...left, ...right].sort((a, b) => a.start - b.start);
  const changes: ProfileChange[] = [];
  for (let i = 0; i < all.length; ) {
    const { start } = all[i]!;
    let end = all[i]!.end;
    let next = i + 1;
    // Group intersecting replacements and insertions sharing an anchor. Changes
    // on adjacent lines stay independent.
    while (next < all.length && (all[next]!.start < end || all[next]!.start === start)) {
      end = Math.max(end, all[next++]!.end);
    }
    const group = all.slice(i, next);
    function apply(side: ProfileChoice) {
      let pos = start;
      const result: string[] = [];
      for (const edit of group) {
        if (edit.side !== side) continue;
        result.push(...source.slice(pos, edit.start), ...edit.lines);
        pos = edit.end;
      }
      return result.concat(source.slice(pos, end));
    }
    changes.push({
      start,
      end,
      original: source.slice(start, end),
      draft: apply('draft'),
      latest: apply('latest'),
    });
    if (changes.length > 40) return whole();
    i = next;
  }
  return { source, changes, wholeDocument: false };
}

export function initialChoice(change: ProfileChange): ProfileChoice | undefined {
  if (identical(change.draft, change.original)) return 'latest';
  if (identical(change.latest, change.original) || identical(change.draft, change.latest))
    return 'draft';
  return;
}

export function mergeProfile(
  comparison: ProfileComparison,
  choices: (ProfileChoice | undefined)[],
) {
  const result: string[] = [];
  let position = 0;
  for (const [index, change] of comparison.changes.entries()) {
    const choice = choices[index];
    if (!choice) return undefined;
    result.push(...comparison.source.slice(position, change.start), ...change[choice]);
    position = change.end;
  }
  return result.concat(comparison.source.slice(position)).join('\n');
}
