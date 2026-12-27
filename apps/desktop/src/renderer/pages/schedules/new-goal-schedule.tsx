import { Button } from '@heroui/react/button';
import { TextArea } from '@heroui/react/textarea';
import type { Schedule } from '@hi-harness/contracts';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { desktopIdentity } from '../../host/account-client.js';
import { client } from '../../host/chat-client.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import { CalendarEditor, timing } from './schedule-calendar.js';
import { scheduleForm, scheduleRule, type ScheduleForm } from './schedule-form.js';
import './new-goal-schedule.css';

interface Props {
  goalId: string;
  refresh(): void;
}
interface Review {
  requestId: string;
  goalTitle: string;
  goalRevision: number;
  upcoming: string[];
  create: Pick<Schedule, 'rule' | 'timezone' | 'instruction'>;
}

function initialPlan() {
  const tomorrow = new Date(Date.now() + 86400000);
  tomorrow.setSeconds(0, 0);
  return {
    rule: { kind: 'once' as const, at: tomorrow.toISOString() },
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    nextFireAt: null,
  };
}

function date(value: string, timeZone: string) {
  return new Intl.DateTimeFormat(desktopLanguage(), {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(new Date(value));
}

export function NewGoalSchedule(props: Props) {
  const [show, setShow] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" aria-haspopup="dialog" onPress={() => setShow(true)}>
        {t('desktop.newSchedule.title')}
      </Button>
      {show && createPortal(<Editor {...props} close={() => setShow(false)} />, document.body)}
    </>
  );
}

function Editor({ goalId, refresh, close }: Props & { close(): void }) {
  const [plan] = useState(initialPlan);
  const [form, setForm] = useState(() => scheduleForm(plan));
  const [instruction, setInstruction] = useState('');
  const [review, setReview] = useState<Review>();
  const [saved, setSaved] = useState<Schedule>();
  const [error, setError] = useState<'invalid' | 'stale' | 'failed' | 'uncertain'>();
  const [busy, setBusy] = useState(false);
  const [identity] = useState(desktopIdentity);
  const active = useRef(true);
  const locked = useRef(false);
  const heading = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [review, saved, error]);
  const current = () => active.current && identity === desktopIdentity();
  function dismiss() {
    active.current = false;
    if (!saved && review && (busy || error === 'uncertain')) refresh();
    close();
  }
  function change(patch: Partial<ScheduleForm>) {
    setForm((value) => ({ ...value, ...patch }));
    setError(undefined);
  }
  async function submit() {
    if (locked.current || !current() || saved || !instruction.trim()) return;
    locked.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (!review) {
        let rule: Schedule['rule'] | undefined;
        try {
          rule = scheduleRule(plan, form);
        } catch {
          setError('invalid');
          return;
        }
        if (!rule) {
          setError('invalid');
          return;
        }
        const requestId = crypto.randomUUID();
        const timezone = form.timezone.trim();
        const result = await client.previewNewGoalSchedule(goalId, requestId, { timezone, rule });
        if (current())
          setReview({
            ...result,
            requestId,
            create: { rule, timezone, instruction: instruction.trim() },
          });
        return;
      }
      const result = await client.createGoalSchedule(
        goalId,
        review.requestId,
        review.goalRevision,
        review.create,
      );
      if (!current()) return;
      if (result.source.goalId !== goalId || !result.scheduleId) throw Error('unconfirmed');
      setSaved(result);
      refresh();
    } catch (e) {
      if (!current()) return;
      const code = e instanceof Error ? e.message : '';
      setError(
        code === 'invalid_request'
          ? 'invalid'
          : code === 'conflict' || code === 'not_found'
            ? 'stale'
            : review
              ? 'uncertain'
              : 'failed',
      );
    } finally {
      locked.current = false;
      if (current()) setBusy(false);
    }
  }

  return (
    <Drawer
      placement="center"
      className="new-goal-schedule"
      title={t('desktop.newSchedule.title')}
      onClose={dismiss}
    >
      <div className="calendar-form">
        {saved ? (
          <div className="calendar-body">
            <p role="status" tabIndex={-1} ref={heading}>
              {t('desktop.newSchedule.saved')}
            </p>
            <p>{saved.instruction}</p>
            {saved.state === 'active' && saved.nextFireAt ? (
              <strong>
                {t('desktop.newSchedule.next', {
                  time: date(saved.nextFireAt, saved.timezone),
                  zone: saved.timezone,
                })}
              </strong>
            ) : (
              <p>{t('desktop.newSchedule.checkStatus')}</p>
            )}
          </div>
        ) : review ? (
          <div className="calendar-body">
            <p tabIndex={-1} ref={heading}>
              {t('desktop.newSchedule.destination', { title: review.goalTitle })}
            </p>
            <div className="schedule-content-review">{review.create.instruction}</div>
            <strong>
              {timing(form)} · {review.create.timezone}
            </strong>
            <p>{t('settings.scheduleEdit.next')}</p>
            <ol>
              {review.upcoming.map((when) => (
                <li key={when}>{date(when, review.create.timezone)}</li>
              ))}
            </ol>
            {review.create.rule.kind === 'interval' && <p>{t('desktop.newSchedule.interval')}</p>}
            <p>{t('desktop.newSchedule.notice')}</p>
          </div>
        ) : (
          <fieldset className="calendar-body" disabled={busy}>
            <label className="calendar-instruction">
              <span>{t('settings.scheduleEdit.content')}</span>
              <TextArea
                rows={4}
                fullWidth
                autoFocus
                maxLength={32000}
                value={instruction}
                onChange={(e) => {
                  setInstruction(e.target.value);
                  setError(undefined);
                }}
              />
            </label>
            <CalendarEditor data={form} change={change} />
          </fieldset>
        )}
        {error && <p role="alert">{t(`desktop.newSchedule.${error}`)}</p>}
        <div className="schedule-create-actions">
          {review && !saved && error !== 'uncertain' && (
            <Button
              size="sm"
              variant="secondary"
              isDisabled={busy}
              onPress={() => {
                setReview(undefined);
                setError(undefined);
              }}
            >
              {t('desktop.newSchedule.back')}
            </Button>
          )}
          {!saved && (
            <Button
              size="sm"
              isDisabled={
                busy ||
                !instruction.trim() ||
                (!!review && (error === 'invalid' || error === 'stale'))
              }
              onPress={() => void submit()}
            >
              {t(
                busy
                  ? 'desktop.newSchedule.wait'
                  : error === 'uncertain'
                    ? 'desktop.newSchedule.retry'
                    : review
                      ? 'desktop.newSchedule.create'
                      : 'desktop.newSchedule.preview',
              )}
            </Button>
          )}
          <Button size="sm" variant="secondary" onPress={dismiss}>
            {t('desktop.chat.close')}
          </Button>
        </div>
      </div>
    </Drawer>
  );
}
