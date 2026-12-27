import { useState, useRef, useEffect } from 'react';
import { Button } from '@heroui/react/button';
import type { SessionReferenceSource } from '@hi-harness/contracts';
import { desktopIdentity } from '../../../host/account-client.js';
import { client } from '../../../host/chat-client.js';
import { t } from '../../../i18n/locale.js';
import { Drawer } from '../../../ui/components.js';
import { UiSearchField } from '../../../ui/ui-search-field.js';
import { FeedbackToast } from '../../../ui/result-toast.js';
import type { ReadSessions } from './session-reference-pages.js';
import {
  transcriptScan,
  resultLimit,
  type ScanProgress,
  type TranscriptHit,
} from './transcript-scan.js';
import './transcript-finder.css';

function Excerpt({ hit }: { hit: TranscriptHit }) {
  const { source, item, result } = hit;
  return (
    <>
      <small>
        {source.label} · {source.id}
        {item.project ? ' · ' + item.project.name : ''}
        {result.updatedAt && <> · {new Date(result.updatedAt).toLocaleString()}</>}
      </small>
      <strong dir="auto">{result.title || item.title}</strong>
      <span dir="auto">
        {result.prefix}
        <mark>{result.match}</mark>
        {result.suffix}
      </span>
    </>
  );
}

