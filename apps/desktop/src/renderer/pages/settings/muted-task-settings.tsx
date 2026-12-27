import { useEffect, useId, useState } from 'react';
import { Button } from '@heroui/react/button';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { SettingsFormRow } from './settings-form-row.js';
import { mutedTaskPage } from './muted-task-page.js';
import './muted-task-settings.css';

function MutedTaskName({ id }: { id: string }) {
  const [name, setName] = useState<string | null>();
  useEffect(() => {
    let active = true;
    // A task can have been deleted since it was muted. Keep the preference removable.
    client.task(id).then(
      (task) => {
        if (active) setName(task.taskId === id ? task.title : null);
      },
      () => {
        if (active) setName(null);
      },
    );
    return () => {
      active = false;
    };
  }, [id]);
  return (
    <div className="settings-form-copy">
      <strong className="settings-form-label">
        {name === undefined
          ? t('settings.memory.loading')
          : name || t('settings.output.muted.unavailable')}
      </strong>
      <small className="settings-form-description">{id}</small>
    </div>
  );
}

export function MutedTaskSettings({
  mutedItems,
  onRestore,
}: {
  mutedItems: readonly string[];
  onRestore: (id: string) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const { ids, index, pages, total } = mutedTaskPage(mutedItems, page);
  const content = useId();
  if (!total) return null;
  async function restore(id: string) {
    setBusy(true);
    try {
      await onRestore(id);
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsFormRow
      label={t('settings.output.muted.title', { total })}
      description={t('settings.output.muted.hint')}
      action={
        <Button
          size="sm"
          variant="secondary"
          aria-expanded={expanded}
          {...(expanded ? { 'aria-controls': content } : {})}
          onPress={() => setExpanded(!expanded)}
        >
          {t(expanded ? 'settings.output.muted.hide' : 'settings.output.muted.manage')}
        </Button>
      }
    >
      {expanded && (
        <div id={content} className="muted-task-settings" aria-busy={busy}>
          {ids.map((id) => (
            <div className="muted-task-row" key={id}>
              <MutedTaskName id={id} />
              <Button
                size="sm"
                variant="secondary"
                isDisabled={busy}
                aria-label={t('settings.output.muted.restoreTask', { id })}
                onPress={() => void restore(id)}
              >
                {t('settings.output.muted.restore')}
              </Button>
            </div>
          ))}
          {pages > 1 && (
            <div className="settings-inline-actions">
              <Button
                size="sm"
                variant="ghost"
                isDisabled={busy || index === 0}
                onPress={() => setPage(index - 1)}
              >
                {t('settings.output.muted.previous')}
              </Button>
              <small className="settings-form-description" aria-live="polite">
                {index + 1} / {pages}
              </small>
              <Button
                size="sm"
                variant="ghost"
                isDisabled={busy || index + 1 >= pages}
                onPress={() => setPage(index + 1)}
              >
                {t('settings.output.muted.next')}
              </Button>
            </div>
          )}
        </div>
      )}
    </SettingsFormRow>
  );
}
