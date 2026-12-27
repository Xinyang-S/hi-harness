import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MessageReference, SessionReferenceSource } from '@hi-harness/contracts';
import { Icon, useCopy, useLocale } from './ui/index';
import {
  availableSources,
  displayTitle,
  excerptOf,
  referenceLimit,
  reviewReference,
  snapshotId,
  type DraftReference,
} from './session-reference';
import type { Runtime } from './runtime';
import './session-reference.css';

type Api = Runtime['references'];
type PickerProps = {
  profileId: string;
  api: Api;
  refs: DraftReference[];
  update: (refs: DraftReference[]) => void;
  busy: boolean;
  unavailable: boolean;
};

function Dialog({ children, close }: { children: ReactNode; close: () => void }) {
  const t = useCopy();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={t('会话引用', 'Session references')}
      className="reference-dialog"
      onClose={close}
    >
      <div className="reference-head">
        <strong>{t('会话引用', 'Session references')}</strong>
        <button aria-label={t('关闭', 'Close')} onClick={() => dialog.current?.close()}>
          <Icon name="close" size={17} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

// A new source, query, page or selected session mounts a separate read. Ignore results after dismissal.
function Read<T>({
  load,
  children,
}: {
  load: (signal: AbortSignal) => Promise<T | undefined>;
  children: (data: T) => ReactNode;
}) {
  const t = useCopy();
  const [data, setData] = useState<T>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    void load(request.signal)
      .catch(() => undefined)
      .then((response) => {
        if (request.signal.aborted) return;
        if (response === undefined) setError(true);
        else setData(response);
      });
    return () => request.abort();
  }, [retry]);
  if (error)
    return (
      <div role="alert">
        {t(
          '无法读取会话。请检查连接和访问权限。',
          'Session unavailable. Check your connection and access.',
        )}
        <button
          onClick={() => {
            setError(false);
            setRetry((n) => n + 1);
          }}
        >
          {t('重试', 'Retry')}
        </button>
      </div>
    );
  return data === undefined ? <p role="status">{t('读取中…', 'Loading…')}</p> : children(data);
}

function Review({
  metadata,
  excerpt,
  truncated,
}: {
  metadata: MessageReference;
  excerpt: string;
  truncated: boolean;
}) {
  const t = useCopy();
  return (
    <>
      <small>{metadata.sourceLabel}</small>
      <strong dir="auto">
        {displayTitle(metadata.title) || t('未命名会话', 'Untitled session')}
      </strong>
      <small>
        {truncated
          ? t('仅显示前 3,000 个字符', 'First 3,000 characters only')
          : t('完整快照', 'Complete snapshot')}
      </small>
      <pre dir="auto" tabIndex={0}>
        {excerpt}
      </pre>
    </>
  );
}

export function SentReferences({ refs, api }: { refs: MessageReference[]; api: Api }) {
  const t = useCopy();
  const [selected, setOpen] = useState<string>();
  const open = refs.find((item) => item.id === selected);
  return (
    <div className="reference-bar">
      {refs.map((item, index) => (
        <button
          key={index}
          className="reference-name"
          disabled={!snapshotId(item.id)}
          onClick={() => setOpen(item.id)}
        >
          {item.sourceLabel} · {displayTitle(item.title) || t('未命名会话', 'Untitled session')}
        </button>
      ))}
      {open && (
        <Dialog close={() => setOpen(undefined)}>
          <Read load={async () => excerptOf((await api.preview(open.id)).content)}>
            {(data) => <Review metadata={open} {...data} />}
          </Read>
        </Dialog>
      )}
    </div>
  );
}

export function ReferencePicker(props: PickerProps) {
  const t = useCopy();
  const { refs, busy, unavailable, update } = props;
  const [open, setOpen] = useState<'library' | DraftReference>();
  useEffect(() => {
    if (unavailable) setOpen(undefined);
  }, [unavailable]);
  function close() {
    setOpen(undefined);
  }
  return (
    <div className="reference-bar">
      <button
        disabled={busy || unavailable || refs.length >= referenceLimit}
        onClick={() => setOpen('library')}
      >
        {t('引用会话', 'Reference session')}
        {!!refs.length && ' · ' + refs.length + '/' + referenceLimit}
      </button>
      {refs.map((item) => {
        const name = item.metadata.title || item.metadata.sourceLabel;
        return (
          <span key={item.metadata.id}>
            <button className="reference-name" disabled={unavailable} onClick={() => setOpen(item)}>
              {name}
            </button>
            <button
              disabled={busy}
              aria-label={t('移除引用', 'Remove reference') + ' ' + name}
              onClick={() => update(refs.filter((r) => r !== item))}
            >
              <Icon name="close" size={15} />
            </button>
          </span>
        );
      })}
      {!unavailable && open && (
        <Dialog close={close}>
          {open === 'library' ? (
            <Read load={async () => availableSources(await props.api.sources(), props.profileId)}>
              {(sources) =>
                sources.length ? (
                  <Library {...props} close={close} sources={sources} />
                ) : (
                  <p>
                    {t(
                      '当前运行配置没有可用来源。',
                      'No session sources for this runtime profile.',
                    )}
                  </p>
                )
              }
            </Read>
          ) : (
            <Review {...open} />
          )}
        </Dialog>
      )}
    </div>
  );
}

