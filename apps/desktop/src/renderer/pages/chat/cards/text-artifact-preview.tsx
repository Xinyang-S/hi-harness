import { useMemo, useState } from 'react';
import { Button } from '@heroui/react/button';
import type { ConversationArtifact } from '@hi-harness/contracts';
import {
  filterDelimitedRows,
  parseDelimitedArtifact,
  type DelimitedTable,
} from '@hi-harness/client-sdk';
import { t } from '../../../i18n/locale.js';
import { UiSearchField } from '../../../ui/ui-search-field.js';
import { UiSwitch } from '../../../ui/ui-switch.js';
import './text-artifact-preview.css';

const pageSize = 20;

export function TextArtifactPreview({
  source,
  content,
}: {
  source: Pick<ConversationArtifact, 'title' | 'path' | 'subtype'>;
  content: string;
}) {
  const table = useMemo(() => parseDelimitedArtifact(source, content), [source, content]);
  const text = <pre className="artifact-text">{content}</pre>;
  if (!table) return text;
  if (table.kind !== 'table') {
    return (
      <>
        <p role="status">
          {t(table.kind === 'limit' ? 'desktop.sheet.limit' : 'desktop.sheet.invalid')}
        </p>
        {text}
      </>
    );
  }
  return (
    <Sheet key={source.path ?? source.title} table={table} content={content} title={source.title} />
  );
}

function Sheet({
  table,
  title,
  content,
}: {
  table: DelimitedTable;
  title: string;
  content: string;
}) {
  const [raw, setRaw] = useState(false);
  const [query, setQuery] = useState('');
  const [header, setHeader] = useState(table.rows.length > 1);
  const [page, setPage] = useState(0);
  const indices = useMemo(() => filterDelimitedRows(table, query, header), [table, query, header]);
  const offset = page * pageSize;
  const columns = Array.from({ length: table.columnCount }, (_, index) => index);
  const first = header ? table.rows[0] : undefined;
  return (
    <div className="artifact-sheet">
      <div className="artifact-sheet-tools">
        <span>
          {t('desktop.sheet.size', {
            rows: String(table.rows.length),
            columns: String(table.columnCount),
          })}
        </span>
        <Button variant="secondary" size="sm" onPress={() => setRaw(!raw)}>
          {t(raw ? 'desktop.sheet.table' : 'desktop.sheet.source')}
        </Button>
      </div>
      {raw ? (
        <pre className="artifact-text">{content}</pre>
      ) : (
        <>
          <UiSearchField
            ariaLabel={t('desktop.sheet.filter')}
            placeholder={t('desktop.sheet.filter')}
            value={query}
            onChange={(value) => {
              setQuery(value);
              setPage(0);
            }}
          />
          {table.rows.length > 1 ? (
            <UiSwitch
              size="sm"
              checked={header}
              onClick={() => {
                setHeader(!header);
                setPage(0);
              }}
            >
              {t('desktop.sheet.header')}
            </UiSwitch>
          ) : null}
          <div className="artifact-sheet-tools">
            <span role="status">
              {indices.length
                ? t('desktop.sheet.range', {
                    start: String(offset + 1),
                    end: String(Math.min(indices.length, offset + pageSize)),
                    total: String(indices.length),
                  })
                : t('desktop.sheet.none')}
            </span>
            {indices.length > pageSize ? (
              <div>
                <Button
                  variant="ghost"
                  size="sm"
                  isDisabled={page === 0}
                  onPress={() => setPage(page - 1)}
                >
                  {t('desktop.sheet.previous')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  isDisabled={offset + pageSize >= indices.length}
                  onPress={() => setPage(page + 1)}
                >
                  {t('desktop.sheet.next')}
                </Button>
              </div>
            ) : null}
          </div>
          {indices.length ? (
            <div
              className="artifact-sheet-window"
              key={page}
              role="region"
              aria-label={title}
              tabIndex={0}
            >
              <table aria-label={title}>
                <thead>
                  <tr>
                    <th scope="col" aria-label={t('desktop.sheet.row')}>
                      #
                    </th>
                    {columns.map((i) => (
                      <th key={i} scope="col">
                        <span>
                          {first?.[i]?.trim()
                            ? first[i]
                            : t('desktop.sheet.column', { number: String(i + 1) })}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {indices.slice(offset, offset + pageSize).map((index) => (
                    <tr key={index}>
                      <th scope="row">{index + 1}</th>
                      {columns.map((i) => {
                        const cell = table.rows[index]?.[i];
                        return (
                          <td key={i}>
                            {cell === undefined ? <em>{t('desktop.sheet.missing')}</em> : cell}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
