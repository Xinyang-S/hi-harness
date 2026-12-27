import type { ChatMessage, ConversationArtifact } from '@hi-harness/contracts';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { desktopLanguage, t } from '../../../i18n/locale.js';
import { Drawer, Icon } from '../../../ui/components.js';
import { UiSearchField } from '../../../ui/ui-search-field.js';
import { UiSelect } from '../../../ui/ui-select.js';
import { chatOutputs, matchingOutputs, outputPreview } from './chat-outputs.js';
import './output-browser.css';

const pageSize = 20;

type Props = {
  conversationId: string;
  artifacts: readonly ConversationArtifact[];
  messages: readonly ChatMessage[];
  cards: ReadonlyMap<string, readonly ConversationArtifact[]>;
  preview(item: ConversationArtifact, button: HTMLButtonElement): void;
  jump(messageId: string): void;
};

export function OutputBrowser({
  conversationId,
  artifacts,
  messages,
  cards,
  preview,
  jump,
}: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [oldest, setOldest] = useState(false);
  const [linked, setLinked] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const entries = useMemo(
    () => (open ? chatOutputs(conversationId, artifacts, messages, cards) : []),
    [open, conversationId, artifacts, messages, cards],
  );
  const types = useMemo(
    () => Array.from(new Set(entries.map((row) => row.type))).sort(),
    [entries],
  );
  const activeType = types.includes(type) ? type : '';
  const matches = useMemo(
    () => matchingOutputs(entries, query, activeType, oldest, linked),
    [entries, query, activeType, oldest, linked],
  );
  useLayoutEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  function restart() {
    if (list.current) list.current.scrollTop = 0;
    setLimit(pageSize);
  }
  const language = desktopLanguage();
  const formatter = useMemo(
    () => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'medium' }),
    [language],
  );
  return (
    <>
      <button
        type="button"
        className="chat-output-launcher pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        ref={trigger}
        onClick={() => setOpen(true)}
      >
        <Icon name="file" />
        {t('desktop.outputBrowser.open', { count: artifacts.length })}
      </button>
      {open && (
        <Drawer
          title={t('desktop.outputBrowser.title')}
          placement="center"
          className="chat-output-browser"
          focusTitleOnOpen={false}
          onClose={() => setOpen(false)}
        >
          <UiSearchField
            ariaLabel={t('desktop.outputBrowser.search')}
            placeholder={t('desktop.outputBrowser.search')}
            ref={input}
            maxLength={200}
            value={query}
            onChange={(value) => {
              setQuery(value);
              restart();
            }}
          />
          <div className="chat-output-tools">
            <UiSelect
              appearance="compact"
              label={t('desktop.outputBrowser.type')}
              value={activeType ? 'type:' + activeType : 'all'}
              options={[
                { value: 'all', label: t('desktop.outputBrowser.all') },
                ...types.map((name) => ({ value: 'type:' + name, label: name })),
              ]}
              onChange={(value) => {
                setType(value === 'all' ? '' : value.slice(5));
                restart();
              }}
            />
            <button
              type="button"
              className="pill"
              aria-pressed={linked}
              onClick={() => {
                setLinked(!linked);
                restart();
              }}
            >
              {t('desktop.outputBrowser.linked')}
            </button>
            <button
              type="button"
              className="pill"
              onClick={() => {
                setOldest(!oldest);
                restart();
              }}
            >
              {t(oldest ? 'desktop.outputBrowser.oldest' : 'desktop.outputBrowser.newest')}
            </button>
          </div>
          <div className="chat-output-meta">
            <span role="status">
              {t('desktop.outputBrowser.count', {
                shown: Math.min(limit, matches.length),
                total: matches.length,
              })}
            </span>
            {(activeType || query || linked) && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setType('');
                  setLinked(false);
                  restart();
                  input.current?.focus();
                }}
              >
                {t('desktop.outputBrowser.clear')}
              </button>
            )}
          </div>
          {entries.length !== artifacts.length && <p>{t('desktop.outputBrowser.omitted')}</p>}
          {matches.some((row) => !row.messageId) && <p>{t('desktop.outputBrowser.detached')}</p>}
          {matches.length === 0 ? (
            <p>{t('desktop.outputBrowser.none')}</p>
          ) : (
            <ul ref={list} className="chat-output-list">
              {matches.slice(0, limit).map(({ item, number, type: kind, timestamp, messageId }) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="chat-output-preview"
                    onClick={() => {
                      if (!trigger.current) return;
                      setOpen(false);
                      preview(outputPreview(item), trigger.current);
                    }}
                  >
                    <span className="chat-output-meta">
                      <span>
                        #{number} · {kind}
                      </span>
                      {timestamp !== undefined && (
                        <time dateTime={item.createdAt}>{formatter.format(timestamp)}</time>
                      )}
                    </span>
                    <span className="chat-output-title">
                      <strong>{item.title}</strong>
                      <span>{t('desktop.outputBrowser.preview')}</span>
                    </span>
                    {item.summary && <span className="chat-output-summary">{item.summary}</span>}
                  </button>
                  {messageId && (
                    <button
                      type="button"
                      className="chat-output-jump"
                      aria-label={t('desktop.outputBrowser.showNumber', { number })}
                      onClick={() => {
                        setOpen(false);
                        jump(messageId);
                      }}
                    >
                      {t('desktop.outputBrowser.show')}
                    </button>
                  )}
                </li>
              ))}
              {matches.length > limit && (
                <li>
                  <button type="button" className="pill" onClick={() => setLimit(limit + pageSize)}>
                    {t('settings.refinement.loadMore')}
                  </button>
                </li>
              )}
            </ul>
          )}
        </Drawer>
      )}
    </>
  );
}
