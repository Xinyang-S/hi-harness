import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { createChatClient } from '@hi-harness/client-sdk';
import type {
  ChatMessage,
  SavedMessageRef,
  SavedMessages,
  SaveMessageInput,
} from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../../i18n/locale.js';
import { Drawer } from '../../../ui/components.js';
import { FeedbackToast } from '../../../ui/result-toast.js';
import { UiEmptyState } from '../../../ui/ui-empty-state.js';
import { UiSearchField } from '../../../ui/ui-search-field.js';
import { UiTooltip } from '../../../ui/ui-tooltip.js';
import './saved-messages.css';

function Bookmark({ filled = false }: { filled?: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    >
      <path d="M3 14V3a1.5 1.5 0 0 1 1.5-1.5h7A1.5 1.5 0 0 1 13 3v11l-5-3.4z" />
    </svg>
  );
}

type Client = Pick<
  ReturnType<typeof createChatClient>,
  'savedMessages' | 'setMessageSaved' | 'get'
>;
type State = {
  scope: object;
  list?: SavedMessages;
  loading?: boolean;
  changing?: boolean;
  failed?: boolean;
  error?: object;
};

export function useSavedMessages(
  client: Client,
  conversationId: string | undefined,
  scopeKey: string,
  agentName: string,
  jump: (item: SavedMessageRef) => boolean,
) {
  const scope = useMemo(
    () => ({ client, conversationId, scopeKey }),
    [client, conversationId, scopeKey],
  );
  const [original, setOriginal] = useState<{
    target: SavedMessageRef;
    text?: string;
    failed?: boolean;
  }>();
  const [state, setState] = useState<State>();
  const [panel, setPanel] = useState<object>();
  const [query, setQuery] = useState('');
  const version = useRef(0);
  const writing = useRef(false);
  const active = state?.scope === scope ? state : undefined;
  const open = panel === scope;
  const list = active?.list;
  async function load(previews: boolean, change?: SaveMessageInput) {
    if (!conversationId || writing.current) return;
    const ticket = ++version.current;
    writing.current = Boolean(change);
    setState((previous) => ({
      scope,
      loading: true,
      changing: Boolean(change),
      ...(previous?.scope === scope && previous.list && { list: previous.list }),
    }));
    try {
      const result = change
        ? await client.setMessageSaved(conversationId, change, previews)
        : await client.savedMessages(conversationId, previews);
      if (version.current === ticket) setState({ scope, list: result });
    } catch {
      if (version.current === ticket)
        setState({ scope, failed: true, ...(change && { error: {} }) });
    } finally {
      if (version.current === ticket) writing.current = false;
    }
  }
  // Fetch a single older message without paging the entire conversation into the timeline.
  async function showOriginal(item: SavedMessageRef) {
    if (!conversationId) return;
    if (jump(item)) {
      setPanel(undefined);
      return;
    }
    const ticket = ++version.current;
    setOriginal({ target: item });
    try {
      const view = await client.get(conversationId, 1, { beforeSeq: item.seq + 1 });
      if (version.current !== ticket) return;
      const source = view.messages.find(
        (message) =>
          message.id === item.messageId &&
          message.bookmarkSeq === item.seq &&
          message.createdAt === item.createdAt &&
          message.role === item.role,
      );
      setOriginal({ target: item, text: source?.text ?? t('desktop.saved.unavailable') });
    } catch {
      if (version.current === ticket) setOriginal({ target: item, failed: true });
    }
  }
  function backToList() {
    ++version.current;
    setOriginal(undefined);
  }
  useLayoutEffect(() => {
    setOriginal(undefined);
    setPanel(undefined);
    setQuery('');
    if (conversationId) void load(false);
    return () => {
      ++version.current;
      writing.current = false;
    };
  }, [scope]);
  function toggle(messageId: string, seq: number, saved: boolean) {
    void load(open, { messageId, seq, saved });
  }
  const items = list?.items.filter(
    (item) =>
      !query.trim() || item.preview?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const full = list && list.items.length >= list.limit;
  const title = t('desktop.saved.title');
  const search = t('desktop.saved.search');
  const remove = t('desktop.saved.remove');
  const limit = t('desktop.saved.limit', { limit: String(list?.limit) });
  return {
    action(message: ChatMessage) {
      const seq = message.bookmarkSeq;
      if (!conversationId || seq === undefined || !list) return null;
      const saved = list.items.some((item) => item.seq === seq && item.messageId === message.id);
      const label = saved ? remove : full ? limit : t('desktop.saved.save');
      return (
        <button
          type="button"
          className="quote-icon-button"
          aria-label={label}
          aria-pressed={saved}
          disabled={active?.loading || (!saved && full)}
          onClick={() => toggle(message.id, seq, !saved)}
        >
          <Bookmark filled={saved} />
          <UiTooltip className="hh-inline-tooltip" aria-hidden="true">
            {label}
          </UiTooltip>
        </button>
      );
    },
    trigger: conversationId && (
      <button
        type="button"
        className="icon-button composer-add"
        aria-label={title}
        data-ui-tooltip={title}
        aria-haspopup="dialog"
        disabled={active?.changing}
        onClick={() => {
          setQuery('');
          setPanel(scope);
          void load(true);
        }}
      >
        <Bookmark filled={Boolean(list?.items.length)} />
      </button>
    ),
    panel: conversationId && (
      <>
        {active?.error && !open && (
          <FeedbackToast tone="danger" event={active.error}>
            {t('desktop.saved.error')}
          </FeedbackToast>
        )}
        {open && (
          <Drawer
            title={original ? t('desktop.saved.original') : title}
            onClose={() => {
              if (original) backToList();
              setPanel(undefined);
            }}
            className="saved-messages"
            onBack={original ? backToList : undefined}
            backLabel={title}
          >
            {original ? (
              original.failed ? (
                <div role="alert">
                  {t('desktop.chat.originalMessageUnavailable')}{' '}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void showOriginal(original.target)}
                  >
                    {t('desktop.saved.retry')}
                  </button>
                </div>
              ) : original.text ? (
                <p className="saved-original">{original.text}</p>
              ) : (
                <p role="status">{t('desktop.chat.loading')}</p>
              )
            ) : active?.failed ? (
              <div role="alert">
                {t('desktop.saved.error')}{' '}
                <button type="button" className="text-button" onClick={() => void load(true)}>
                  {t('desktop.saved.retry')}
                </button>
              </div>
            ) : active?.loading && !active.changing ? (
              <p role="status">{t('desktop.chat.loading')}</p>
            ) : !list?.items.length ? (
              <UiEmptyState
                media={<Bookmark />}
                title={t('desktop.saved.empty')}
                description={t('desktop.saved.hint')}
              />
            ) : (
              <>
                <UiSearchField
                  ariaLabel={search}
                  placeholder={search}
                  value={query}
                  onChange={setQuery}
                />
                {full && <p role="status">{limit}</p>}
                {!items?.length && <p role="status">{t('desktop.saved.noMatches')}</p>}
                <ul aria-busy={active?.loading}>
                  {items?.map((item) => (
                    <li key={item.seq}>
                      <button
                        type="button"
                        className="saved-message-jump"
                        disabled={item.unavailable || active?.loading}
                        onClick={() => void showOriginal(item)}
                      >
                        <span>
                          {item.role === 'user' ? t('desktop.chat.yourMessage') : agentName} ·{' '}
                          <time dateTime={item.createdAt}>
                            {new Date(item.createdAt).toLocaleString(desktopLanguage(), {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}
                          </time>
                        </span>
                        <span>{item.preview ?? t('desktop.saved.unavailable')}</span>
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={remove}
                        data-ui-tooltip={remove}
                        disabled={active?.loading}
                        onClick={() => toggle(item.messageId, item.seq, false)}
                      >
                        <Bookmark filled />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Drawer>
        )}
      </>
    ),
  };
}
