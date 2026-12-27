type MarkdownNode = { type: string; identifier?: string; children?: MarkdownNode[] };

/** Index the rendered GFM rows once. Only inspect the selected row's cells,
 * keeping their original inline nodes and client-specific link handlers. */
export function readMarkdownTable<T>(
  table: T,
  contents: (nodes: T, tag: 'thead' | 'tbody' | 'tr' | 'th' | 'td') => T[],
) {
  const headers = contents(table, 'thead')
    .flatMap((head) => contents(head, 'tr'))
    .flatMap((row) => contents(row, 'th'));
  const rows = contents(table, 'tbody').flatMap((body) => contents(body, 'tr'));
  if (!headers.length || !rows.length) return;
  return (index: number) => {
    const current = Math.min(Math.max(index, 0), rows.length - 1);
    const values = contents(rows[current]!, 'td');
    return {
      current,
      count: rows.length,
      cells: headers.map((header, column) => ({ header, value: values[column] })),
    };
  };
}

export function markdownRowKey(key: string, row: { current: number; count: number }) {
  switch (key) {
    case 'ArrowLeft':
      return Math.max(row.current - 1, 0);
    case 'ArrowRight':
      return Math.min(row.current + 1, row.count - 1);
    case 'Home':
      return 0;
    case 'End':
      return row.count - 1;
  }
}

/** Observe the scroll viewport and table independently. Late images and
 * streamed text can change the table without resizing the chat column. */
export function observeMarkdownTable(viewport: unknown, changed: (overflow: boolean) => void) {
  // The SDK also loads in clients without DOM types or a browser viewport.
  if (typeof HTMLDivElement === 'undefined' || !(viewport instanceof HTMLDivElement)) return;
  const table = viewport.querySelector('table');
  if (!table) return;
  const measure = () => {
    const overflow = viewport.scrollWidth > viewport.clientWidth;
    // WebKit can retain a previous scroll offset when a table starts to fit.
    if (!overflow && viewport.scrollLeft !== 0) viewport.scrollLeft = 0;
    changed(overflow);
  };
  measure();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(measure);
  observer.observe(viewport);
  observer.observe(table);
  return () => observer.disconnect();
}

// GFM appends "-2", "-3", etc. to repeated reference IDs. Use numeric labels internally
// so a user label such as "a-2" cannot collide with the second reference to "a".
export function numberFootnoteIdentifiers() {
  return (tree: MarkdownNode) => {
    const ids = new Map<string, string>();
    function numberReferences(node: MarkdownNode) {
      if (node.type === 'footnoteDefinition' || node.type === 'footnoteReference') {
        const label = node.identifier!;
        if (!ids.has(label)) ids.set(label, String(ids.size + 1));
        node.identifier = ids.get(label)!;
      }
      node.children?.forEach(numberReferences);
    }
    numberReferences(tree);
  };
}
