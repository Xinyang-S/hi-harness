import { useEffect, useMemo, useRef, useState } from 'react';
import type { ConversationArtifact } from '@hi-harness/contracts';
import { Icon, MarkdownView, useCopy } from './ui/index';
import type { Runtime } from './runtime';
import {
  artifactMatches,
  markdownLimit,
  preparePreview,
  sourcePage,
  type Preview,
} from './artifact-preview';
import './artifact-browser.css';

type Props = {
  conversationId: string;
  items: readonly ConversationArtifact[];
  read: Runtime['previewArtifact'];
};

export function ArtifactBrowser(props: Props) {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  return (
    <div className="artifact-trigger content">
      <button aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="folder" size={17} />
        {t('会话产物', 'Artifacts')} · {props.items.length}
        <Icon name="chevron-right" size={14} />
      </button>
      {open && <BrowserDialog {...props} onClose={() => setOpen(false)} />}
    </div>
  );
}

const pageSize = 16;

function BrowserDialog({ items, conversationId, read, onClose }: Props & { onClose: () => void }) {
  const t = useCopy();
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [id, setId] = useState<string>();
  const [page, setPage] = useState(0);
  const rows = useMemo(() => artifactMatches(items, query), [items, query]);
  const start = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1)) * pageSize;
  const selected = id ? items.find((item) => item.id === id) : undefined;
  useEffect(() => {
    dialog.current?.showModal();
    search.current?.focus();
  }, []);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query, start]);
  function back() {
    setId(undefined);
    requestAnimationFrame(() => search.current?.focus());
  }
  return (
    <dialog
      ref={dialog}
      className="artifact-dialog"
      aria-label={t('会话产物', 'Artifacts')}
      onClose={onClose}
    >
      <div className="artifact-heading">
        <strong>
          {t('会话产物', 'Artifacts')} · {items.length}
        </strong>
        <button aria-label={t('关闭', 'Close')} onClick={() => dialog.current?.close()}>
          <Icon name="close" />
        </button>
      </div>
      <div className="artifact-grid" data-reading={!!id}>
        <section className="artifact-list">
          <input
            type="search"
            ref={search}
            aria-label={t('搜索产物', 'Search artifacts')}
            placeholder={t('搜索标题、类型或标签', 'Search titles, types or tags')}
            value={query}
            onChange={(event) => {
              setPage(0);
              setId(undefined);
              setQuery(event.target.value);
            }}
          />
          <div ref={list} className="artifact-rows">
            {!rows.length && <p role="status">{t('没有匹配的产物。', 'No matching artifacts.')}</p>}
            {rows.slice(start, start + pageSize).map((item) => {
              const time = new Date(item.createdAt);
              return (
                <button
                  key={item.id}
                  aria-current={id === item.id ? true : undefined}
                  onClick={() => setId(item.id)}
                >
                  <strong>{item.title}</strong>
                  <small>
                    {[
                      item.subtype || item.type,
                      Number.isFinite(time.getTime()) ? time.toLocaleString() : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                  {item.summary && <span>{item.summary}</span>}
                </button>
              );
            })}
          </div>
          {rows.length > pageSize && (
            <div className="artifact-controls">
              <button
                disabled={!start}
                onClick={() => {
                  setId(undefined);
                  setPage(start / pageSize - 1);
                }}
              >
                {t('上一页', 'Previous')}
              </button>
              <small>
                {start / pageSize + 1} / {Math.ceil(rows.length / pageSize)}
              </small>
              <button
                disabled={start + pageSize >= rows.length}
                onClick={() => {
                  setId(undefined);
                  setPage(start / pageSize + 1);
                }}
              >
                {t('下一页', 'Next')}
              </button>
            </div>
          )}
        </section>
        <section className="artifact-reader">
          {id && (
            <button className="artifact-back" onClick={back}>
              {t('返回列表', 'Back to list')}
            </button>
          )}
          {selected ? (
            <ArtifactContent
              key={JSON.stringify([selected.id, selected.title, selected.createdAt])}
              item={selected}
              conversationId={conversationId}
              read={read}
            />
          ) : (
            <p role="status" className="artifact-placeholder">
              {id
                ? t('该产物已不在当前会话中。', 'This artifact is no longer in this chat.')
                : t(
                    '选择一项，从主机加载预览。',
                    'Choose an artifact to load its preview from the host.',
                  )}
            </p>
          )}
        </section>
      </div>
    </dialog>
  );
}

type Loaded = { preview: Preview; url?: string };

function ArtifactContent({
  item,
  conversationId,
  read,
}: { item: ConversationArtifact } & Omit<Props, 'items'>) {
  const t = useCopy();
  const title = useRef<HTMLHeadingElement>(null);
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    title.current?.focus();
    setLoaded(undefined);
    setFailed(false);
    void read(conversationId, item.id)
      .then((result) => {
        if (!active) return;
        const preview = preparePreview(item.title, result);
        if (preview.kind === 'file') {
          url = URL.createObjectURL(preview.blob);
          setLoaded({ preview, url });
        } else setLoaded({ preview });
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [read, conversationId, item.id, item.title, retry]);
  const preview = loaded?.preview;
  return (
    <>
      <h2 tabIndex={-1} ref={title}>
        {item.title}
      </h2>
      {failed || preview?.kind === 'unavailable' ? (
        <div role="alert" className="artifact-problem">
          <p>
            {preview?.kind === 'unavailable' && preview.tooLarge
              ? t('该产物超过主机预览大小上限。', 'This artifact exceeds the host preview limit.')
              : t(
                  '无法预览该产物，请检查连接或访问权限。',
                  'Preview unavailable. Check the connection and access to this artifact.',
                )}
          </p>
          <button onClick={() => setRetry((n) => n + 1)}>{t('重试', 'Retry')}</button>
        </div>
      ) : !preview ? (
        <p role="status">{t('正在加载…', 'Loading…')}</p>
      ) : preview.kind === 'link' ? (
        <>
          <p>{t('这是外部链接，将在新标签页中打开。', 'This external link opens in a new tab.')}</p>
          <a href={preview.href} target="_blank" rel="noopener noreferrer">
            {preview.href}
          </a>
        </>
      ) : (
        <>
          <div className="artifact-controls">
            <a download={preview.filename} href={loaded?.url}>
              <Icon name="download" size={16} />
              {t('保存预览', 'Save preview')}
            </a>
            <small>
              {preview.filename} · {preview.blob.size.toLocaleString()} {t('字节', 'bytes')}
            </small>
          </div>
          {preview.format === 'image' ? (
            <img alt={item.title} src={loaded?.url} onError={() => setFailed(true)} />
          ) : preview.format === 'audio' ? (
            <audio controls preload="metadata" src={loaded?.url} onError={() => setFailed(true)} />
          ) : (
            'content' in preview && (
              <TextPreview content={preview.content} format={preview.format} />
            )
          )}
        </>
      )}
    </>
  );
}

function TextPreview({
  content,
  format,
}: {
  content: string;
  format: 'text' | 'html' | 'markdown';
}) {
  const t = useCopy();
  const markdown = format === 'markdown' && content.length <= markdownLimit;
  const [source, setSource] = useState(!markdown);
  const [page, setPage] = useState(0);
  const current = sourcePage(content, page);
  return (
    <>
      {markdown ? (
        <button className="artifact-source" onClick={() => setSource(!source)}>
          {source ? t('显示排版', 'Show formatted') : t('查看源码', 'Show source')}
        </button>
      ) : format === 'markdown' ? (
        <small>{t('长文档以源码显示。', 'Long Markdown documents are shown as source.')}</small>
      ) : format === 'html' ? (
        <small>
          {t(
            'HTML 仅显示源码，保存为纯文本。',
            'HTML is displayed as source and saved as plain text.',
          )}
        </small>
      ) : null}
      {source ? (
        <>
          {current.pages > 1 && (
            <div className="artifact-controls">
              <button disabled={!current.index} onClick={() => setPage(current.index - 1)}>
                {t('上一段', 'Previous section')}
              </button>
              <small>
                {current.index + 1} / {current.pages}
              </small>
              <button
                disabled={current.index + 1 === current.pages}
                onClick={() => setPage(current.index + 1)}
              >
                {t('下一段', 'Next section')}
              </button>
            </div>
          )}
          <pre>{current.text}</pre>
        </>
      ) : (
        <MarkdownView source={content} />
      )}
    </>
  );
}
