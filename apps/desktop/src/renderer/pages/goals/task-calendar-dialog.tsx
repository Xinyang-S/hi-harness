import { Button } from '@heroui/react/button';
import { Checkbox } from '@heroui/react/checkbox';
import { Label } from '@heroui/react/label';
import type { Task } from '@hi-harness/contracts';
import { useLayoutEffect, useRef, useState } from 'react';
import { desktopIdentity } from '../../host/account-client.js';
import { client } from '../../host/chat-client.js';
import { desktopBridge, installedWindows, windowsRequest } from '../../host/desktop-bridge.js';
import { t, useDesktopLanguage } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { UiSwitch } from '../../ui/ui-switch.js';
import { buildTaskCalendar, calendarEntries, currentCalendarSelection } from './task-calendar.js';

async function saveCalendar(calendar: string) {
  const bridge = desktopBridge();
  const input = { identity: desktopIdentity(), calendar };
  if (bridge || installedWindows()) {
    const reply = bridge
      ? await bridge.postMessage({ method: 'exportTaskCalendar', ...input })
      : JSON.parse((await windowsRequest('exportTaskCalendar', JSON.stringify(input))) ?? 'null');
    if (typeof reply?.cancelled !== 'boolean') throw new Error('Invalid save result');
    return !reply.cancelled;
  }
  const url = URL.createObjectURL(new Blob([calendar], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'hi-harness-tasks.ics';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export function TaskCalendarDialog({
  items,
  onClose,
}: {
  items: readonly Task[];
  onClose(): void;
}) {
  const language = useDesktopLanguage();
  const [starts, setStarts] = useState(false);
  const [excluded, setExcluded] = useState(new Set<string>());
  const [error, setError] = useState<'stale' | 'failed'>();
  const [busy, setBusy] = useState(false);
  const [identity] = useState(desktopIdentity);
  const mounted = useRef(false);
  const saving = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const entries = calendarEntries(items, {
    deadline: t('desktop.calendar.deadline'),
    start: t('desktop.calendar.start'),
  });
  const shown = entries.filter((entry) => starts || entry.kind === 'deadline');
  const key = (entry: (typeof entries)[number]) => entry.kind + ':' + entry.taskId;
  const selected = shown.filter((entry) => !excluded.has(key(entry)));
  const omitted = items.length - new Set(shown.map((entry) => entry.taskId)).size;
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'medium' });
  const current = () => mounted.current && desktopIdentity() === identity;

  async function save() {
    if (saving.current || !current() || !selected.length) return;
    saving.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const calendar = await buildTaskCalendar(selected);
      if (!current()) return;
      const valid = await currentCalendarSelection(selected, async (id) => {
        if (!current()) throw new Error('Selection expired');
        return client.task(id);
      });
      if (!current()) return;
      if (!valid) {
        setError('stale');
        return;
      }
      if ((await saveCalendar(calendar)) && current()) onClose();
    } catch {
      if (current()) setError('failed');
    } finally {
      saving.current = false;
      if (current()) setBusy(false);
    }
  }

  return (
    <Drawer
      title={t('desktop.calendar.export')}
      placement="center"
      className="prd-dialog completion-check"
      onClose={() => {
        if (!saving.current) onClose();
      }}
    >
      <div className="completion-content task-calendar">
        <p>{t('desktop.calendar.hint', { zone: date.resolvedOptions().timeZone })}</p>
        {entries.some((entry) => entry.kind === 'start') && (
          <UiSwitch size="sm" checked={starts} disabled={busy} onClick={() => setStarts(!starts)}>
            {t('desktop.calendar.includeStarts')}
          </UiSwitch>
        )}
        {omitted > 0 && <p role="status">{t('desktop.calendar.skipped', { count: omitted })}</p>}
        {shown.length > 0 && (
          <ul>
            {shown.map((entry) => (
              <li key={key(entry)}>
                <Checkbox
                  isSelected={!excluded.has(key(entry))}
                  isDisabled={busy}
                  onChange={(checked) => {
                    const next = new Set(excluded);
                    if (checked) next.delete(key(entry));
                    else next.add(key(entry));
                    setExcluded(next);
                  }}
                >
                  <Checkbox.Content className="task-calendar-entry">
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <Label>
                      {entry.summary}
                      <time dateTime={new Date(entry.time).toISOString()}>
                        {date.format(entry.time)}
                      </time>
                    </Label>
                  </Checkbox.Content>
                </Checkbox>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && (
        <FeedbackToast tone="danger">
          {t(error === 'stale' ? 'desktop.calendar.changed' : 'desktop.calendar.failed')}
        </FeedbackToast>
      )}
      <div className="completion-actions">
        <Button size="sm" type="button" variant="ghost" isDisabled={busy} onPress={onClose}>
          {t('desktop.action.cancel')}
        </Button>
        <Button
          size="sm"
          type="button"
          variant="primary"
          isDisabled={busy || !selected.length || error === 'stale'}
          onPress={() => void save()}
        >
          {busy
            ? t('desktop.action.processing')
            : t('desktop.calendar.save', { count: selected.length })}
        </Button>
      </div>
    </Drawer>
  );
}
