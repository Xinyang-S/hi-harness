import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@heroui/react/button';
import type { ChatFindHit, ChatFindLine, ChatFindResult } from '@hi-harness/contracts';
import { desktopIdentity } from '../../../host/account-client.js';
import { client } from '../../../host/chat-client.js';
import { t } from '../../../i18n/locale.js';
import { Drawer, IconButton } from '../../../ui/components.js';
import { OverlayPresence } from '../../../ui/overlay-presence.js';
import { FeedbackToast } from '../../../ui/result-toast.js';
import { UiSearchField } from '../../../ui/ui-search-field.js';
import './chat-find.css';

type Props = { conversationId: string; canJump(id: string): boolean; onJump(id: string): void };
type Matches = Extract<ChatFindResult, { kind: 'matches' }>;
type Context = Extract<ChatFindResult, { kind: 'context' }>;

function by(role: ChatFindLine['role']) {
  return role === 'user' ? t('desktop.chat.yourMessage') : t('desktop.findChat.assistant');
}

function Passage({ line }: { line: ChatFindHit | ChatFindLine }) {
  return (
    <>
      <small>
        {by(line.role)} ·{' '}
        <time dateTime={line.createdAt}>{new Date(line.createdAt).toLocaleString()}</time>
      </small>
      <span dir="auto">
        {'text' in line ? (
          line.text
        ) : (
          <>
            {line.prefix}
            <mark>{line.match}</mark>
            {line.suffix}
          </>
        )}
      </span>
    </>
  );
}

export function ChatFind(props: Props) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function close() {
      setOpen(false);
    }
    window.addEventListener('hh-identity-changed', close);
    return () => window.removeEventListener('hh-identity-changed', close);
  }, []);
  return (
    <>
      <IconButton
        label={t('desktop.findChat.title')}
        icon="search"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      />
      {typeof document !== 'undefined' &&
        createPortal(
          <OverlayPresence>
            {open && <FindDialog {...props} close={() => setOpen(false)} />}
          </OverlayPresence>,
          document.body,
        )}
    </>
  );
}

function FindDialog({ conversationId, canJump, onJump, close }: Props & { close(): void }) {
  const [identity] = useState(desktopIdentity);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<ChatFindLine['role']>();
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'context' | 'matches'>();
  const [page, setPage] = useState<Matches>();
  const [context, setContext] = useState<Context>();
  const [cursors, setCursors] = useState<number[]>([]);
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const passage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    input.current?.focus();
    return () => request.current?.abort();
  }, []);
  useEffect(() => {
    if (context) passage.current?.querySelector('mark')?.scrollIntoView({ block: 'center' });
    else selected.current?.focus();
  }, [context]);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [page]);

  function reset() {
    request.current?.abort();
    setPage(undefined);
    setContext(undefined);
    setError(undefined);
    setBusy(false);
    setCursors([]);
  }
  async function load(history: number[], hit?: ChatFindHit) {
    if (busy || !query.trim() || desktopIdentity() !== identity) return;
    const controller = new AbortController();
    request.current = controller;
    const current = () => !controller.signal.aborted && desktopIdentity() === identity;
    setBusy(true);
    setError(undefined);
    const beforeSeq = history.at(-1);
    try {
      const result = await client.findChatMessages(
        conversationId,
        {
          query: query.trim(),
          caseSensitive,
          ...(role && { role }),
          ...(hit
            ? { around: { messageId: hit.messageId, seq: hit.seq } }
            : beforeSeq !== undefined
              ? { beforeSeq }
              : {}),
        },
        controller.signal,
      );
      if (!current()) return;
      if (result.kind === 'context') setContext(result);
      else {
        setPage(result);
        setCursors(history);
      }
    } catch {
      if (current()) setError(hit ? 'context' : 'matches');
    } finally {
      if (current()) setBusy(false);
    }
  }
  function dismiss() {
    request.current?.abort();
    close();
  }
  return (
    <Drawer
      className="prd-dialog"
      placement="center"
      title={context ? t('desktop.findChat.context') : t('desktop.findChat.title')}
      onBack={context ? () => setContext(undefined) : undefined}
      backLabel={t('desktop.findChat.back')}
      onClose={dismiss}
    >
      <div className="chat-find-content">
        <div hidden={!!context}>
          <div className="chat-find-tools">
            <UiSearchField
              ref={input}
              ariaLabel={t('desktop.findChat.phrase')}
              placeholder={t('desktop.findChat.phrase')}
              value={query}
              maxLength={160}
              onChange={(text) => {
                reset();
                setQuery(text);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.stopPropagation();
                  void load([]);
                }
              }}
            />
            <Button
              type="button"
              size="sm"
              isDisabled={busy || !query.trim()}
              onPress={() => void load([])}
            >
              {t('desktop.findChat.search')}
            </Button>
          </div>
          <div className="chat-find-tools" role="group" aria-label={t('desktop.findChat.filters')}>
            {(['user', 'assistant'] as const).map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={role === value ? 'primary' : 'secondary'}
                aria-pressed={role === value}
                onPress={() => {
                  reset();
                  setRole(role === value ? undefined : value);
                }}
              >
                {by(value)}
              </Button>
            ))}
            <Button
              type="button"
              size="sm"
              variant={caseSensitive ? 'primary' : 'secondary'}
              aria-pressed={caseSensitive}
              onPress={() => {
                reset();
                setCaseSensitive(!caseSensitive);
              }}
            >
              {t('desktop.findChat.matchCase')}
            </Button>
          </div>
          <p role="status">
            {busy
              ? t('desktop.findChat.busy')
              : !page
                ? t('desktop.findChat.hint')
                : page.items.length
                  ? t('desktop.findChat.stats', {
                      count: page.items.length,
                      examined: page.examined,
                    })
                  : t('desktop.findChat.none', { examined: page.examined })}
          </p>
          <div className="chat-find-passages" ref={list}>
            {page?.items.map((hit) => (
              <button
                type="button"
                key={hit.seq}
                aria-disabled={busy}
                onClick={(event) => {
                  selected.current = event.currentTarget;
                  void load(cursors, hit);
                }}
              >
                <Passage line={hit} />
              </button>
            ))}
          </div>
          {page && (
            <div className="chat-find-tools">
              {cursors.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  isDisabled={busy}
                  onPress={() => void load(cursors.slice(0, -1))}
                >
                  {t('desktop.findChat.newer')}
                </Button>
              )}
              {page.beforeSeq !== undefined ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  isDisabled={busy}
                  onPress={() => void load([...cursors, page.beforeSeq!])}
                >
                  {t('desktop.findChat.older')}
                </Button>
              ) : (
                <p>{t('desktop.findChat.end')}</p>
              )}
            </div>
          )}
        </div>
        {context && (
          <>
            <div className="chat-find-passages" ref={passage} tabIndex={0}>
              {[...context.earlier, context.focus, ...context.later].map((line) => (
                <article key={line.seq}>
                  <Passage line={line} />
                </article>
              ))}
            </div>
            {context.unique && canJump(context.focus.messageId) && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onPress={() => {
                  if (identity === desktopIdentity()) {
                    dismiss();
                    onJump(context.focus.messageId);
                  }
                }}
              >
                {t('desktop.findChat.show')}
              </Button>
            )}
          </>
        )}
        {error && (
          <FeedbackToast tone="danger" onDismiss={() => setError(undefined)}>
            {error === 'context'
              ? t('desktop.chat.originalMessageUnavailable')
              : t('desktop.findChat.failed')}
          </FeedbackToast>
        )}
      </div>
    </Drawer>
  );
}
