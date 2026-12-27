import {
  Children,
  isValidElement,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { markdownRowKey, observeMarkdownTable, readMarkdownTable } from '@hi-harness/client-sdk';
import { t, useDesktopLanguage } from '../../../i18n/locale.js';
import { HeroUIControlIcon } from '../../../ui/components.js';
import './markdown-table.css';

export function MarkdownTable({ children }: { children?: ReactNode }) {
  useDesktopLanguage();
  const [overflow, setOverflow] = useState(false);
  const [reading, setReading] = useState(false);
  const [index, setIndex] = useState(0);
  const offset = useRef(0);
  const measure = useCallback((viewport: HTMLDivElement | null) => {
    if (!viewport) return;
    viewport.scrollLeft = offset.current;
    return observeMarkdownTable(viewport, setOverflow);
  }, []);
  const readRow = useMemo(
    () =>
      overflow &&
      readMarkdownTable<ReactNode>(children, (nodes, tag) =>
        Children.toArray(nodes).flatMap((part) =>
          isValidElement<{ children?: ReactNode }>(part) && part.type === tag
            ? [part.props.children]
            : [],
        ),
      ),
    [children, overflow],
  );
  const row = readRow && readRow(index);
  return (
    <>
      {row && (
        <div
          className="markdown-row-controls"
          onKeyDown={(event) => {
            if (!reading || event.altKey || event.metaKey || event.ctrlKey) return;
            const next = markdownRowKey(event.key, row);
            if (next === undefined) return;
            event.preventDefault();
            setIndex(next);
          }}
        >
          <button type="button" onClick={() => setReading(!reading)}>
            {t(reading ? 'desktop.markdown.table' : 'desktop.markdown.rows')}
          </button>
          {reading && (
            <div>
              <button
                type="button"
                aria-label={t('desktop.markdown.previous')}
                disabled={row.current === 0}
                onClick={() => setIndex(row.current - 1)}
              >
                <HeroUIControlIcon name="chevron-left" />
              </button>
              <span aria-live="polite" aria-atomic="true">
                {t('desktop.markdown.row', { row: row.current + 1, count: row.count })}
              </span>
              <button
                type="button"
                aria-label={t('desktop.markdown.next')}
                disabled={row.current + 1 === row.count}
                onClick={() => setIndex(row.current + 1)}
              >
                <HeroUIControlIcon name="chevron-right" />
              </button>
            </div>
          )}
        </div>
      )}
      {row && reading ? (
        <dl className="markdown-read-row" key={row.current}>
          {row.cells.map(({ header, value }, i) => (
            <div key={i}>
              <dt>{header ?? t('desktop.markdown.column', { number: i + 1 })}</dt>
              <dd>{value ?? <em>{t('desktop.markdown.empty')}</em>}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div
          className="markdown-table"
          ref={measure}
          onScroll={(event) => {
            offset.current = event.currentTarget.scrollLeft;
          }}
        >
          <table>{children}</table>
        </div>
      )}
    </>
  );
}
