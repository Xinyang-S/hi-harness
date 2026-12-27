import { useEffect, useRef, useState } from 'react';
import type { Runtime } from './runtime';
import type { Draft } from './sidechat';
import { Icon, useCopy } from './ui/index';
import './sidechat.css';

type Api = Runtime['sidechat'];
type Data<K extends keyof Api> = Awaited<ReturnType<Api[K]>>;
type Props = { api: Api; online: boolean; refresh: () => void; openChat: (id: string) => void };
type Problem = 'load' | 'inspect' | 'rejected' | 'unknown' | 'missing' | 'open';

export function NewSidechat({ api, online, refresh, openChat }: Props) {
  const t = useCopy();
  const [show, setShow] = useState(false);
  const [title, setTitle] = useState('');
  const [profileId, selectProfile] = useState('');
  const [folderId, selectFolder] = useState('');
  const [catalog, setCatalog] = useState<Data<'catalog'>>();
  const [inspection, setInspection] = useState<Data<'inspect'>>();
  const [revision, reload] = useState(0);
  const [pending, setPending] = useState<Draft>();
  const [created, setCreated] = useState<Data<'create'>>();
  const [problem, setProblem] = useState<Problem>();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false),
    dialog = useRef<HTMLDialogElement>(null);
  useEffect(
    () => () => {
      locked.current = false;
    },
    [],
  );
  useEffect(() => {
    if (show) dialog.current?.showModal();
  }, [show]);
  useEffect(() => {
    if (!show || pending || !online) return;
    let live = true;
    setCatalog(undefined);
    setInspection(undefined);
    setProblem(undefined);
    void api.catalog().then(
      (result) => {
        if (live) setCatalog(result);
      },
      () => {
        if (live) setProblem('load');
      },
    );
    return () => {
      live = false;
    };
  }, [api, show, online, revision]);
  const profile = catalog?.profiles.find((p) => p.profileId === profileId);
  const folder = catalog?.folders.find((f) => f.id === folderId);
  useEffect(() => {
    if (!show || !online || !profile || pending) return;
    let live = true;
    setInspection(undefined);
    setProblem(undefined);
    void api.inspect(profile).then(
      (result) => {
        if (live) setInspection(result);
      },
      () => {
        if (live) setProblem('inspect');
      },
    );
    return () => {
      live = false;
    };
  }, [api, profile, show, online]);

  const ready =
    !!profile &&
    inspection?.ready &&
    (!folderId || !!folder) &&
    !!title.trim() &&
    title.trim().length <= 120;
  const permission = (mode: Data<'inspect'>['permission']) =>
    mode === 'full'
      ? t('完全访问', 'Full access')
      : mode === 'auto'
        ? t('自动', 'Auto')
        : mode === 'ask'
          ? t('每次询问', 'Always ask')
          : t('使用主机默认权限', 'Host default');
  const fail =
    problem &&
    {
      load: t('无法读取可用的执行器和分组。', 'Could not load runtimes and folders.'),
      inspect: t('无法确认此配置是否可用。', 'Could not check this runtime profile.'),
      rejected: t(
        '主机未接受创建请求。请刷新列表并检查主机版本、模型与分组。',
        'The host rejected creation. Refresh and check the host version, model and folder.',
      ),
      unknown: t(
        '未收到确认。重试将沿用同一个创建请求。',
        'Creation is unconfirmed. Retry uses the same request ID.',
      ),
      missing: t(
        '此旁聊已归档、已切换配置或不再可用。',
        'The side chat is archived, has switched profiles or is no longer available.',
      ),
      open: t(
        '无法确认旁聊状态。可以重新检查。',
        'Could not confirm the side chat is still available. Try opening it again.',
      ),
    }[problem];

  function done() {
    setCreated(undefined);
    setPending(undefined);
    setTitle('');
    selectProfile('');
    selectFolder('');
    setProblem(undefined);
    setShow(false);
  }
  async function submit() {
    if (locked.current || !online || (!pending && !ready)) return;
    const input = pending ?? {
      profileId,
      clientConversationId: crypto.randomUUID(),
      draft: { title: title.trim(), ...(folderId ? { folderId } : {}) },
    };
    locked.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      if (created) {
        const active = await api.active(created.id, input.profileId);
        if (!locked.current || !dialog.current?.open) return;
        if (!active) {
          setProblem('missing');
          return;
        }
        done();
        openChat(created.id);
        return;
      }
      setPending(input);
      const chat = await api.create(input);
      if (!locked.current) return;
      setCreated(chat);
      refresh();
    } catch (error) {
      if (!locked.current) return;
      if (created) {
        setProblem('open');
        return;
      }
      const { status, code } = (error ?? {}) as { status?: number; code?: string };
      if (!pending && (status === 400 || status === 404 || code === 'sidechat_model_required')) {
        setPending(undefined);
        setProblem('rejected');
      } else setProblem('unknown');
    } finally {
      if (locked.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <>
      <button className="start-sidechat" onClick={() => setShow(true)}>
        <Icon name="plus" size={17} />
        {pending ? t('核对旁聊创建', 'Check side chat creation') : t('新建旁聊', 'New side chat')}
      </button>
      {show && (
        <dialog
          className="new-sidechat"
          aria-label={t('新建旁聊', 'New side chat')}
          ref={dialog}
          onKeyDown={(e) => e.stopPropagation()}
          onClose={() => {
            if (created) done();
            else setShow(false);
          }}
        >
          <div className="row">
            <strong>
              {created ? t('旁聊已创建', 'Side chat created') : t('新建旁聊', 'New side chat')}
            </strong>
            <button aria-label={t('关闭', 'Close')} onClick={() => dialog.current?.close()}>
              <Icon name="close" size={17} />
            </button>
          </div>
          {created ? (
            <div className="sidechat-receipt">
              <strong>{created.title || pending?.draft.title}</strong>
              <span>
                {pending?.profileId} · {permission(created.permission)}
              </span>
              <p>
                {t(
                  '没有发送消息。打开旁聊会离开当前页面，请先保留未发送的内容。',
                  'No message was sent. Opening this chat leaves the current page. Keep any unsent text before switching.',
                )}
              </p>
            </div>
          ) : (
            <>
              <p>
                {t(
                  '创建空白旁聊。发送第一条消息时才会开始执行。',
                  'Create an empty side chat. The first message starts the run.',
                )}
              </p>
              <fieldset disabled={busy || !!pending}>
                <label>
                  {t('旁聊名称', 'Side chat name')}
                  <input
                    value={title}
                    maxLength={120}
                    placeholder={t('例如，复核周报', 'Review the weekly report')}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <label>
                  {t('运行配置', 'Runtime profile')}
                  <select
                    value={profileId}
                    onChange={(e) => {
                      selectProfile(e.target.value);
                      setInspection(undefined);
                      setProblem(undefined);
                    }}
                  >
                    <option value="">{t('选择配置', 'Select a profile')}</option>
                    {catalog?.profiles.map((row) => (
                      <option key={row.profileId} value={row.profileId}>
                        {row.kind} · {row.profileId}
                      </option>
                    ))}
                  </select>
                </label>
                {inspection && (
                  <small>
                    {inspection.ready
                      ? permission(inspection.permission)
                      : t('此执行器或模型不可用。', 'This runtime or model is unavailable.')}
                  </small>
                )}
                <label>
                  {t('旁聊分组', 'Side chat folder')}
                  <select value={folderId} onChange={(e) => selectFolder(e.target.value)}>
                    <option value="">{t('不分组', 'No folder')}</option>
                    {catalog?.folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
              </fieldset>
              {catalog && folderId && !folder && (
                <p role="alert">{t('分组已变更，请重新选择。', 'Choose a folder again.')}</p>
              )}
              {catalog && !catalog.profiles.length && (
                <p>
                  {t(
                    '请先在主机配置可用的执行器。',
                    'Set up a supported runtime on the host first.',
                  )}
                </p>
              )}
            </>
          )}
          {!online ? (
            <p role="status">{t('重新连接后可继续。', 'Reconnect to continue.')}</p>
          ) : fail ? (
            <p role="alert">{fail}</p>
          ) : busy || (!pending && (!catalog || (profile && !inspection))) ? (
            <p role="status">{t('请稍候…', 'Please wait…')}</p>
          ) : null}
          <div className="sidechat-actions">
            {!pending && (
              <button disabled={busy || !online} onClick={() => reload((n) => n + 1)}>
                <Icon name="refresh" size={15} />
                {t('刷新列表', 'Refresh list')}
              </button>
            )}
            {pending && !busy && (
              <button onClick={() => (created ? done() : setShow(false))}>
                {t('稍后处理', 'Later')}
              </button>
            )}
            <button
              className="primary"
              disabled={!online || busy || (!pending && !ready)}
              onClick={() => void submit()}
            >
              {created
                ? t('打开旁聊', 'Open side chat')
                : pending
                  ? t('重试创建', 'Retry creation')
                  : t('创建旁聊', 'Create side chat')}
            </button>
          </div>
          {pending && !busy && !created && (
            <details>
              <summary>{t('放弃核对', 'Stop checking')}</summary>
              <p>
                {t(
                  '旁聊可能已创建。请先检查会话列表，放弃核对不会删除任何会话。',
                  'The side chat may already exist. Check the conversation list first. Stopping here keeps any created chat.',
                )}
              </p>
              <button onClick={done}>{t('放弃此请求', 'Forget this request')}</button>
            </details>
          )}
        </dialog>
      )}
    </>
  );
}
