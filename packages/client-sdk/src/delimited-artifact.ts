import type { ConversationArtifact } from '@hi-harness/contracts';

export interface DelimitedTable {
  readonly kind: 'table';
  readonly rows: readonly (readonly string[])[];
  readonly columnCount: number;
}

type FileInfo = Pick<ConversationArtifact, 'title' | 'path' | 'subtype'>;

/**
 * Interpret an already authorized text preview. Never read the path or normalize cell values.
 * An unsupported or oversized grid must still let the caller display the original text.
 */
export function parseDelimitedArtifact(
  file: FileInfo,
  text: string,
): DelimitedTable | { kind: 'invalid' | 'limit' } | undefined {
  const extension = file.path
    ? file.path.split('.').pop()
    : file.subtype || file.title.split('.').pop();
  const format = extension?.toLowerCase();
  if (format !== 'csv' && format !== 'tsv') return undefined;
  const delimiter = format === 'tsv' ? '\t' : ',';
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (text.length === start) return undefined;
  if (text.length > 1024 * 1024) return { kind: 'limit' };

  const rows: string[][] = [];
  let columnCount = 0;
  let cellCount = 0;
  let row: string[] = [];
  let cursor = start;
  for (;;) {
    if (cellCount >= 100_000 || rows.length >= 10_000 || row.length >= 128) {
      return { kind: 'limit' };
    }
    let value = '';
    if (text[cursor] === '"') {
      cursor++;
      for (;;) {
        const end = text.indexOf('"', cursor);
        if (end < 0) return { kind: 'invalid' };
        value += text.slice(cursor, end);
        cursor = end + 1;
        if (text[cursor] !== '"') break;
        value += '"';
        cursor++;
        if (value.length > 8192) return { kind: 'limit' };
      }
    } else {
      const from = cursor;
      while (
        cursor < text.length &&
        text[cursor] !== delimiter &&
        text[cursor] !== '\n' &&
        text[cursor] !== '\r'
      ) {
        if (text[cursor] === '"') return { kind: 'invalid' };
        cursor++;
      }
      value = text.slice(from, cursor);
    }
    if (value.length > 8192) return { kind: 'limit' };
    row.push(value);
    cellCount++;
    const separator = text[cursor++];
    if (separator === delimiter) continue;
    if (separator !== undefined && separator !== '\r' && separator !== '\n') {
      return { kind: 'invalid' };
    }
    rows.push(row);
    columnCount = Math.max(columnCount, row.length);
    row = [];
    if (separator === '\r' && text[cursor] === '\n') cursor++;
    if (cursor >= text.length) break;
  }
  return { kind: 'table', rows, columnCount };
}

/** Return source record indices so numbering survives filtering and embedded line breaks. */
export function filterDelimitedRows(table: DelimitedTable, query: string, header: boolean) {
  const term = query.trim().toLowerCase();
  const indices: number[] = [];
  table.rows.forEach((row, index) => {
    if (header && index === 0) return;
    if (!term || row.some((value) => value.toLowerCase().includes(term))) indices.push(index);
  });
  return indices;
}
