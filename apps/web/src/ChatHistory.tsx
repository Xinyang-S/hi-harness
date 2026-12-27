import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, useCopy } from './ui/index';
import type { Runtime, Snapshot } from './runtime';
import { findMessages, readHistory } from './history';
import './history.css';

type Props = { api: Runtime; chat: Snapshot };

export function ChatHistory(props: Props) {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  const title = t('查找聊天记录', 'Find in chat');
  return (
    <>
      <button
        className="add"
        aria-label={title}
        title={title}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="search" />
      </button>
      {open && <Reader {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function Reader({ chat, api, onClose }: Props & { onClose: () => void }) {
  const t = useCopy();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Freeze the visible page on open. A live invalidation can update the composer
  // and approvals behind the dialog without moving a reader's selection.
  const [history, setHistory] = useState(() => readHistory(chat));
  const [query, setQuery] = useState(''),
    [role, setRole] = useState(''),
    [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const results = useMemo(() => findMessages(history.rows, query, role), [history, query, role]);
  const active = results[index]?.row.id;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    const view = list.current;
    if (!view) return;
    const row = view.querySelector('[aria-current="true"]');
    const mark = row?.querySelector('mark');
    if (mark) mark.scrollIntoView({ block: 'center' });
    else if (row) row.scrollIntoView({ block: 'start' });
    else view.scrollTop = 0;
  }, [active, query, role]);
  function move(by: number) {
    if (results.length) setIndex((index + by + results.length) % results.length);
  }
  async function earlier() {
    if (!history.next || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const page = await api.snapshot(history.id, history.next);
      setHistory(readHistory(page, history));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog className="chat-history" ref={dialog} aria-labelledby="history-title" onClose={onClose}>
      <div className="row">
        <h2 id="history-title">{t('查找聊天记录', 'Find in chat')}</h2>
        <button aria-label={t('关闭', 'Close')} onClick={() => dialog.current?.close()}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="history-search">
        <input
          type="search"
          autoFocus
          maxLength={256}
          value={query}
          aria-label={t('搜索已加载的消息', 'Search loaded messages')}
          placeholder={t('搜索正文和附件名', 'Text or attachment name')}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              move(e.shiftKey ? -1 : 1);
            }
          }}
        />
        <select
          aria-label={t('发送者', 'Sender')}
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setIndex(0);
          }}
        >
          <option value="">{t('全部', 'Everyone')}</option>
          <option value="user">{t('我', 'Me')}</option>
          <option value="assistant">{t('助手', 'Assistant')}</option>
        </select>
      </div>
      <div className="row">
        <small role="status">
          {results.length ? index + 1 : 0} / {results.length} · {t('已加载', 'Loaded')}{' '}
          {history.rows.length}
        </small>
        <div className="chat-tools">
          <button disabled={results.length < 2} onClick={() => move(-1)}>
            {t('上一条', 'Previous')}
          </button>
          <button disabled={results.length < 2} onClick={() => move(1)}>
            {t('下一条', 'Next')}
          </button>
        </div>
      </div>
      <div
        className="history-list"
        tabIndex={0}
        ref={list}
        role="region"
        aria-label={t('从新到旧', 'Newest first')}
      >
        {!results.length && (
          <p>{t('已加载的消息中没有匹配项。', 'No matches in loaded messages.')}</p>
        )}
        {results.map(({ row, start, length }) => (
          <article key={row.id} aria-current={row.id === active}>
            <small>
              {row.role === 'user' ? t('我', 'Me') : t('助手', 'Assistant')}
              {row.createdAt && ' · ' + new Date(row.createdAt).toLocaleString()}
            </small>
            <p dir="auto">
              {length ? (
                <>
                  {row.text.slice(0, start)}
                  <mark>{row.text.slice(start, start + length)}</mark>
                  {row.text.slice(start + length)}
                </>
              ) : (
                row.text
              )}
            </p>
          </article>
        ))}
      </div>
      {failed && (
        <p role="alert">
          {t(
            '无法加载更早的消息，请重试或重新打开记录。',
            'Could not load earlier messages. Retry or reopen history.',
          )}
        </p>
      )}
      {history.stalled && (
        <p role="alert">
          {t('无法继续翻页，请重新打开记录。', 'History stopped advancing. Reopen to try again.')}
        </p>
      )}
      <div className="row">
        <small>{t('打开时的记录 · 从新到旧', 'Snapshot · Newest first')}</small>
        {history.next ? (
          <button disabled={busy} onClick={() => void earlier()}>
            {busy ? t('加载中…', 'Loading…') : t('加载更早记录', 'Load earlier')}
          </button>
        ) : (
          !history.stalled && <small>{t('没有更早的记录', 'No earlier messages')}</small>
        )}
      </div>
    </dialog>
  );
}
