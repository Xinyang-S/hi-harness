import { useEffect, useId, useRef, useState } from 'react';
import type { Runtime } from './runtime';
import {
  activityMessage,
  excerptLimit,
  selectedExcerpt,
  type ActivityReference,
  type ActivityQuestion,
} from './activity-reference';
import { Icon, useCopy } from './ui/index';
import './activity-reference.css';

export type ActivitySelection = {
  reference: ActivityReference;
  mainId: string;
  summary: string;
  createdAt: string;
};

export function ActivityDialog({
  api,
  selected,
  open,
  close,
}: {
  api: Runtime;
  selected: ActivitySelection;
  open: (id: string) => void;
  close: () => void;
}) {
  const t = useCopy(),
    id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const { mainId, reference, createdAt } = selected;
  // Native text selections use normalized textarea offsets.
  const source = selected.summary.replace(/\r\n?/g, '\n');
  const [range, setRange] = useState([0, 0] as [number, number]);
  const [phrase, setPhrase] = useState('');
  const [excerpt, quote] = useState(''),
    [text, edit] = useState(''),
    [status, setStatus] = useState<'ready' | 'busy' | 'unavailable' | 'unconfirmed'>('ready');
  const attempt = useRef<ActivityQuestion | null>(null);
  const sending = useRef<AbortController | null>(null);
  const locked = status === 'busy' || !!attempt.current;
  const selection = selectedExcerpt(source, range[0], range[1]);
  const exact = selectedExcerpt(phrase, 0, phrase.length) && source.includes(phrase);
  const message = activityMessage(reference.title, createdAt, excerpt, text);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      sending.current?.abort();
      element.close();
    };
  }, []);

  async function submit() {
    if (!message || sending.current) return;
    const controller = new AbortController();
    sending.current = controller;
    setStatus('busy');
    try {
      const question = attempt.current ?? {
        text: message,
        mainId,
        reference,
        clientMessageId: crypto.randomUUID(),
      };
      const result = await api.activity.ask(question, controller.signal);
      if (controller.signal.aborted) return;
      if (result === 'sent') {
        open(question.mainId);
        return;
      }
      if (result === 'unconfirmed') attempt.current = question;
      setStatus(attempt.current ? 'unconfirmed' : 'unavailable');
    } catch {
      if (!controller.signal.aborted) setStatus(attempt.current ? 'unconfirmed' : 'unavailable');
    } finally {
      sending.current = null;
    }
  }

  function dismiss() {
    sending.current?.abort();
    close();
  }

  return (
    <dialog
      ref={dialog}
      className="activity-review"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <div className="activity-heading">
        <h2 id={id}>{t('向主聊追问', 'Ask Main chat')}</h2>
        <button type="button" aria-label={t('关闭', 'Close')} onClick={dismiss}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="activity-content">
        <strong>{reference.title}</strong>
        <small>{new Date(createdAt).toLocaleString()}</small>
        <details>
          <summary>{t('来源编号', 'Source IDs')}</summary>
          <p>
            {t('事件', 'Event')} · {reference.eventId}
          </p>
          {reference.batchId && (
            <p>
              {t('决策', 'Decision')} · {reference.batchId}
            </p>
          )}
        </details>
        {!excerpt ? (
          <>
            <label>
              {t('选中要引用的文字', 'Select a passage to quote')}
              <textarea
                className="activity-source"
                rows={5}
                readOnly
                value={source}
                onSelect={(event) => {
                  const { selectionStart, selectionEnd } = event.currentTarget;
                  setRange([selectionStart, selectionEnd]);
                }}
              />
            </label>
            <small role="status">
              {t('已选字符', 'Characters selected')} · {range[1] - range[0]} / {excerptLimit}
            </small>
            <div className="activity-actions">
              {source.length <= excerptLimit && (
                <button type="button" onClick={() => quote(source)}>
                  {t('引用全文', 'Quote all')}
                </button>
              )}
              <button
                className="activity-send"
                type="button"
                disabled={!selection}
                onClick={() => quote(selection)}
              >
                {t('引用选段', 'Quote selection')}
              </button>
            </div>
            <details>
              <summary>{t('用键盘输入选段', 'Type or paste an excerpt')}</summary>
              <label>
                {t('输入和原文完全相同的文字', 'Enter an exact passage from the activity')}
                <textarea
                  rows={2}
                  value={phrase}
                  onChange={(event) => setPhrase(event.target.value)}
                />
              </label>
              {phrase && !exact && (
                <small role="status">
                  {phrase.length > excerptLimit
                    ? t('选段过长，请缩短。', 'Choose a shorter passage.')
                    : t('原文中没有匹配的选段。', 'No exact match in this activity.')}
                </small>
              )}
              <button type="button" disabled={!exact} onClick={() => quote(phrase)}>
                {t('引用匹配文字', 'Quote exact match')}
              </button>
            </details>
          </>
        ) : (
          <>
            <label>
              {t('你的问题', 'Your question')}
              <textarea
                rows={3}
                value={text}
                readOnly={locked}
                onChange={(e) => edit(e.target.value)}
                placeholder={t('这条动态对我的计划有什么影响？', 'How does this affect my plans?')}
              />
            </label>
            <strong>{t('发送预览', 'Message preview')}</strong>
            <pre tabIndex={0}>{message || excerpt}</pre>
            <p>
              {t(
                '仅发送预览中的文字并附上事件编号。不会附带整批决策请求。',
                'Main chat receives the preview and an event citation. The rest of the decision request stays on the host.',
              )}
            </p>
            {status === 'unavailable' && (
              <p role="alert">
                {t(
                  '主聊正忙或不可用，尚未发送。请稍后重试。',
                  'Main chat is busy or unavailable. Nothing sent. Try again later.',
                )}
              </p>
            )}
            {status === 'unconfirmed' && (
              <p role="alert">
                {t(
                  '发送结果未知。请先核对主聊，或用同一条消息重试。',
                  'Delivery unconfirmed. Check Main chat or retry the same message.',
                )}
              </p>
            )}
            <div className="activity-actions">
              {attempt.current ? (
                <button type="button" onClick={() => open(mainId)}>
                  {t('查看主聊', 'Check Main chat')}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    quote('');
                    setRange([0, 0]);
                    setStatus('ready');
                  }}
                >
                  {t('重新选择', 'Change excerpt')}
                </button>
              )}
              <button
                className="activity-send"
                type="button"
                disabled={!message || status === 'busy'}
                onClick={() => void submit()}
              >
                {status === 'busy'
                  ? t('发送中…', 'Sending…')
                  : attempt.current
                    ? t('重试原消息', 'Retry message')
                    : t('发送至主聊', 'Send to Main chat')}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
