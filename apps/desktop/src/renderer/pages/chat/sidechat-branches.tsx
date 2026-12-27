import { useEffect, useRef, useState } from 'react';
import type { createChatClient } from '@hi-harness/client-sdk';
import type {
  ChatSnapshot,
  SidechatBranch,
  SidechatBranchLink,
  SidechatBranchPage,
} from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { Drawer, Icon } from '../../ui/components.js';
import { LoadingLabel } from '../../ui/loading.js';
import { sidechatDisplayTitle } from './chat-timeline.js';
import { openBranch } from './branch-navigation.js';
import type { NavigationIntentGuard } from './conversation-search.js';
import './sidechat-branches.css';

type Location = { conversationId: string; before?: number };

export function SidechatBranches({
  client,
  initialId,
  navigation,
  onOpen,
  onClose,
}: {
  client: ReturnType<typeof createChatClient>;
  initialId: string;
  navigation: NavigationIntentGuard;
  onOpen(snapshot: ChatSnapshot, anchor?: string): void;
  onClose(): void;
}) {
  const [path, setPath] = useState<Location[]>([{ conversationId: initialId }]);
  const current = path.at(-1)!;
  const [page, setPage] = useState<SidechatBranchPage>();
  const [attempt, retry] = useState(0);
  const [error, setError] = useState(false);
  const [opening, setOpening] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const request = new AbortController();
    pending.current = request;
    setError(false);
    setOpening(false);
    setPage(undefined);
    void client
      .sidechatBranches(current, request.signal)
      .then((result) => {
        if (request.signal.aborted) return;
        if (result.current.conversationId !== current.conversationId)
          throw new Error('Branch unavailable');
        setPage(result);
      })
      .catch(() => {
        if (!request.signal.aborted) setError(true);
      });
    return () => request.abort();
  }, [client, current, attempt]);
  useEffect(() => {
    if (page) title.current?.focus({ preventScroll: false });
  }, [page]);
  function visit(to: Location) {
    pending.current?.abort();
    setPage(undefined);
    setPath((previous) => [...previous, to]);
  }
  function back() {
    pending.current?.abort();
    setPage(undefined);
    setPath((previous) => previous.slice(0, -1));
  }
  async function open(target: SidechatBranch, anchor?: string) {
    const signal = pending.current?.signal;
    if (!signal || signal.aborted || opening) return;
    setOpening(true);
    try {
      await openBranch(client, navigation, signal, target, anchor, onOpen);
    } catch {
      if (!signal.aborted) {
        setError(true);
        setPage(undefined);
      }
    } finally {
      if (!signal.aborted) setOpening(false);
    }
  }
  const dates = new Intl.DateTimeFormat(desktopLanguage(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  function name(item: SidechatBranch) {
    return sidechatDisplayTitle(item.title);
  }
  function time(item: SidechatBranch) {
    const ms = Date.parse(item.createdAt);
    return Number.isFinite(ms) ? dates.format(ms) : '';
  }
  function related(item: SidechatBranchLink, parent = false) {
    return (
      <li key={item.conversationId}>
        <button
          type="button"
          className="branch-focus"
          disabled={opening}
          aria-label={t('desktop.branches.browse', { title: name(item) })}
          onClick={() => visit({ conversationId: item.conversationId })}
        >
          <span>
            <strong>{name(item)}</strong>
            <small>
              {[
                item.runtimeKind,
                time(item),
                t(item.whole ? 'desktop.branches.copy' : 'desktop.branches.fork'),
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
            {item.excerpt && <span className="branch-excerpt">{item.excerpt}</span>}
          </span>
          <Icon name="chevron" />
        </button>
        <button
          type="button"
          className="button button--sm button--secondary"
          disabled={opening}
          aria-label={t('desktop.branches.openNamed', { title: name(item) })}
          onClick={() => void open(item, parent ? item.sourceMessageId : undefined)}
        >
          {t('desktop.branches.open')}
        </button>
      </li>
    );
  }
  return (
    <div
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation();
      }}
    >
      <Drawer
        placement="center"
        title={t('desktop.branches.title')}
        onClose={() => {
          pending.current?.abort();
          onClose();
        }}
        className="branch-browser"
        {...(path.length > 1 && { onBack: back, backLabel: t('settings.App.back') })}
      >
        {error ? (
          <div role="alert">
            {t('desktop.branches.error')}
            <button
              type="button"
              className="button button--sm button--secondary"
              onClick={() => retry((n) => n + 1)}
            >
              {t('first.retry')}
            </button>
          </div>
        ) : !page ? (
          <div role="status">
            <LoadingLabel>{t('desktop.branches.loading')}</LoadingLabel>
          </div>
        ) : (
          <>
            <div className="branch-current">
              <h3 tabIndex={-1} ref={title}>
                {name(page.current)}
              </h3>
              <button
                type="button"
                className="button button--sm button--primary"
                disabled={opening}
                onClick={() => void open(page.current)}
              >
                {t('desktop.branches.openChat')}
              </button>
            </div>
            {opening && (
              <div role="status">
                <LoadingLabel>{t('desktop.branches.opening')}</LoadingLabel>
              </div>
            )}
            {(page.parent || page.parentUnavailable) && (
              <>
                <h4>{t('desktop.branches.parent')}</h4>
                {page.parent ? (
                  <ul>{related(page.parent, true)}</ul>
                ) : (
                  <p>{t('desktop.branches.unavailable')}</p>
                )}
              </>
            )}
            <h4>{t('desktop.branches.children')}</h4>
            {page.children.length ? (
              <ul>{page.children.map((child) => related(child))}</ul>
            ) : (
              <p>{t('desktop.branches.empty')}</p>
            )}
            {page.nextBefore && (
              <button
                className="button button--sm button--secondary"
                type="button"
                disabled={opening}
                onClick={() =>
                  visit({ conversationId: page.current.conversationId, before: page.nextBefore! })
                }
              >
                {t('desktop.branches.older')}
              </button>
            )}
          </>
        )}
      </Drawer>
    </div>
  );
}
