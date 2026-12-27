import { useEffect, useRef, useState } from 'react';
import type { createChatClient } from '@hi-harness/client-sdk';
import type {
  SidechatMessageHit,
  SidechatMessagePage,
  SidechatWorkspace,
} from '@hi-harness/contracts';
import { readSearchSource } from './sidechat-message-source.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { IconButton } from '../../ui/components.js';
import { UiSelect } from '../../ui/ui-select.js';
import { sidechatDisplayTitle } from './chat-timeline.js';
import './sidechat-message-search.css';

type Client = ReturnType<typeof createChatClient>;

type Preview = { hit: SidechatMessageHit; before: string; after: string };
export function SidechatMessageSearch({
  client,
  initialQuery,
  folders,
  sources,
  onBack,
  onOpen,
}: {
  client: Client;
  initialQuery: string;
  folders: ReadonlyMap<string, string>;
  sources: SidechatWorkspace['sources'];
  onBack(): void;
  onOpen(id: string): void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [folder, setFolder] = useState('');
  const [profile, setProfile] = useState('');
  const [page, setPage] = useState<SidechatMessagePage>();
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState<'search' | 'source'>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const match = useRef<HTMLElement>(null);
  const anchor = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    input.current?.focus();
    return () => pending.current?.abort();
  }, [client]);
  useEffect(() => {
    if (!preview) return;
    match.current?.focus({ preventScroll: true });
    match.current?.scrollIntoView({ block: 'center' });
  }, [preview]);

  function reset() {
    pending.current?.abort();
    setBusy(false);
    setPage(undefined);
    setError(undefined);
    setPreview(undefined);
  }
  function begin() {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setError(undefined);
    setBusy(true);
    return request.signal;
  }
  async function search(continuing = false) {
    const term = query.trim();
    if (!term || busy) return;
    const signal = begin();
    const previous = continuing ? page : undefined;
    if (!previous) setPage(undefined);
    try {
      const result = await client.searchSidechatMessages(
        {
          query: term,
          ...(folder && { folderId: folder }),
          ...(profile && { profileId: profile }),
          ...(previous?.nextCursor && { cursor: previous.nextCursor }),
        },
        signal,
      );
      if (!signal.aborted)
        setPage({
          ...result,
          items: [...(previous?.items ?? []), ...result.items],
          examined: (previous?.examined ?? 0) + result.examined,
        });
    } catch {
      if (!signal.aborted) setError('search');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function inspect(hit: SidechatMessageHit, button: HTMLButtonElement) {
    anchor.current = button;
    const signal = begin();
    try {
      const body = await readSearchSource(client, hit, signal);
      if (!signal.aborted) {
        if (body) setPreview({ hit, ...body });
        else setError('source');
      }
    } catch {
      if (!signal.aborted) setError('source');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  function back() {
    if (!preview) {
      onBack();
      return;
    }
    setPreview(undefined);
    requestAnimationFrame(() => anchor.current?.focus());
  }
  const dates = new Intl.DateTimeFormat(desktopLanguage(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  function source(hit: SidechatMessageHit) {
    return [
      hit.runtimeKind,
      hit.folderId && folders.get(hit.folderId),
      hit.role === 'user' ? t('desktop.textSearch.you') : t('desktop.textSearch.assistant'),
      Number.isFinite(Date.parse(hit.createdAt)) && dates.format(Date.parse(hit.createdAt)),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  return (
    <div
      className="conv-search-dialog sidechat-text-search"
      role="dialog"
      aria-modal="true"
      aria-label={t('desktop.textSearch.title')}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.defaultPrevented) return;
        if (!preview && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>('.conv-search-row'),
          );
          const index = buttons.findIndex((button) => button === event.target);
          if (buttons.length && (event.target === input.current || index >= 0)) {
            event.preventDefault();
            const next = index + (event.key === 'ArrowDown' ? 1 : -1);
            if (index < 0 && event.key === 'ArrowUp') buttons.at(-1)?.focus();
            else (buttons[next] ?? input.current)?.focus();
          }
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          back();
        }
      }}
    >
      <form
        className="conv-search-header"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <IconButton icon="back" label={t('settings.App.back')} onClick={back} />
        {preview ? (
          <>
            <strong>{sidechatDisplayTitle(preview.hit.title)}</strong>
            <button
              type="button"
              className="button button--sm button--secondary"
              onClick={() => onOpen(preview.hit.conversationId)}
            >
              {t('desktop.textSearch.open')}
            </button>
          </>
        ) : (
          <>
            <input
              ref={input}
              type="search"
              aria-label={t('desktop.textSearch.title')}
              placeholder={t('desktop.textSearch.title')}
              className="conv-search-input"
              maxLength={200}
              value={query}
              onChange={(event) => {
                reset();
                setQuery(event.target.value);
              }}
            />
            <button
              type="submit"
              className="button button--sm button--secondary"
              disabled={busy || !query.trim()}
            >
              {t('desktop.textSearch.search')}
            </button>
          </>
        )}
      </form>
      <div hidden={Boolean(preview)} className="message-search-list">
        <div className="message-search-filters">
          <UiSelect
            label={t('desktop.textSearch.projects')}
            appearance="inline"
            value={folder ? 'id:' + folder : 'all'}
            options={[
              { value: 'all', label: t('desktop.textSearch.projects') },
              ...[...folders].map(([id, name]) => ({ value: 'id:' + id, label: name })),
            ]}
            onChange={(value) => {
              reset();
              setFolder(value.slice(3));
            }}
          />
          <UiSelect
            label={t('desktop.textSearch.runtimes')}
            appearance="inline"
            value={profile ? 'id:' + profile : 'all'}
            options={[
              { value: 'all', label: t('desktop.textSearch.runtimes') },
              ...sources.map(({ profileId, kind }) => ({
                value: 'id:' + profileId,
                label: profileId === kind ? kind : kind + ' · ' + profileId,
              })),
            ]}
            onChange={(value) => {
              reset();
              setProfile(value.slice(3));
            }}
          />
        </div>
        <div className="conv-search-body" aria-busy={busy}>
          <div className="conv-search-group-label" role="status">
            {busy
              ? t('desktop.textSearch.loading')
              : page
                ? t('desktop.textSearch.summary', {
                    count: page.items.length,
                    examined: page.examined,
                  })
                : t('desktop.textSearch.hint')}
          </div>
          {error && (
            <p role="alert">
              {t(
                error === 'search' ? 'desktop.textSearch.failed' : 'desktop.textSearch.unavailable',
              )}
            </p>
          )}
          {page?.items.map((hit) => (
            <button
              type="button"
              className="conv-search-row"
              key={JSON.stringify([hit.conversationId, hit.seq])}
              onClick={(event) => void inspect(hit, event.currentTarget)}
            >
              <span className="conv-search-row-main">
                <span className="conv-search-row-title">{sidechatDisplayTitle(hit.title)}</span>
                <span className="message-search-source">{source(hit)}</span>
                <span>
                  {hit.prefix}
                  <mark>{hit.match}</mark>
                  {hit.suffix}
                </span>
              </span>
            </button>
          ))}
          {page?.nextCursor && (
            <button
              type="button"
              disabled={busy}
              className="button button--sm button--secondary"
              onClick={() => void search(true)}
            >
              {t('desktop.textSearch.more')}
            </button>
          )}
        </div>
      </div>
      {preview && (
        <div className="conv-search-body">
          <div className="message-search-source">{source(preview.hit)}</div>
          <div className="message-search-body">
            {preview.before}
            <mark ref={match} tabIndex={-1}>
              {preview.hit.match}
            </mark>
            {preview.after}
          </div>
        </div>
      )}
    </div>
  );
}
