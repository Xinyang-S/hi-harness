import { useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@hi-harness/contracts';
import { Icon, useCopy, useLocale } from './ui/index';
import { messageSource, readSource, type MessageSource } from './message-source';
import type { Runtime } from './runtime';
import './message-source.css';

export function MessageSourceLink({
  api,
  message,
  conversationId,
}: {
  api: Runtime;
  message: ChatMessage;
  conversationId: string;
}) {
  const source = messageSource(message, conversationId);
  return source ? <SourceButton key={JSON.stringify(source)} source={source} api={api} /> : null;
}

function SourceButton({ source, api }: { source: MessageSource; api: Runtime }) {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="source-link" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {source.kind === 'goal' ? t('目标来源', 'Goal source') : t('消息来源', 'Message source')}
      </button>
      {open && <SourceDialog initial={source} api={api} dismiss={() => setOpen(false)} />}
    </>
  );
}

function SourceDialog({
  initial,
  api,
  dismiss,
}: {
  initial: MessageSource;
  api: Runtime;
  dismiss: () => void;
}) {
  const t = useCopy();
  const dialog = useRef<HTMLDialogElement>(null);
  const [path, setPath] = useState([initial]);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      className="source-dialog"
      aria-label={t('消息来源', 'Message source')}
      ref={dialog}
      onClose={dismiss}
    >
      <div className="source-heading">
        <strong>
          {path.length === 1
            ? t('消息来源', 'Message source')
            : t('上游执行', 'Earlier run') + ' · ' + path.length}
        </strong>
        <button aria-label={t('关闭', 'Close')} onClick={() => dialog.current?.close()}>
          <Icon name="close" size={17} />
        </button>
      </div>
      <SourceDetails
        key={JSON.stringify([path, revision])}
        api={api}
        path={path}
        follow={(item) => setPath([...path, item])}
      />
      <div className="source-controls">
        {path.length > 1 && (
          <button onClick={() => setPath(path.slice(0, -1))}>{t('返回上一步', 'Back')}</button>
        )}
        <button onClick={() => refresh((n) => n + 1)}>
          <Icon name="refresh" size={15} />
          {t('刷新', 'Refresh')}
        </button>
      </div>
    </dialog>
  );
}

function SourceDetails({
  api,
  path,
  follow,
}: {
  api: Runtime;
  path: readonly MessageSource[];
  follow: (item: MessageSource) => void;
}) {
  const t = useCopy(),
    locale = useLocale();
  const [result, setResult] = useState<Awaited<ReturnType<typeof readSource>> | null>(null);
  useEffect(() => {
    const request = new AbortController();
    void readSource(api, path, request.signal)
      .catch(() => undefined)
      .then((data) => {
        if (!request.signal.aborted) setResult(data);
      });
    return () => request.abort();
  }, [api, path]);
  if (!result)
    return (
      <p className="source-body" role="status">
        {result === null
          ? t('正在读取来源…', 'Reading source…')
          : t(
              '无法读取来源。请检查连接和会话访问权限。',
              'Source unavailable. Check your connection and access to the conversation.',
            )}
      </p>
    );

  const trigger = {
    human: t('用户消息', 'User message'),
    event: t('事件', 'Event'),
    platform: t('平台操作', 'Platform action'),
    session: t('其他会话', 'Another conversation'),
  }[result.trigger];
  const status = {
    starting: t('启动中', 'Starting'),
    running: t('执行中', 'Running'),
    succeeded: t('已完成', 'Completed'),
    cancelled: t('已取消', 'Cancelled'),
    failed: t('执行失败', 'Failed'),
    awaiting_approval: t('等待审批', 'Awaiting approval'),
    unknown_outcome: t('结果未知', 'Unknown outcome'),
  }[result.status];
  const format = (date: string) =>
    Number.isFinite(Date.parse(date)) ? new Date(date).toLocaleString(locale) : '—';
  const { previous, tools } = result;
  return (
    <div className="source-body" tabIndex={0}>
      <div className="source-kind">
        {result.purpose === 'goal'
          ? t('来源目标', 'Source goal')
          : t('来源会话', 'Source conversation')}
      </div>
      <h3>{result.title || t('未命名会话', 'Untitled conversation')}</h3>
      <dl>
        <dt>{t('触发方式', 'Triggered by')}</dt>
        <dd>{trigger}</dd>
        <dt>{t('执行状态', 'Run status')}</dt>
        <dd>{status}</dd>
        <dt>{t('开始', 'Started')}</dt>
        <dd>{format(result.startedAt)}</dd>
        {result.endedAt && (
          <>
            <dt>{t('结束', 'Ended')}</dt>
            <dd>{format(result.endedAt)}</dd>
          </>
        )}
      </dl>
      {result.summary && <p dir="auto">{result.summary}</p>}
      {previous === 'cycle' ? (
        <small>{t('已查看此执行，追溯到此为止。', 'This run already appears in the chain.')}</small>
      ) : previous === 'limit' ? (
        <small>{t('最多查看四次关联执行。', 'Showing up to four linked runs.')}</small>
      ) : (
        previous && (
          <button className="primary" onClick={() => follow(previous)}>
            {t('查看触发此消息的执行', 'View triggering run')}
          </button>
        )
      )}
      {tools.items.length > 0 && (
        <section>
          <strong>{t('工具调用', 'Tool calls')}</strong>
          <ul>
            {tools.items.map((tool) => (
              <li key={tool.name}>
                <code>{tool.name}</code>
                <span>
                  × {tool.count}
                  {tool.failed > 0 && ' · ' + t(tool.failed + ' 次失败', tool.failed + ' failed')}
                  {tool.unconfirmed > 0 &&
                    ' · ' +
                      t(
                        tool.unconfirmed + ' 次未记录结果',
                        tool.unconfirmed + ' without recorded results',
                      )}
                </span>
              </li>
            ))}
          </ul>
          {tools.omitted > 0 && (
            <small>
              {t('另有 ' + tools.omitted + ' 种工具未列出', tools.omitted + ' more tools omitted')}
            </small>
          )}
        </section>
      )}
    </div>
  );
}
