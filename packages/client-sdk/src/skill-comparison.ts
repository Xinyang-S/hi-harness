// Preserve every line ending, including a missing newline at EOF. With JSON
// output the caller can reconstruct the exact text from these changes.
function lines(text: string) {
  return text.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/gu) ?? [];
}

interface Change {
  fromLine: number;
  toLine: number;
  removed: string[];
  added: string[];
}

/** Return only differing lines. Avoid quadratic work for large rewrites. */
export function compareSkillText(before: string, after: string) {
  if (Buffer.byteLength(before) > 1024 * 1024 || Buffer.byteLength(after) > 1024 * 1024)
    throw new Error(
      'Comparison supports up to 1 MiB per document. Use hh skill show for each source.',
    );
  if (before === after) return { identical: true, detail: 'lines', changes: [] };
  const left = lines(before);
  const right = lines(after);
  let i = 0;
  while (i < left.length && left[i] === right[i]) i++;
  let j = i;
  let a = left.length;
  let b = right.length;
  while (a > i && b > j && left[a - 1] === right[b - 1]) {
    a--;
    b--;
  }
  const width = b - j + 1;
  const cells = (a - i + 1) * width;
  if (cells > 500_000)
    return {
      identical: false,
      detail: 'range',
      changes: [
        { fromLine: i + 1, toLine: j + 1, removed: left.slice(i, a), added: right.slice(j, b) },
      ],
    };

  // Each cell holds the longest common subsequence length from (x, y) to the end.
  const lengths = new Uint32Array(cells);
  const at = (x: number, y: number) => (a - x) * width + (b - y);
  for (let x = a - 1; x >= i; x--) {
    for (let y = b - 1; y >= j; y--) {
      lengths[at(x, y)] =
        left[x] === right[y]
          ? 1 + lengths[at(x + 1, y + 1)]!
          : Math.max(lengths[at(x + 1, y)]!, lengths[at(x, y + 1)]!);
    }
  }
  const changes: Change[] = [];
  while (i < a || j < b) {
    if (i < a && j < b && left[i] === right[j]) {
      i++;
      j++;
      continue;
    }
    const startLeft = i;
    const startRight = j;
    while (i < a || j < b) {
      if (i < a && j < b && left[i] === right[j]) break;
      if (j >= b || (i < a && lengths[at(i + 1, j)]! >= lengths[at(i, j + 1)]!)) i++;
      else j++;
    }
    changes.push({
      fromLine: startLeft + 1,
      toLine: startRight + 1,
      removed: left.slice(startLeft, i),
      added: right.slice(startRight, j),
    });
  }
  return { identical: false, detail: 'lines', changes };
}