export function TranscriptFinder({
  sources,
  initialLabel,
  readSessions,
  onBack,
  onClose,
}: {
  sources: readonly SessionReferenceSource[];
  initialLabel: string;
  readSessions: ReadSessions;
  onBack(): void;
  onClose(): void;
}) {
  const [identity] = useState(desktopIdentity);
  const [source, setSource] = useState(
    () => sources.find((s) => s.label === initialLabel)?.id ?? '*',
  );
  const [project, setProject] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ScanProgress>();
  const [detail, setDetail] = useState<TranscriptHit>();
  const [failed, setFailed] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const scanner = useRef<ReturnType<typeof transcriptScan> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const expanded = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    input.current?.focus();
    return () => controller.current?.abort();
  }, []);
  useEffect(() => {
    function leave() {
      controller.current?.abort();
      onClose();
    }
    window.addEventListener('hh-identity-changed', leave);
    return () => window.removeEventListener('hh-identity-changed', leave);
  }, [onClose]);
  useEffect(() => {
    if (detail) expanded.current?.querySelector('mark')?.scrollIntoView({ block: 'center' });
    else selected.current?.focus();
  }, [detail]);

  function stop() {
    controller.current?.abort();
    setBusy(false);
  }
  function reset() {
    stop();
    scanner.current = null;
    selected.current = null;
    setProgress(undefined);
    setFailed(false);
  }
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (busy || desktopIdentity() !== identity) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setFailed(false);
    try {
      await action(request.signal);
    } catch {
      if (!request.signal.aborted) {
        // A profile may have been revoked while a passage was open.
        reset();
        setDetail(undefined);
        setFailed(true);
        requestAnimationFrame(() => input.current?.focus());
      }
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }
  function scan(again: boolean) {
    if (!query.trim()) return;
    void run(async (signal) => {
      if (!again || !scanner.current) {
        selected.current = null;
        scanner.current = transcriptScan(
          sources.filter((s) => source === '*' || s.id === source),
          query.trim(),
          project,
          readSessions,
          client.findTranscript,
        );
        setProgress(scanner.current.progress());
      }
      await scanner.current.next(signal, (next) => {
        if (identity === desktopIdentity()) setProgress(next);
      });
    });
  }
  function open(hit: TranscriptHit, occurrence: number) {
    void run(async (signal) => {
      const result = await client.findTranscript(
        {
          sourceId: hit.source.id,
          id: hit.item.id,
          query: query.trim(),
          focus: { revision: hit.result.revision, occurrence },
        },
        signal,
      );
      if (signal.aborted || identity !== desktopIdentity()) return;
      if (result.kind !== 'match') throw new Error('Transcript changed');
      setDetail({ ...hit, result });
    });
  }
  function back() {
    stop();
    setFailed(false);
    if (detail) setDetail(undefined);
    else onBack();
  }
  const index = detail?.result.occurrence ?? 1;
  return (
    <Drawer
      className="reference-library"
      title={t('desktop.transcript.title')}
      onBack={back}
      backLabel={detail ? t('desktop.transcript.results') : t('desktop.referenceLibrary.title')}
      onClose={() => {
        stop();
        onClose();
      }}
    >
      <div className="transcript-finder">
        <div className="transcript-query" hidden={!!detail}>
          <div
            className="reference-library-tabs"
            role="group"
            aria-label={t('desktop.transcript.source')}
          >
            {[{ id: '*', label: t('desktop.transcript.all') }, ...sources].map((option) => (
              <button
                type="button"
                key={option.id}
                aria-pressed={option.id === source}
                onClick={() => {
                  if (source !== option.id) {
                    reset();
                    setSource(option.id);
                  }
                }}
              >
                {option.label}
                {sources.filter((s) => s.label === option.label).length > 1
                  ? ' · ' + option.id
                  : ''}
              </button>
            ))}
          </div>
          <UiSearchField
            ariaLabel={t('desktop.transcript.project')}
            placeholder={t('desktop.transcript.project')}
            value={project}
            maxLength={200}
            onChange={(value) => {
              reset();
              setProject(value);
            }}
          />
          <UiSearchField
            ref={input}
            ariaLabel={t('desktop.transcript.query')}
            placeholder={t('desktop.transcript.query')}
            value={query}
            maxLength={160}
            onChange={(value) => {
              reset();
              setQuery(value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                scan(false);
              }
            }}
          />
          <p>{t('desktop.transcript.hint')}</p>
          <div className="transcript-actions">
            {busy ? (
              <Button type="button" size="sm" variant="secondary" onPress={stop}>
                {t('desktop.transcript.stop')}
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  isDisabled={!query.trim()}
                  onPress={() => scan(false)}
                >
                  {progress ? t('desktop.transcript.restart') : t('desktop.transcript.search')}
                </Button>
                {progress?.more && (
                  <Button type="button" size="sm" variant="secondary" onPress={() => scan(true)}>
                    {t('desktop.transcript.more')}
                  </Button>
                )}
              </>
            )}
          </div>
          {progress && (
            <p role="status">
              {t('desktop.transcript.count', {
                examined: progress.examined,
                hits: progress.hits.length,
                skipped: progress.skipped,
                failed: progress.failed,
              })}{' '}
              {busy
                ? t('desktop.transcript.reading')
                : progress.hits.length >= resultLimit
                  ? t('desktop.transcript.limit')
                  : !progress.more
                    ? t('desktop.transcript.end')
                    : ''}
            </p>
          )}
          <div className="transcript-hits">
            {progress?.hits.map((hit) => (
              <button
                key={JSON.stringify([hit.source.id, hit.item.id])}
                type="button"
                aria-disabled={busy}
                onClick={(event) => {
                  if (!busy) {
                    selected.current = event.currentTarget;
                    open(hit, 1);
                  }
                }}
              >
                <Excerpt hit={hit} />
                <small>
                  {t('desktop.transcript.matches', {
                    count: String(hit.result.count) + (hit.result.more ? '+' : ''),
                  })}
                </small>
              </button>
            ))}
          </div>
        </div>
        {detail && (
          <>
            <div className="transcript-actions">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                isDisabled={busy || index === 1}
                onPress={() => open(detail, index - 1)}
              >
                {t('desktop.transcript.previous')}
              </Button>
              <span role="status">
                {busy
                  ? t('desktop.transcript.reading')
                  : index + ' / ' + detail.result.count + (detail.result.more ? '+' : '')}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                isDisabled={busy || index === detail.result.count}
                onPress={() => open(detail, index + 1)}
              >
                {t('desktop.transcript.next')}
              </Button>
            </div>
            {detail.result.more && <p>{t('desktop.transcript.truncated')}</p>}
            <div className="transcript-passage" ref={expanded} tabIndex={0}>
              <Excerpt hit={detail} />
            </div>
          </>
        )}
        {failed && (
          <FeedbackToast tone="danger" onDismiss={() => setFailed(false)}>
            {t('desktop.transcript.unavailable')}
          </FeedbackToast>
        )}
      </div>
    </Drawer>
  );
}
