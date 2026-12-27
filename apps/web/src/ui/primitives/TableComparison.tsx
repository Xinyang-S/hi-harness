import { useState } from 'react';
import type { Components, ExtraProps } from 'react-markdown';
import { tableSeries, compareTableRows, type TableSeries } from '@hi-harness/client-sdk';
import { useCopy } from '../theme/index.js';

function readSeries(node: ExtraProps['node']) {
  // Consult the parsed GFM table. Never reparse HTML or ask the DOM for hidden link targets.
  if (!node || node.tagName !== 'table') return [];
  const rows: string[][] = [];
  for (const section of node.children) {
    if (section.type !== 'element' || !['thead', 'tbody'].includes(section.tagName)) continue;
    for (const tr of section.children) {
      if (tr.type !== 'element' || tr.tagName !== 'tr') continue;
      if (rows.length >= 61) return [];
      const row: string[] = [];
      for (const cell of tr.children) {
        if (cell.type !== 'element' || !['td', 'th'].includes(cell.tagName)) continue;
        if (row.length >= 12) return [];
        const text = cell.children[0];
        row.push(cell.children.length === 1 && text?.type === 'text' ? text.value : '');
      }
      rows.push(row);
    }
  }
  const [headers, ...body] = rows;
  return headers ? tableSeries(headers, body) : [];
}

export function withTableComparisons(components: Components): Components {
  const Table = components.table;
  if (!Table || typeof Table === 'string') return components;
  return {
    ...components,
    table: (props) => {
      const series = readSeries(props.node);
      return (
        <>
          <Table {...props} />
          {series.length > 0 && <Comparison series={series} />}
        </>
      );
    },
  };
}

function Comparison({ series }: { series: TableSeries[] }) {
  const t = useCopy();
  const [title, setTitle] = useState('');
  const [open, setOpen] = useState(false);
  const current = series.find((item) => item.title === title) ?? series[0]!;
  return (
    <div className="table-comparison">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('收起比较', 'Hide comparison') : t('比较数值', 'Compare values')}
      </button>
      {open && (
        <>
          <div className="table-comparison-tools">
            {series.map((item) => (
              <button
                type="button"
                key={item.title}
                aria-pressed={item === current}
                onClick={() => setTitle(item.title)}
              >
                {item.title}
              </button>
            ))}
          </div>
          <Chart key={current.title} series={current} />
        </>
      )}
    </div>
  );
}

function Chart({ series }: { series: TableSeries }) {
  const t = useCopy();
  const [baseline, setBaseline] = useState<string>();
  const [ranked, setRanked] = useState(false);
  const [page, setPage] = useState(0);
  const view = compareTableRows(series, { baseline, ranked, page });
  return (
    <>
      <div className="table-comparison-tools">
        <button
          type="button"
          aria-pressed={ranked}
          onClick={() => {
            setPage(0);
            setRanked(!ranked);
          }}
        >
          {t('从高到低', 'Highest first')}
        </button>
        {view.baseline && (
          <button type="button" onClick={() => setBaseline(undefined)}>
            {t('清除基准', 'Clear baseline')}
          </button>
        )}
      </div>
      <div aria-live="polite" className="table-comparison-caption">
        {view.baseline ? (
          <>
            {t('比较基准', 'Difference from')} <bdi>{view.baseline.label}</bdi> ({view.baseline.raw}
            ){view.points && t('，单位为百分点', ' in percentage points')}
          </>
        ) : (
          t('选择一行作为基准，查看各行差值。', 'Choose a row to see differences from that value.')
        )}
      </div>
      {view.rows.map((row) => (
        <button
          key={row.label}
          type="button"
          className="table-comparison-row"
          aria-pressed={view.baseline?.label === row.label}
          onClick={() => setBaseline(view.baseline?.label === row.label ? undefined : row.label)}
        >
          <span className="table-comparison-reading">
            <bdi>{row.label}</bdi>
            <span>
              {row.raw}{' '}
              {row.delta !== undefined && (
                <strong>
                  ({row.delta}
                  {view.points ? t(' 个百分点', ' pp') : ''})
                </strong>
              )}
            </span>
          </span>
          <span aria-hidden="true" className="table-comparison-track">
            <span style={{ left: row.left + '%', width: row.width + '%' }} />
            <i style={{ left: 'clamp(0px, ' + view.zero + '%, 100% - 1px)' }} />
          </span>
        </button>
      ))}
      {view.pages > 1 && (
        <div className="table-comparison-tools">
          <button type="button" disabled={!view.page} onClick={() => setPage(view.page - 1)}>
            {t('上一页', 'Previous')}
          </button>
          <span aria-live="polite">
            {view.page + 1} / {view.pages}
          </span>
          <button
            type="button"
            disabled={view.page + 1 === view.pages}
            onClick={() => setPage(view.page + 1)}
          >
            {t('下一页', 'Next')}
          </button>
        </div>
      )}
    </>
  );
}