function Library({
  profileId,
  api,
  sources,
  refs,
  update,
  close,
}: PickerProps & { sources: SessionReferenceSource[]; close: () => void }) {
  const t = useCopy(),
    locale = useLocale();
  const [source, setSource] = useState(sources[0]!);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const [selected, setSelected] = useState('');
  const cursor = pages.at(-1);
  if (selected)
    return (
      <>
        <button className="reference-back" onClick={() => setSelected('')}>
          {t('返回列表', 'Back to sessions')}
        </button>
        <Read load={(signal) => reviewReference(api, profileId, source, selected, signal)}>
          {(item) => {
            const duplicate = refs.some((ref) => ref.metadata.id === item.metadata.id);
            return (
              <>
                <Review {...item} />
                <p>
                  {t(
                    '点击发送后，模型会收到以上来源、标题和摘录。添加到草稿不会发送消息。',
                    'When you send the message, the model receives the source, title and excerpt shown above.',
                  )}
                </p>
                <button
                  className="primary"
                  disabled={duplicate || refs.length >= referenceLimit}
                  onClick={() => {
                    update([...refs, item]);
                    close();
                  }}
                >
                  {duplicate ? t('已添加', 'Already attached') : t('添加到草稿', 'Add to draft')}
                </button>
              </>
            );
          }}
        </Read>
      </>
    );
  return (
    <>
      <select
        aria-label={t('会话来源', 'Session source')}
        value={source.id}
        onChange={(e) => {
          setSource(sources.find((s) => s.id === e.target.value)!);
          setSearch('');
          setQuery('');
          setPages([]);
        }}
      >
        {sources.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label}
            {item.profileId ? ' · ' + item.profileId : ''}
          </option>
        ))}
      </select>
      {source.searchable && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPages([]);
            setQuery(search.trim());
          }}
        >
          <input
            type="search"
            aria-label={t('搜索会话', 'Search sessions')}
            maxLength={200}
            placeholder={t('搜索会话', 'Search sessions')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="submit">{t('搜索', 'Search')}</button>
        </form>
      )}
      <p>
        {t(
          '选择会话后，主机会保存完整快照，浏览器会读取快照并展示开头最多 3,000 个字符供你核对。',
          'Selecting a session saves a full snapshot on the host. This browser reads it and shows up to the first 3,000 characters for review.',
        )}
      </p>
      <Read
        key={JSON.stringify([source.id, query, cursor])}
        load={() =>
          api.list({
            sourceId: source.id,
            ...(query ? { query } : {}),
            ...(cursor ? { cursor } : {}),
          })
        }
      >
        {(page) => {
          const next = page.nextCursor;
          return (
            <>
              <div className="reference-list">
                {!page.items.length && <p>{t('未找到会话', 'No sessions found')}</p>}
                {page.items.map((item) => (
                  <button key={item.id} onClick={() => setSelected(item.id)}>
                    <span dir="auto">
                      {displayTitle(item.title) || t('未命名会话', 'Untitled session')}
                    </span>
                    <small>
                      {[
                        item.project?.name,
                        item.updatedAt && Number.isFinite(Date.parse(item.updatedAt))
                          ? new Date(item.updatedAt).toLocaleString(locale)
                          : undefined,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </button>
                ))}
              </div>
              {(!!cursor || !!next) && (
                <div className="reference-pages">
                  <button disabled={!cursor} onClick={() => setPages(pages.slice(0, -1))}>
                    {t('上一页', 'Previous')}
                  </button>
                  <small>{pages.length + 1}</small>
                  <button
                    disabled={!next || pages.includes(next)}
                    onClick={() => next && setPages([...pages, next])}
                  >
                    {t('下一页', 'Next')}
                  </button>
                </div>
              )}
            </>
          );
        }}
      </Read>
    </>
  );
}
