import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@heroui/react/button';
import { Checkbox } from '@heroui/react/checkbox';
import { TextArea } from '@heroui/react/textarea';
import { client } from '../../host/chat-client.js';
import { desktopIdentity } from '../../host/account-client.js';
import { t, useDesktopLanguage } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import { LoadingLabel } from '../../ui/loading.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { copyRequest } from '../chat/event-reference.js';
import {
  briefRows,
  prepareBrief,
  readBrief,
  type BriefData,
  type BriefRow,
  type Days,
} from './brief-text.js';
import './goal-brief.css';

type BriefProps = { goalId: string; onClose(): void };
export function GoalBrief({ goalId, onClose }: BriefProps) {
  const [identity] = useState(desktopIdentity);
  const [source, setSource] = useState<BriefData>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    window.addEventListener('hh-identity-changed', onClose);
    return () => window.removeEventListener('hh-identity-changed', onClose);
  }, [onClose]);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void readBrief(client, goalId).then(
      (data) => {
        if (active && desktopIdentity() === identity) setSource(data);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [goalId, attempt, identity]);
  if (!source)
    return (
      <Drawer
        title={t('desktop.brief.heading')}
        className="prd-dialog goal-report"
        focusTitleOnOpen
        onClose={onClose}
      >
        {failed ? (
          <>
            <p role="alert">{t('desktop.brief.loadFailed')}</p>
            <Button variant="secondary" onPress={() => setAttempt(attempt + 1)}>
              {t('settings.connections.retry')}
            </Button>
          </>
        ) : (
          <LoadingLabel>{t('settings.memory.loading')}</LoadingLabel>
        )}
      </Drawer>
    );
  return <BriefEditor data={source} onClose={onClose} identity={identity} />;
}

