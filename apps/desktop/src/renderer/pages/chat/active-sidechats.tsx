import type { createChatClient } from '@hi-harness/client-sdk';
import type { SidechatWorkspace } from '@hi-harness/contracts';
import { Button } from '@heroui/react/button';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { desktopIdentity } from '../../host/account-client.js';
import { t } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import { UiSearchField } from '../../ui/ui-search-field.js';
import {
  activeChats,
  maxStops,
  sameSelection,
  stopReviewed,
  type ActiveChat,
  type StopResult,
} from './active-turns.js';
import { sidechatDisplayTitle } from './chat-timeline.js';
import './active-sidechats.css';

interface Props {
  workspace: SidechatWorkspace;
  client: ReturnType<typeof createChatClient>;
  refresh(): void;
  visit(id: string): void;
}

export function ActiveSidechats(props: Props) {
  const [open, setOpen] = useState(false);
  const active = activeChats(props.workspace);
  if (!active.length && !open) return null;
  return (
    <>
      <button
        type="button"
        className="active-sidechats-launch"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {t('desktop.activeChats.title')} · {active.length}
      </button>
      {open &&
        createPortal(
          <Review {...props} active={active} close={() => setOpen(false)} />,
          document.body,
        )}
    </>
  );
}

function Review({
  client,
  refresh,
  visit,
  active,
  close,
}: Props & { active: ActiveChat[]; close(): void }) {
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<ActiveChat[]>([]);
  const [review, setReview] = useState<ActiveChat[]>();
  const [phase, setPhase] = useState<'select' | 'confirm' | 'sending' | 'done'>('select');
  const [results, setResults] = useState(new Map<string, StopResult>());
  const alive = useRef(true);
  const submitted = useRef(false);
  const [identity] = useState(desktopIdentity);
  const heading = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    if (phase !== 'select') heading.current?.focus();
  }, [phase]);
  const current = () => alive.current && identity === desktopIdentity();
  const dismiss = () => {
    alive.current = false;
    close();
  };
  const titleCounts = new Map<string, number>();
  for (const row of active) {
    const name = sidechatDisplayTitle(row.title);
    titleCounts.set(name, (titleCounts.get(name) ?? 0) + 1);
  }
  const selected = active.filter((row) => selection.some((picked) => sameSelection(picked, row)));
  const needle = query.trim().toLowerCase();
  const visible =
    review ??
    active.filter((item) =>
      [sidechatDisplayTitle(item.title), item.profileId, item.project].some((text) =>
        text.toLowerCase().includes(needle),
      ),
    );
  const sending = phase === 'sending';
  async function submit() {
    if (!review?.length || submitted.current || !current() || phase !== 'confirm') return;
    submitted.current = true;
    setPhase('sending');
    await stopReviewed(client, review, current, (item, status) =>
      setResults((previous) => new Map(previous).set(item.activeTurn.turnId, status)),
    );
    if (current()) {
      setPhase('done');
      refresh();
    }
  }
  return (
    <Drawer
      title={t('desktop.activeChats.title')}
      placement="center"
      className="active-sidechats-dialog"
      onClose={dismiss}
    >
      <div className="active-sidechats-body">
        <p ref={heading} tabIndex={-1} role="status">
          {t(`desktop.activeChats.${phase}`)}
        </p>
        {!review && (
          <UiSearchField
            ariaLabel={t('desktop.activeChats.search')}
            placeholder={t('desktop.activeChats.search')}
            value={query}
            onChange={setQuery}
          />
        )}
        {!visible.length && <p>{t('desktop.activeChats.empty')}</p>}
        <ul>
          {visible.map((item) => {
            const { conversationId, profileId, project, activeTurn } = item;
            const name = sidechatDisplayTitle(item.title);
            const title =
              review || (titleCounts.get(name) ?? 0) > 1
                ? name + ' · #' + activeTurn.turnId.slice(0, 8)
                : name;
            const checked = selected.includes(item);
            const result = results.get(activeTurn.turnId);
            return (
              <li key={activeTurn.turnId}>
                {!review && (
                  <input
                    type="checkbox"
                    aria-label={title}
                    checked={checked}
                    disabled={!checked && selected.length >= maxStops}
                    onChange={() =>
                      setSelection(
                        checked ? selected.filter((row) => row !== item) : [...selected, item],
                      )
                    }
                  />
                )}
                <div className="active-sidechat-info">
                  <strong dir="auto">{title}</strong>
                  <span dir="auto">{[profileId, project].filter(Boolean).join(' · ')}</span>
                  <span>
                    {t(`desktop.activeChats.${activeTurn.state}`)} ·{' '}
                    {t('desktop.activeChats.queued')} {activeTurn.queued}
                  </span>
                  {result && <strong role="status">{t(`desktop.activeChats.${result}`)}</strong>}
                </div>
                {phase !== 'confirm' && !sending && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onPress={() => {
                      if (current()) {
                        dismiss();
                        visit(conversationId);
                      }
                    }}
                  >
                    {t('desktop.activeChats.open')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <div className="active-sidechats-actions">
        {phase === 'select' && (
          <>
            <span aria-live="polite">
              {t('desktop.activeChats.selected')} {selected.length} / {maxStops}
            </span>
            <Button
              size="sm"
              isDisabled={!selected.length}
              onPress={() => {
                setReview(selected);
                setPhase('confirm');
              }}
            >
              {t('desktop.activeChats.review')}
            </Button>
          </>
        )}
        {phase === 'confirm' && (
          <>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                setReview(undefined);
                setPhase('select');
              }}
            >
              {t('desktop.activeChats.back')}
            </Button>
            <Button size="sm" variant="danger" onPress={() => void submit()}>
              {t('desktop.activeChats.stop')} ({review?.length})
            </Button>
          </>
        )}
        {(phase === 'done' || sending) && (
          <Button size="sm" variant="secondary" onPress={dismiss}>
            {t(sending ? 'desktop.activeChats.abort' : 'desktop.chat.close')}
          </Button>
        )}
      </div>
    </Drawer>
  );
}
