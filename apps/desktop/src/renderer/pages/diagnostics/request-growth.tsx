import { useState } from 'react';
import type { PromptCaptureSummary } from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { UiSelect } from '../../ui/ui-select.js';
import {
  initialPair,
  largestChange,
  requestSizes,
  sectionChanges,
  type RequestSize,
} from './request-sizes.js';
import './request-growth.css';

type Props = {
  requests: readonly { id: string }[];
  prompts: readonly PromptCaptureSummary[];
  selected: string;
  requestLabel(index: number): string;
  sectionLabel(name: string): string;
  onInspect(id: string): void;
};

const count = (value: number | undefined) =>
  value === undefined ? '—' : value.toLocaleString(desktopLanguage());
const signed = (value: number) => (value > 0 ? '+' : '') + count(value);

export function RequestGrowth(props: Props) {
  const [open, setOpen] = useState(false);
  const samples = requestSizes(props.requests, props.prompts);
  if (samples.length < 2) return null;
  return (
    <details className="request-growth" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {t('desktop.developerTools.sizeCompare')}{' '}
        <span>
          {t('desktop.developerTools.sizeCoverage', {
            saved: samples.length,
            count: props.requests.length,
          })}
        </span>
      </summary>
      {open && <Comparison key={props.selected} {...props} samples={samples} />}
    </details>
  );
}

function Comparison({
  samples,
  selected,
  requestLabel,
  sectionLabel,
  onInspect,
}: Props & { samples: RequestSize[] }) {
  const [choice, choose] = useState<readonly [string, string]>();
  const [expanded, expand] = useState(false);
  const first = samples.find((s) => s.id === choice?.[0]);
  const second = samples.find((s) => s.id === choice?.[1]);
  const pair =
    first && second && first !== second
      ? ([first, second] as const)
      : initialPair(samples, selected);
  if (!pair) return null;
  const [from, to] = pair;
  const peak = largestChange(samples);
  const rows = sectionChanges(from, to);
  const maximum = Math.abs(rows[0]?.delta ?? 0) || 1;
  const options = samples.map((s) => ({
    value: s.id,
    label: requestLabel(s.position),
    detail: count(s.bytes) + ' B',
  }));
  const start = t('desktop.developerTools.sizeStart');
  const end = t('desktop.developerTools.sizeEnd');
  const sizeCell = (delta: number) => (
    <td>
      <span>{signed(delta)}</span>
      <span aria-hidden="true" className="request-growth-scale">
        <i
          data-side={delta < 0 ? 'left' : 'right'}
          style={{ width: (Math.abs(delta) / maximum) * 50 + '%' }}
        />
      </span>
    </td>
  );
  return (
    <div className="request-growth-body">
      {!samples.some((s) => s.id === selected) && <p>{t('desktop.developerTools.sizeMissing')}</p>}
      <div className="request-growth-choice">
        <UiSelect
          label={start}
          value={from.id}
          options={options.map((item) => ({ ...item, disabled: item.value === to.id }))}
          onChange={(id) => choose([id, to.id])}
        />
        <UiSelect
          label={end}
          value={to.id}
          options={options.map((item) => ({ ...item, disabled: item.value === from.id }))}
          onChange={(id) => choose([from.id, id])}
        />
      </div>
      <div className="request-growth-actions">
        <button type="button" onClick={() => choose([to.id, from.id])}>
          {t('desktop.developerTools.sizeSwap')}
        </button>
        {peak && (
          <button
            type="button"
            disabled={peak[0] === from && peak[1] === to}
            data-ui-tooltip={t('desktop.developerTools.sizeJumpHint')}
            onClick={() => choose([peak[0].id, peak[1].id])}
          >
            {t('desktop.developerTools.sizeLargest')}
          </button>
        )}
        {selected !== to.id && (
          <button type="button" onClick={() => onInspect(to.id)}>
            {t('desktop.developerTools.sizeFocus', { request: requestLabel(to.position) })}
          </button>
        )}
      </div>
      <p>{t('desktop.developerTools.sizeHint')}</p>
      <div className="request-growth-table">
        <table aria-label={t('desktop.developerTools.sizeCompare')}>
          <thead>
            <tr>
              <th scope="col">{t('desktop.developerTools.sizePart')}</th>
              <th scope="col">#{from.position + 1}</th>
              <th scope="col">#{to.position + 1}</th>
              <th scope="col">{t('desktop.developerTools.sizeDelta')}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="request-growth-total">
              <th scope="row">{t('desktop.developerTools.sizeSum')}</th>
              <td>{count(from.bytes)}</td>
              <td>{count(to.bytes)}</td>
              <td aria-live="polite">{signed(to.bytes - from.bytes)}</td>
            </tr>
            {rows.slice(0, expanded ? undefined : 8).map((row) => (
              <tr key={row.name}>
                <th scope="row">
                  {sectionLabel(row.name)}
                  {sectionLabel(row.name) !== row.name && <code>{row.name}</code>}
                </th>
                <td>{count(row.before)}</td>
                <td>{count(row.after)}</td>
                {sizeCell(row.delta)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 8 && (
        <button type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded
            ? t('desktop.developerTools.sizeFewer')
            : t('desktop.developerTools.sizeAll', { count: rows.length })}
        </button>
      )}
    </div>
  );
}