function BriefEditor({
  data,
  onClose,
  identity,
}: {
  data: BriefData;
  onClose(): void;
  identity: ReturnType<typeof desktopIdentity>;
}) {
  const language = useDesktopLanguage();
  const [days, setDays] = useState<Days>(7);
  const [selected, setSelected] = useState(new Set<string>());
  const [excerpt, setExcerpt] = useState(false);
  const rows = useMemo(() => briefRows(data, days), [data, days, language]);
  const [draft, setDraft] = useState<{ initial: string; text: string }>();
  const [confirm, setConfirm] = useState<'close' | 'back'>();
  const [copy, setCopy] = useState<'busy' | 'failed' | 'copied'>();
  const editor = useRef<HTMLTextAreaElement>(null);
  const reviewing = !!draft;
  useEffect(() => {
    if (reviewing) editor.current?.focus();
  }, [reviewing]);
  function leave(action: 'close' | 'back', discard = false) {
    if (copy === 'busy') return;
    if (!discard && draft && draft.text !== draft.initial && copy !== 'copied') {
      setConfirm(action);
      return;
    }
    setConfirm(undefined);
    setDraft(undefined);
    setCopy(undefined);
    if (action === 'close') onClose();
  }
  async function sendToClipboard() {
    if (!draft?.text.trim() || copy === 'busy' || identity !== desktopIdentity()) return;
    setCopy('busy');
    try {
      await copyRequest(draft.text);
      setCopy('copied');
    } catch {
      setCopy('failed');
      editor.current?.select();
    }
  }
  function choose(items: BriefRow[], include: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const row of items)
        if (include) next.add(row.key);
        else next.delete(row.key);
      return next;
    });
  }
  function choices(title: string, items: BriefRow[], empty: string) {
    const all = items.every((row) => selected.has(row.key));
    return (
      <section aria-label={title}>
        <div className="goal-report-bar">
          <h3>{title}</h3>
          {!!items.length && (
            <Button size="sm" variant="ghost" onPress={() => choose(items, !all)}>
              {all ? t('desktop.brief.clear') : t('desktop.brief.selectAll')}
            </Button>
          )}
        </div>
        {!items.length && <p>{empty}</p>}
        {items.map((row) => (
          <Checkbox
            key={row.key}
            isSelected={selected.has(row.key)}
            onChange={(value) => choose([row], value)}
          >
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <span className="goal-report-row">
                {row.title}
                <small>{row.detail}</small>
                {excerpt && row.excerpt && row.excerpt !== row.title && (
                  <small>{row.excerpt}</small>
                )}
              </span>
            </Checkbox.Content>
          </Checkbox>
        ))}
      </section>
    );
  }
  return (
    <Drawer
      title={draft ? t('desktop.brief.preview') : t('desktop.brief.heading')}
      className="prd-dialog goal-report"
      focusTitleOnOpen
      onClose={() => {
        if (confirm) setConfirm(undefined);
        else leave('close');
      }}
    >
      <div className="goal-report-content">
        {draft ? (
          <>
            <p>{t('desktop.brief.privacy')}</p>
            <TextArea
              aria-label={t('desktop.brief.preview')}
              ref={editor}
              value={draft.text}
              rows={12}
              readOnly={copy === 'busy' || !!confirm}
              onChange={(event) => {
                setDraft({ ...draft, text: event.target.value });
                setCopy(undefined);
              }}
            />
            {copy === 'failed' && (
              <FeedbackToast tone="danger">{t('desktop.brief.copyFailed')}</FeedbackToast>
            )}
            {copy === 'copied' && <FeedbackToast>{t('desktop.brief.copied')}</FeedbackToast>}
            {confirm ? (
              <div className="goal-report-bar">
                <strong role="alert">{t('desktop.brief.discard')}</strong>
                <Button
                  variant="secondary"
                  onPress={() => {
                    setConfirm(undefined);
                    editor.current?.focus();
                  }}
                >
                  {t('desktop.brief.keep')}
                </Button>
                <Button variant="danger" onPress={() => leave(confirm, true)}>
                  {t('desktop.brief.yes')}
                </Button>
              </div>
            ) : (
              <div className="goal-report-bar">
                <Button
                  variant="secondary"
                  isDisabled={copy === 'busy'}
                  onPress={() => leave('back')}
                >
                  {t('desktop.brief.back')}
                </Button>
                <Button
                  isDisabled={!draft.text.trim() || copy === 'busy'}
                  onPress={() => void sendToClipboard()}
                >
                  {t('desktop.brief.copy')}
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <h3>{rows.header}</h3>
            <p>{t('desktop.brief.intro')}</p>
            <div role="group" aria-label={t('desktop.brief.days')} className="goal-report-dates">
              {([1, 7, 14] as const).map((value) => (
                <Button
                  key={value}
                  size="sm"
                  variant={days === value ? 'primary' : 'ghost'}
                  aria-pressed={days === value}
                  onPress={() => {
                    const next = briefRows(data, value);
                    const visible = new Set([...next.updates, ...next.tasks].map((row) => row.key));
                    setSelected(
                      (current) => new Set([...current].filter((key) => visible.has(key))),
                    );
                    setDays(value);
                  }}
                >
                  {t(`desktop.brief.day${value}`)}
                </Button>
              ))}
            </div>
            <Checkbox isSelected={excerpt} onChange={setExcerpt}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                {t('desktop.brief.snippets')}
              </Checkbox.Content>
            </Checkbox>
            {data.clipped && <p>{t('desktop.brief.partial')}</p>}
            <div className="goal-report-items">
              {choices(t('desktop.goal.progress'), rows.updates, t('desktop.brief.noUpdates'))}
              {choices(t('desktop.brief.tasks'), rows.tasks, t('desktop.brief.noTasks'))}
            </div>
            <div className="goal-report-bar">
              <p role="status">{t('desktop.brief.count', { count: selected.size })}</p>
              <Button
                isDisabled={!selected.size}
                onPress={() => {
                  const text = prepareBrief(rows, selected, excerpt);
                  setDraft({ text, initial: text });
                }}
              >
                {t('desktop.brief.review', { count: selected.size })}
              </Button>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}
