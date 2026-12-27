import { useEffect, useId, useRef, useState } from 'react';
import {
  maxMutedOutputItems,
  TaskMuteIdSchema,
  type OutputSettings,
  type Task,
} from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { desktopIdentity } from '../../host/account-client.js';
import { t } from '../../i18n/locale.js';
import { UiSwitch } from '../../ui/ui-switch.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { publishTaskMutes, watchTaskMutes } from '../settings/task-mute-updates.js';
import './task-reminder.css';

export function TaskReminder({ task }: { task: Task }) {
  if (
    !TaskMuteIdSchema.safeParse(task.taskId).success ||
    task.state === 'closed' ||
    task.state === 'done'
  )
    return null;
  return <ReminderSwitch key={task.taskId} taskId={task.taskId} />;
}

function ReminderSwitch({ taskId }: { taskId: string }) {
  const [settings, setSettings] = useState<OutputSettings>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const pending = useRef(false);
  const version = useRef(0);
  const description = useId();
  const muted = !!settings?.mutedItems.includes('task:' + taskId);
  const full = !!settings && !muted && settings.mutedItems.length >= maxMutedOutputItems;
  useEffect(() => {
    function load() {
      if (pending.current) return;
      const current = ++version.current;
      const identity = desktopIdentity();
      setFailed(false);
      client.outputSettings().then(
        (value) => {
          if (current === version.current && identity === desktopIdentity()) setSettings(value);
        },
        () => {
          if (current === version.current && identity === desktopIdentity()) setFailed(true);
        },
      );
    }
    load();
    const stop = watchTaskMutes((confirmed) => {
      if (pending.current) return;
      version.current++;
      setFailed(false);
      setSettings(confirmed);
    });
    window.addEventListener('focus', load);
    return () => {
      version.current++;
      stop();
      window.removeEventListener('focus', load);
    };
  }, [attempt]);

  async function toggle() {
    if (!settings || pending.current || failed || full) return;
    pending.current = true;
    version.current++;
    const identity = desktopIdentity();
    setSaving(true);
    setUnconfirmed(false);
    try {
      const confirmed = await client.saveOutputSettings({
        taskReminder: { taskId, muted: !muted },
      });
      if (identity === desktopIdentity()) {
        setSettings(confirmed);
        publishTaskMutes(confirmed);
      }
    } catch {
      if (identity === desktopIdentity()) {
        setSettings(undefined);
        setAttempt((value) => value + 1);
        setUnconfirmed(true);
      }
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  return (
    <section className="task-reminder">
      <div>
        <strong>{t('desktop.task.muteTitle')}</strong>
        <small id={description}>
          {t(full ? 'desktop.task.muteFull' : 'desktop.task.muteHint')}
        </small>
      </div>
      {failed ? (
        <button type="button" className="pill" onClick={() => setAttempt((value) => value + 1)}>
          {t('settings.connections.retry')}
        </button>
      ) : (
        <UiSwitch
          aria-label={t('desktop.task.muteTitle')}
          aria-describedby={description}
          aria-busy={saving || !settings}
          checked={muted}
          disabled={full || saving || !settings}
          onClick={() => void toggle()}
        />
      )}
      {failed && <FeedbackToast tone="danger">{t('desktop.task.muteLoadFailed')}</FeedbackToast>}
      {unconfirmed && (
        <FeedbackToast tone="danger">{t('desktop.task.muteUnconfirmed')}</FeedbackToast>
      )}
    </section>
  );
}
