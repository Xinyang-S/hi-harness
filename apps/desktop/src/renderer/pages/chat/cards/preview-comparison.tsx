import { useEffect, useMemo, useState } from 'react';
import { Button } from '@heroui/react/button';
import type { ArtifactPreview } from '@hi-harness/contracts';
import { desktopIdentity } from '../../../host/account-client.js';
import { t } from '../../../i18n/locale.js';
import { compareLines, previewLimits, previewLines } from './preview-lines.js';
import './preview-comparison.css';

type Copy = {
  conversationId: string;
  identity: ReturnType<typeof desktopIdentity>;
  title: string;
  keptAt: number;
  lines: readonly string[];
};

export function usePreviewComparison(conversationId: string | undefined) {
  const [copy, setCopy] = useState<Copy>();
  const identity = desktopIdentity();
  useEffect(() => {
    function clear() {
      setCopy(undefined);
    }
    clear();
    window.addEventListener('hh-identity-changed', clear);
    return () => window.removeEventListener('hh-identity-changed', clear);
  }, [conversationId, identity]);
  return {
    copy: copy?.conversationId === conversationId && copy?.identity === identity ? copy : undefined,
    clear: () => setCopy(undefined),
    keep(title: string, lines: readonly string[]) {
      if (conversationId && identity === desktopIdentity())
        setCopy({ title, lines, conversationId, identity, keptAt: Date.now() });
    },
  };
}

export type PreviewComparison = ReturnType<typeof usePreviewComparison>;

export function ComparePreview({
  comparison,
  preview,
  title,
}: {
  comparison: PreviewComparison;
  preview: ArtifactPreview;
  title: string;
}) {
  const { copy } = comparison;
  const [show, setShow] = useState(false);
  const text = 'content' in preview ? preview.content : undefined;
  const lines = useMemo(() => (text === undefined ? undefined : previewLines(text)), [text]);
  if (text === undefined && !copy) return null;
  const kept = copy && copy.lines === lines;
  return (
    <div className="preview-comparison">
      {copy && (
        <div role="status">
          <strong>
            {t('desktop.compare.kept', {
              name: copy.title,
              time: new Date(copy.keptAt).toLocaleTimeString(),
            })}
          </strong>
          {kept && <p>{t('desktop.compare.hint')}</p>}
        </div>
      )}
      {text !== undefined && !lines && (
        <p>
          {t('desktop.compare.limits', {
            characters: previewLimits.characters,
            lines: previewLimits.lines,
          })}
        </p>
      )}
      <div className="preview-compare-actions">
        {lines && !copy && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onPress={() => comparison.keep(title, lines)}
          >
            {t('desktop.compare.keep')}
          </Button>
        )}
        {lines && copy && !kept && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-expanded={show}
            onPress={() => setShow(!show)}
          >
            {show ? t('desktop.compare.hide') : t('desktop.compare.show')}
          </Button>
        )}
        {copy && (
          <Button
            type="button"
            size="sm"
            variant="tertiary"
            onPress={() => {
              setShow(false);
              comparison.clear();
            }}
          >
            {t('desktop.compare.clear')}
          </Button>
        )}
      </div>
      {lines && copy && !kept && show && <LineChanges before={copy.lines} after={lines} />}
    </div>
  );
}

export function LineChanges({
  before,
  after,
}: {
  before: readonly string[];
  after: readonly string[];
}) {
  const [index, setIndex] = useState(0);
  const result = useMemo(() => {
    const { groups, added, removed } = compareLines(before, after);
    // A wholesale rewrite still mounts at most 100 rows at once.
    const pages = groups.flatMap((lines) =>
      Array.from({ length: Math.ceil(lines.length / 100) }, (_, i) =>
        lines.slice(i * 100, i * 100 + 100),
      ),
    );
    return { added, removed, pages };
  }, [before, after]);
  const { pages, added, removed } = result;
  if (!pages.length) return <p role="status">{t('desktop.compare.same')}</p>;
  const page = Math.min(index, pages.length - 1);
  return (
    <>
      <p role="status">
        {t('desktop.compare.total', { added, removed, page: page + 1, count: pages.length })}
      </p>
      {pages.length > 1 && (
        <div className="preview-compare-actions">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            isDisabled={!page}
            onPress={() => setIndex(page - 1)}
          >
            {t('desktop.compare.previous')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            isDisabled={page === pages.length - 1}
            onPress={() => setIndex(page + 1)}
          >
            {t('desktop.compare.next')}
          </Button>
        </div>
      )}
      <div
        key={page}
        className="preview-changes"
        role="region"
        aria-label={t('desktop.compare.label')}
        tabIndex={0}
      >
        <div className="preview-change-key">
          <span>{t('desktop.compare.old')}</span>
          <span>{t('desktop.compare.new')}</span>
          <span />
          <span>{t('desktop.compare.text')}</span>
        </div>
        {pages[page]!.map((line, i) => (
          <div key={i} data-change={line.kind}>
            <span>{'before' in line ? line.before : ''}</span>
            <span>{'after' in line ? line.after : ''}</span>
            <b>{line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ''}</b>
            <code dir="auto">{line.text || <i>{t('desktop.compare.blank')}</i>}</code>
          </div>
        ))}
      </div>
      <p>{t('desktop.compare.note')}</p>
    </>
  );
}
