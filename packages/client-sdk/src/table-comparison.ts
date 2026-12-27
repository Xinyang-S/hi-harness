/** Fixed point keeps differences such as 0.3 - 0.1 exact, including on Hermes.
 * Nine integer and five fractional digits also leave headroom for signed deltas. */
const scale = 100_000;
const quantity = /^([+−-]?)([$€£¥]?)(0|[1-9]\d{0,8})(?:\.(\d{1,5}))?(%?)$/u;

interface Observation {
  label: string;
  raw: string;
  amount: number;
}
export interface TableSeries {
  title: string;
  unit: string;
  rows: readonly Observation[];
}

function simpleLabel(value: string) {
  // Labels are plain text. Leave links, code, images and markup in the source table.
  return value.length > 0 && value.length <= 80 && !/[\n\r\[\]<>*`~\\]/u.test(value);
}

export function tableSeries(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): TableSeries[] {
  if (
    headers.length < 2 ||
    headers.length > 12 ||
    rows.length < 2 ||
    rows.length > 60 ||
    rows.some((row) => row.length !== headers.length || row.some((cell) => cell.length > 128))
  )
    return [];
  const labels = rows.map((row) => row[0]!.trim());
  if (!labels.every(simpleLabel) || new Set(labels).size !== labels.length) return [];
  const names = headers.map((name) => (name.length <= 80 ? name.trim() : ''));
  const series: TableSeries[] = [];
  for (let i = 1; i < names.length; i++) {
    const title = names[i]!;
    if (!simpleLabel(title) || names.indexOf(title) !== names.lastIndexOf(title)) continue;
    const observations: Observation[] = [];
    let unit: string | undefined;
    for (const [index, row] of rows.entries()) {
      const raw = row[i]!.trim();
      const match = quantity.exec(raw);
      if (!match || (match[2] && match[5])) break;
      const suffix = match[2] || match[5] || '';
      if (unit !== undefined && unit !== suffix) break;
      unit = suffix;
      const magnitude = Number(match[3]) * scale + Number((match[4] ?? '').padEnd(5, '0'));
      const amount = match[1] === '-' || match[1] === '−' ? -magnitude : magnitude;
      observations.push({ label: labels[index]!, raw, amount });
    }
    if (observations.length === rows.length)
      series.push({ title, unit: unit!, rows: observations });
  }
  return series;
}

function difference(amount: number, unit: string) {
  const value = Math.abs(amount);
  const fraction = String(value % scale)
    .padStart(5, '0')
    .replace(/0+$/u, '');
  const sign = amount > 0 ? '+' : amount < 0 ? '−' : '';
  return (
    sign + (unit === '%' ? '' : unit) + Math.floor(value / scale) + (fraction ? '.' + fraction : '')
  );
}

/** One scale for the entire series, even when the extreme is on another page. */
export function compareTableRows(
  series: TableSeries,
  options: { baseline: string | undefined; ranked: boolean; page: number },
) {
  const baseline = series.rows.find((row) => row.label === options.baseline);
  const rows = series.rows.map((row) => ({ ...row, value: row.amount - (baseline?.amount ?? 0) }));
  if (options.ranked) rows.sort((a, b) => b.amount - a.amount);
  const low = Math.min(0, ...rows.map((row) => row.value));
  const high = Math.max(0, ...rows.map((row) => row.value));
  const span = high - low || 1;
  const zero = (-low / span) * 100;
  const pageSize = 8;
  const pages = Math.ceil(rows.length / pageSize);
  const page = Math.max(0, Math.min(options.page, pages - 1));
  return {
    pages,
    page,
    zero,
    baseline,
    points: series.unit === '%',
    rows: rows.slice(page * pageSize, (page + 1) * pageSize).map((row) => ({
      label: row.label,
      raw: row.raw,
      delta: baseline ? difference(row.value, series.unit) : undefined,
      left: ((Math.min(row.value, 0) - low) / span) * 100,
      width: (Math.abs(row.value) / span) * 100,
    })),
  };
}
