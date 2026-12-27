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
import { useCopy } from '../theme/index.js';

export function MarkdownTable({ children }: { children?: ReactNode }) {
  const t = useCopy();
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
          className="chat-row-controls"
          onKeyDown={(event) => {
            if (!reading || event.altKey || event.metaKey || event.ctrlKey) return;
            const next = markdownRowKey(event.key, row);
            if (next === undefined) return;
            event.preventDefault();
            setIndex(next);
          }}
        >
          <button type="button" onClick={() => setReading(!reading)}>
            {reading ? t('返回表格', 'Back to table') : t('逐行阅读', 'Read by row')}
          </button>
          {reading && (
            <div>
              <button
                type="button"
                aria-label={t('上一行', 'Previous row')}
                disabled={row.current === 0}
                onClick={() => setIndex(row.current - 1)}
              >
                ←
              </button>
              <span aria-live="polite" aria-atomic="true">
                {t(
                  `第 ${row.current + 1} 行，共 ${row.count} 行`,
                  `Row ${row.current + 1} of ${row.count}`,
                )}
              </span>
              <button
                type="button"
                aria-label={t('下一行', 'Next row')}
                disabled={row.current + 1 === row.count}
                onClick={() => setIndex(row.current + 1)}
              >
                →
              </button>
            </div>
          )}
        </div>
      )}
      {row && reading ? (
        <dl className="chat-read-row" key={row.current}>
          {row.cells.map(({ header, value }, i) => (
            <div key={i}>
              <dt>{header ?? t(`第 ${i + 1} 列`, `Column ${i + 1}`)}</dt>
              <dd>{value ?? <em>{t('空白', 'Empty')}</em>}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div
          className="chat-table"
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
