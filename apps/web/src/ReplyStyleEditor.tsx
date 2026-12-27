import { useEffect, useRef, useState } from 'react';
import {
  ReplyStyleSchema,
  replyPresetTraits,
  type ReplyStyle,
} from '@hi-harness/contracts/reply-style';
import { useCopy } from './ui/index';
import {
  fields,
  options,
  editStyle,
  valueOf,
  changes,
  reconcile,
  type Field,
  type Value,
  type Preview,
} from './reply-style';
import type { Runtime } from './runtime';
import './reply-style.css';

type Status =
  | 'ready'
  | 'reading'
  | 'loadFailed'
  | 'saving'
  | 'uncertain'
  | 'stale'
  | 'unsupported'
  | 'conflict'
  | 'saved'
  | 'pending';
type Props = {
  api: Pick<Runtime, 'replyStyle' | 'changeReplyStyle'>;
  agent: string;
  demo: boolean;
  online: boolean;
};

export default function ReplyStyleEditor({ api, agent, demo, online }: Props) {
  const t = useCopy();
  const [preview, setPreview] = useState<Preview>();
  const [status, setStatus] = useState<Status>('reading');
  const [start, reload] = useState(0);
  const request = useRef<symbol | undefined>(undefined);
  useEffect(() => {
    const id = Symbol();
    request.current = id;
    setPreview(undefined);
    setStatus('reading');
    void api
      .replyStyle()
      .then((raw) => ReplyStyleSchema.parse(raw))
      .then(
        (saved) => {
          if (request.current !== id) return;
          setPreview({ saved, draft: saved });
          setStatus('ready');
        },
        () => {
          if (request.current === id) setStatus('loadFailed');
        },
      )
      .finally(() => {
        if (request.current === id) request.current = undefined;
      });
    return () => {
      request.current = undefined;
    };
  }, [api, start]);
  const pending = preview ? changes(preview) : [];
  async function sync(write: boolean) {
    if (
      !online ||
      request.current ||
      !preview ||
      (write && (!pending.length || status === 'uncertain'))
    )
      return;
    const id = Symbol();
    request.current = id;
    setStatus(write ? 'saving' : 'reading');
    try {
      const result = write
        ? await api.changeReplyStyle({ expected: preview.saved, changes: pending })
        : await api.replyStyle();
      if (request.current !== id) return;
      const { saved, draft, status: outcome } = reconcile(preview, result);
      setPreview({ saved, draft });
      setStatus(outcome);
    } catch (error) {
      if (request.current !== id) return;
      const code = (error as { code?: string } | null)?.code;
      setStatus(
        write && code === 'invalid_request'
          ? 'unsupported'
          : code === 'conflict'
            ? 'stale'
            : 'uncertain',
      );
    } finally {
      if (request.current === id) request.current = undefined;
    }
  }
  const busy = status === 'reading' || status === 'saving';
  if (!preview)
    return status === 'loadFailed' ? (
      <div role="alert">
        {t('无法读取风格设置。', 'Could not load the reply style.')}
        <button disabled={!online} onClick={() => reload((n) => n + 1)}>
          {t('重试', 'Retry')}
        </button>
      </div>
    ) : (
      <p role="status">{t('正在读取风格…', 'Reading style…')}</p>
    );
  const { saved, draft } = preview;
  const labels: Record<Field, string> = {
    voice: t('基础语气', 'Voice'),
    warmth: t('亲切感', 'Warmth'),
    enthusiasm: t('热情度', 'Enthusiasm'),
    emoji: t('表情符号', 'Emoji'),
    visual: t('图示', 'Visuals'),
    headings: t('标题与列表', 'Headings and lists'),
  };
  function label(field: Field, value: Value) {
    return {
      default: field === 'voice' ? t('默认', 'Default') : t('跟随语气', 'Use voice preset'),
      professional: t('专业', 'Professional'),
      friendly: t('友好', 'Friendly'),
      candid: t('坦率', 'Candid'),
      quirky: t('俏皮', 'Quirky'),
      efficient: t('高效', 'Efficient'),
      cynical: t('犀利', 'Cynical'),
      less: t('少一些', 'Less'),
      more: t('多一些', 'More'),
      minimal: t('优先文字', 'Prefer text'),
      every_sentence: t('尽量每句都用', 'In each sentence'),
    }[value];
  }
  function revise(style: ReplyStyle) {
    setPreview({ saved, draft: style });
    setStatus('ready');
  }
  const feedback = {
    ready: '',
    loadFailed: '',
    reading: t('正在核对主机设置…', 'Checking saved settings…'),
    saving: t('正在保存…', 'Saving…'),
    stale: t(
      '保存前设置已变化。请先核对主机上的最新值。',
      'Settings changed before saving. Check the saved style to review the latest values.',
    ),
    uncertain: t(
      '无法确认保存结果。请先核对主机设置。',
      'Could not confirm the saved style. Check the host before saving again.',
    ),
    unsupported: t(
      '主机拒绝了这组设置。请更新主机后再试。',
      'The host rejected these settings. Update the host and try again.',
    ),
    conflict: t(
      '其他设备已更改同一选项。请对照最新值，再决定保留哪一项。',
      'Another device changed the same setting. Review the latest values before saving.',
    ),
    saved: demo
      ? t('已应用到本次演示。', 'Applied to this demo.')
      : t('与主机设置一致。', 'Up to date on the host.'),
    pending: t('已核对主机，仍有更改尚未保存。', 'Checked the host. Some edits remain unsaved.'),
  }[status];
  const locked = busy || status === 'uncertain' || status === 'unsupported' || status === 'stale';
  return (
    <section className="reply-style">
      <p>
        {demo
          ? t('仅在本次演示中生效。', 'Changes apply only in this demo.')
          : t(
              '用于「' + agent + '」后续的主聊回复。配对设备共享此设置。',
              'Applies to future Main chat replies from ' + agent + ' across paired devices.',
            )}
      </p>
      <fieldset disabled={locked}>
        {fields.map((key) => {
          const before = valueOf(saved, key),
            after = valueOf(draft, key);
          return (
            <label key={key}>
              <span>
                {labels[key]}
                {before !== after && (
                  <small>{t('当前为', 'Saved as') + ' ' + label(key, before)}</small>
                )}
              </span>
              <select
                aria-label={labels[key]}
                value={after}
                onChange={(e) => revise(editStyle(draft, key, e.target.value))}
              >
                {options(key).map((option) => (
                  <option key={option} value={option}>
                    {label(key, option)}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </fieldset>
      <div className="style-comparison">
        <Sample title={t('已保存', 'Saved')} style={saved} />
        <Sample title={t('预览', 'Preview')} style={draft} />
      </div>
      <small>
        {t('本地示例，实际措辞由助手决定。', 'Local examples. Actual replies will vary.')}
      </small>
      <div className="style-actions">
        <button
          className="primary"
          disabled={!online || locked || !pending.length}
          onClick={() => void sync(true)}
        >
          {t('保存更改', 'Save edits')}
          {pending.length > 0 && ' · ' + pending.length}
        </button>
        <button disabled={busy || !online} onClick={() => void sync(false)}>
          {t('核对主机设置', 'Check saved style')}
        </button>
        <button disabled={locked || !pending.length} onClick={() => revise(saved)}>
          {t('放弃更改', 'Discard edits')}
        </button>
        <button disabled={locked || !Object.keys(draft).length} onClick={() => revise({})}>
          {t('预览默认设置', 'Preview defaults')}
        </button>
      </div>
      {!online ? (
        <p role="status">{t('离线，重新连接后可保存。', 'Offline. Reconnect to save.')}</p>
      ) : (
        feedback && <p role="status">{feedback}</p>
      )}
    </section>
  );
}

function Sample({ style: selection, title }: { style: ReplyStyle; title: string }) {
  const t = useCopy();
  const style = { ...replyPresetTraits[selection.voice ?? 'default'], ...selection };
  const report = {
    default: t('报告已整理好', 'The report is ready'),
    professional: t('报告初稿已完成，待复核', 'The draft report is ready for review'),
    friendly: t('报告整理好啦', 'I’ve got the report ready for you'),
    candid: t('报告写完了，还不能发', 'The report is written but not ready to send'),
    quirky: t('报告已出炉', 'The report is fresh out of the oven'),
    efficient: t('初稿完成', 'Draft complete'),
    cynical: t('报告总算写完了', 'The report is finally done'),
  }[style.voice ?? 'default'];
  const action =
    style.warmth === 'more'
      ? t('我们一起核对最后两个数字吧。', 'Let’s check the last two figures together.')
      : style.warmth === 'less'
        ? t('需核实两处数据。', 'Two figures require verification.')
        : t('请核对最后两个数字。', 'Please check the last two figures.');
  const marker = style.emoji === 'every_sentence' ? ' 📄' : style.emoji === 'more' ? ' ✨' : '';
  const first = report + (style.enthusiasm === 'more' ? t('！', '!') : t('。', '.')) + marker;
  return (
    <div>
      <small>{title}</small>
      {style.headings === 'more' && <strong>{t('周报', 'Weekly report')}</strong>}
      <p>
        {first} {action}
        {style.emoji === 'every_sentence' ? ' 🔍' : ''}
      </p>
      <span>
        {style.visual === 'minimal' ? (
          t('已核对 8 项，共 10 项。', '8 of 10 items checked.')
        ) : (
          <>
            <meter min="0" max="10" value="8" aria-label={t('已核对', 'Checked')} /> 8 / 10
          </>
        )}
      </span>
    </div>
  );
}
