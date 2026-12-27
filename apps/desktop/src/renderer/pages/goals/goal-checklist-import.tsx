import { Button } from '@heroui/react/button';
import { Input } from '@heroui/react/input';
import { TextArea } from '@heroui/react/textarea';
import type { createChatClient } from '@hi-harness/client-sdk';
import type { Goal } from '@hi-harness/contracts';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { desktopIdentity } from '../../host/account-client.js';
import { t } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import {
  createChecklist,
  issues,
  maxChecklistItems,
  maxSourceSize,
  parseChecklist,
  taskTitles,
  type Entry,
  type Outcome,
} from './checklist.js';
import './goal-checklist.css';

interface Props {
  goal: Goal;
  agentName: string;
  client: ReturnType<typeof createChatClient>;
  changed(): void;
}

export function GoalChecklistImport(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="goal-add-task"
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {t('desktop.checklist.launch')}
      </button>
      {open && createPortal(<Checklist {...props} close={() => setOpen(false)} />, document.body)}
    </>
  );
}

interface Review {
  entries: Entry[];
  completed: number;
  titles: Set<string>;
  revision: number;
}

function Checklist({ client, goal, agentName, changed, close }: Props & { close(): void }) {
  const [source, setSource] = useState('');
  const [error, setError] = useState<'long' | 'many' | 'empty' | 'load' | 'conflict' | 'stale'>();
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'sending' | 'paused' | 'complete'>();
  const [receipts, setReceipts] = useState(new Map<number, Outcome>());
  const [identity] = useState(desktopIdentity);
  const mounted = useRef(true);
  const locked = useRef(false);
  const status = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    status.current?.focus();
  }, [!!review, result]);
  const current = () => mounted.current && desktopIdentity() === identity;
  const dismiss = () => {
    mounted.current = false;
    close();
  };
  const rows = review?.entries ?? [];
  const count = rows.filter((row) => row.include).length;
  const errors = review ? issues(rows, review.titles) : [];
  const invalid = errors.some((issue, i) => issue && rows[i]!.include);
  const limits = { max: maxChecklistItems, size: maxSourceSize };
  async function preview() {
    if (locked.current || !current()) return;
    const parsed = parseChecklist(source);
    if ('error' in parsed) return setError(parsed.error);
    locked.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const titles = await taskTitles(client, goal.goalId, current);
      if (!current()) return;
      const warnings = issues(parsed.entries, titles);
      const entries = parsed.entries.map((row, i) => ({ ...row, include: !warnings[i] }));
      setReview({ entries, completed: parsed.completed, titles, revision: goal.revision });
    } catch {
      if (current()) setError('load');
    } finally {
      locked.current = false;
      if (current()) setBusy(false);
    }
  }
  async function submit() {
    if (!review || !count || invalid || locked.current || !current() || result) return;
    locked.current = true;
    setBusy(true);
    setResult('sending');
    setError(undefined);
    try {
      const state = await createChecklist(
        client,
        { goalId: goal.goalId, revision: review.revision },
        rows,
        current,
        (i, outcome) => setReceipts((prev) => new Map(prev).set(i, outcome)),
      );
      if (!current()) return;
      if (state === 'conflict' || state === 'stale') {
        setResult(undefined);
        setError(state);
      } else {
        setResult(state);
        changed();
      }
    } catch {
      if (current()) {
        setResult(undefined);
        setError('load');
      }
    } finally {
      locked.current = false;
      if (current()) setBusy(false);
    }
  }
  function update(index: number, changes: Partial<Entry>) {
    if (!review || locked.current) return;
    setReview({
      ...review,
      entries: rows.map((row, i) => (index === i ? { ...row, ...changes } : row)),
    });
  }
  return (
    <Drawer
      title={t('desktop.checklist.launch')}
      placement="center"
      className="goal-checklist"
      onClose={dismiss}
    >
      <div className="goal-checklist-body">
        <strong>{goal.title}</strong>
        {review ? (
          <>
            <p role="status" ref={status} tabIndex={-1}>
              {result
                ? t(`desktop.checklist.${result}`)
                : t('desktop.checklist.review', { count, completed: review.completed })}
            </p>
            {!result && <p>{t('desktop.checklist.notice')}</p>}
            <ol>
              {rows.map((row, i) => {
                const problem = errors[i];
                if (result)
                  return row.include ? (
                    <li key={i}>
                      <strong>
                        {i + 1}. {row.title}
                      </strong>
                      <span>{t(`desktop.checklist.${receipts.get(i) ?? 'unsent'}`)}</span>
                    </li>
                  ) : null;
                return (
                  <li key={i}>
                    <div className="goal-checklist-title">
                      <label>
                        <input
                          type="checkbox"
                          aria-label={t('desktop.checklist.include', { num: i + 1 })}
                          checked={row.include}
                          onChange={(e) => update(i, { include: e.target.checked })}
                        />
                        {i + 1}.
                      </label>
                      <Input
                        fullWidth
                        variant="secondary"
                        aria-label={t('desktop.task.name')}
                        value={row.title}
                        maxLength={maxSourceSize}
                        onChange={(e) => update(i, { title: e.target.value })}
                      />
                    </div>
                    {problem && (
                      <span role={row.include ? 'alert' : undefined}>
                        {t(`desktop.checklist.${problem}`)}
                      </span>
                    )}
                    {row.include && (
                      <>
                        <TextArea
                          fullWidth
                          variant="secondary"
                          rows={2}
                          maxLength={maxSourceSize}
                          value={row.note}
                          aria-label={t('desktop.task.description')}
                          placeholder={t('desktop.checklist.description')}
                          onChange={(e) => update(i, { note: e.target.value })}
                        />
                        <div className="goal-checklist-fields">
                          <label>
                            {t('desktop.checklist.assignee')}
                            <select
                              value={row.worker}
                              onChange={(e) =>
                                update(i, {
                                  worker: e.target.value === 'agent' ? 'agent' : 'human',
                                })
                              }
                            >
                              <option value="human">{t('settings.activity.me')}</option>
                              <option value="agent">{agentName}</option>
                            </select>
                          </label>
                          {i > 0 && (
                            <label>
                              {t('desktop.checklist.after')}
                              <select
                                value={row.prerequisite ?? ''}
                                onChange={(e) =>
                                  update(i, {
                                    prerequisite:
                                      e.target.value === '' ? null : Number(e.target.value),
                                  })
                                }
                              >
                                <option value="">{t('desktop.checklist.none')}</option>
                                {rows.slice(0, i).map((prior, n) => (
                                  <option key={n} value={n} disabled={!prior.include}>
                                    {n + 1}. {prior.title.slice(0, 72)}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        ) : (
          <>
            <p>{t('desktop.checklist.help', limits)}</p>
            <TextArea
              fullWidth
              variant="secondary"
              rows={10}
              autoFocus
              value={source}
              disabled={busy}
              aria-label={t('desktop.checklist.source')}
              placeholder={t('desktop.checklist.sample')}
              onChange={(e) => {
                setSource(e.target.value);
                setError(undefined);
              }}
            />
          </>
        )}
        {error && (
          <FeedbackToast tone="danger">{t(`desktop.checklist.${error}`, limits)}</FeedbackToast>
        )}
      </div>
      <div className="goal-checklist-actions">
        {review && !result && (
          <Button
            size="sm"
            variant="secondary"
            isDisabled={busy}
            onPress={() => {
              setReview(undefined);
              setError(undefined);
            }}
          >
            {t('desktop.checklist.back')}
          </Button>
        )}
        {!result && (
          <Button
            size="sm"
            isDisabled={
              busy ||
              (review
                ? !count || invalid || error === 'conflict' || error === 'stale'
                : !source.trim())
            }
            onPress={() => void (review ? submit() : preview())}
          >
            {busy
              ? t('desktop.checklist.checking')
              : review
                ? t('desktop.checklist.create', { count })
                : t('desktop.checklist.preview')}
          </Button>
        )}
        <Button size="sm" variant="secondary" onPress={dismiss}>
          {result === 'sending' ? t('desktop.checklist.stop') : t('desktop.chat.close')}
        </Button>
      </div>
    </Drawer>
  );
}
