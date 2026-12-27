import { useLayoutEffect, useRef, useState } from 'react';
import { goalNoteLimit, type GoalSummary } from '@hi-harness/contracts';
import { Button } from '@heroui/react/button';
import { Input } from '@heroui/react/input';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import './goal-note.css';

export function GoalNoteEditor({
  goal,
  onSaved,
  onClose,
}: {
  goal: Pick<GoalSummary, 'goalId' | 'title'>;
  onSaved(): void;
  onClose(): void;
}) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<'unavailable' | 'uncertain'>();
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const active = useRef(false);
  // Keep the same operation and exact text if a reply was lost.
  const [requestId] = useState(() => crypto.randomUUID());
  useLayoutEffect(() => {
    active.current = true;
    input.current?.focus();
    return () => {
      active.current = false;
    };
  }, []);
  const note = text.trim();
  const invalidLine = /[\p{Cc}\p{Zl}\p{Zp}]/u.test(note);
  const valid = !!note && !invalidLine && failure !== 'unavailable';
  async function save() {
    if (!valid || pending.current) return;
    pending.current = true;
    setSaving(true);
    try {
      const saved = await client.addGoalNote(goal.goalId, note, requestId);
      if (saved.goalId !== goal.goalId || !saved.progressId) throw Error('Invalid note receipt');
    } catch (error) {
      if (!active.current) return;
      pending.current = false;
      const code = error instanceof Error ? error.message : '';
      setFailure(code === 'conflict' || code === 'not_found' ? 'unavailable' : 'uncertain');
      setSaving(false);
      return;
    }
    if (active.current) onSaved();
  }
  return (
    <Drawer
      title={t('desktop.goal.addNote')}
      className="prd-dialog goal-edit-dialog goal-note-dialog"
      placement="center"
      focusTitleOnOpen={false}
      onClose={() => {
        if (!pending.current) onClose();
      }}
    >
      <form
        className="goal-create-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="goal-edit-fields">
          <label>
            <span>{goal.title}</span>
            <Input
              ref={input}
              variant="secondary"
              fullWidth
              required
              value={text}
              maxLength={goalNoteLimit}
              readOnly={!!failure || saving}
              placeholder={t('desktop.goal.noteExample')}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <div className="goal-note-hint">
            {t('desktop.goal.noteHint')}
            <span>
              {text.length} / {goalNoteLimit}
            </span>
          </div>
          {invalidLine && <p role="alert">{t('desktop.goal.noteSingleLine')}</p>}
          {failure && (
            <p role="alert">
              {t(
                failure === 'uncertain'
                  ? 'desktop.goal.noteUncertain'
                  : 'desktop.goal.noteUnavailable',
              )}
            </p>
          )}
        </div>
        <footer>
          <Button type="button" variant="ghost" isDisabled={saving} onPress={onClose}>
            {t('desktop.action.cancel')}
          </Button>
          <Button
            type="submit"
            className="pill primary"
            variant="primary"
            isDisabled={saving || !valid}
          >
            {t(failure === 'uncertain' ? 'desktop.goal.noteRetry' : 'desktop.action.save')}
          </Button>
        </footer>
      </form>
    </Drawer>
  );
}
