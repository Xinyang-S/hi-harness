import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { GoalSummary, Task } from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import { useGoalPages } from '../goals/goal-pages.js';
import {
  availableTask,
  briefFields,
  briefLimit,
  briefText,
  readBrief,
  type Brief,
  type BriefClient,
  type Intent,
} from './task-brief.js';
import './task-brief.css';

interface Props {
  client: BriefClient;
  scopeKey: string;
  agentName: string;
  onAppend: (text: string) => void;
}

export function TaskBriefPicker({ disabled, ...props }: Props & { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="pill task-brief-open"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {t('desktop.taskBrief.open')}
      </button>
      {open && !disabled && <ChooseBrief {...props} close={() => setOpen(false)} />}
    </>
  );
}

function ChooseBrief({
  client,
  scopeKey,
  agentName,
  onAppend,
  close,
}: Props & { close: () => void }) {
  const [goal, setGoal] = useState<GoalSummary>();
  const [source, setSource] = useState<Brief>();
  const [intent, setIntent] = useState<Intent>('plan');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<'changed' | 'problem'>();
  const request = useRef(0);
  const page = useRef<HTMLDivElement>(null);
  const readGoals = useCallback((cursor?: string) => client.goals(cursor, 25), [client]);
  const readTasks = useCallback(
    (cursor?: string) => client.tasks(goal!.goalId, cursor, 25),
    [client, goal],
  );
  const goals = useGoalPages(readGoals, undefined);
  const tasks = useGoalPages(readTasks, undefined, Boolean(goal));
  const active = goals.items.filter((g) => g.state === 'active');
  const available = goal ? tasks.items.filter((item) => availableTask(item, goal.goalId)) : [];
  const fields = source ? briefFields(source) : [];
  const text = source ? briefText(source, intent, checked) : '';
  const title = preview
    ? 'desktop.taskBrief.preview'
    : source
      ? 'desktop.taskBrief.review'
      : goal
        ? 'desktop.taskBrief.task'
        : 'desktop.taskBrief.goal';
  const list = goal ? tasks : goals;
  useLayoutEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  useLayoutEffect(() => {
    page.current?.focus({ preventScroll: true });
    if (page.current) page.current.scrollTop = 0;
  }, [goal, source, preview]);
  function reset() {
    request.current++;
    setPending(false);
    setProblem(undefined);
    setChecked(new Set());
    setPreview(false);
    setSource(undefined);
  }
  function back() {
    if (preview && problem !== 'changed') {
      request.current++;
      setPending(false);
      setProblem(undefined);
      setPreview(false);
      return;
    }
    reset();
    if (!source) setGoal(undefined);
  }
  async function review(item: Task) {
    if (!goal || pending) return;
    const id = ++request.current;
    const language = desktopLanguage();
    setPending(true);
    setProblem(undefined);
    try {
      const fresh = await readBrief(client, scopeKey, goal, item);
      if (id !== request.current) return;
      if (!fresh) {
        setProblem('changed');
        return;
      }
      if (!source) {
        setSource(fresh);
        return;
      }
      if (language !== desktopLanguage()) return;
      if (briefText(fresh, intent, checked) !== text) {
        setProblem('changed');
        return;
      }
      if (text.length <= briefLimit) {
        close();
        onAppend(text);
      }
    } catch {
      if (id === request.current) setProblem('problem');
    } finally {
      if (id === request.current) setPending(false);
    }
  }
  return (
    <Drawer
      placement="center"
      className="task-brief"
      title={t(title)}
      onClose={close}
      {...(goal && { onBack: back })}
    >
      <div className="task-brief-body" ref={page} role="region" aria-label={t(title)} tabIndex={-1}>
        {preview ? (
          <div className="task-brief-preview" dir="auto">
            {text}
          </div>
        ) : source ? (
          <>
            <p>{t('desktop.taskBrief.intro')}</p>
            <fieldset disabled={pending} className="task-brief-intent">
              <legend>{t('desktop.taskBrief.intent')}</legend>
              {(['plan', 'check'] as const).map((mode) => (
                <label key={mode}>
                  <input
                    type="radio"
                    name="brief-intent"
                    checked={intent === mode}
                    onChange={() => setIntent(mode)}
                  />
                  {t(mode === 'plan' ? 'desktop.taskBrief.plan' : 'desktop.taskBrief.check')}
                </label>
              ))}
            </fieldset>
            <strong>{source.task.title}</strong>
            {fields.some((field) => !field.enabled) && <p>{t('desktop.taskBrief.unsafe')}</p>}
            <div className="task-brief-fields">
              {fields.map((field) => (
                <label key={field.id}>
                  <input
                    type="checkbox"
                    disabled={!field.enabled || pending}
                    checked={checked.has(field.id)}
                    onChange={(event) => {
                      const next = new Set(checked);
                      if (event.target.checked) next.add(field.id);
                      else next.delete(field.id);
                      setChecked(next);
                    }}
                  />
                  <span>
                    <small>{t(field.label)}</small>
                    {field.text}
                  </span>
                </label>
              ))}
            </div>
          </>
        ) : (
          <>
            {goal && <strong>{goal.title}</strong>}
            {list.loading ? (
              <p role="status">{t(goal ? 'desktop.task.loadingDetail' : 'desktop.goal.loading')}</p>
            ) : (
              <>
                <div className="task-brief-list">
                  {goal
                    ? available.map((item) => (
                        <button
                          type="button"
                          key={item.taskId}
                          disabled={pending || problem === 'changed'}
                          onClick={() => void review(item)}
                        >
                          <span>{item.title}</span>
                          <small>
                            {t(
                              item.state === 'in_progress'
                                ? 'desktop.task.inProgress'
                                : 'desktop.task.todo',
                            )}{' '}
                            ·{' '}
                            {item.worker === 'human'
                              ? t('desktop.task.mine')
                              : t('desktop.task.assistant', { name: agentName })}
                          </small>
                        </button>
                      ))
                    : active.map((item) => (
                        <button type="button" key={item.goalId} onClick={() => setGoal(item)}>
                          <span>{item.title}</span>
                          <small>{item.description}</small>
                        </button>
                      ))}
                </div>
                {!(goal ? available : active).length && !list.failed && (
                  <p>{t(goal ? 'desktop.taskBrief.noTasks' : 'desktop.taskBrief.noGoals')}</p>
                )}
                {list.failed && (
                  <>
                    <p role="alert">{t('desktop.taskBrief.problem')}</p>
                    <button type="button" className="pill" onClick={list.reload}>
                      {t('desktop.task.timelineRetry')}
                    </button>
                  </>
                )}
                {list.cursor && !list.failed && (
                  <button
                    type="button"
                    disabled={pending}
                    className="pill"
                    onClick={() => void list.more()}
                  >
                    {t('settings.refinement.loadMore')}
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
      {(pending || problem || source) && (
        <footer>
          {pending && <span role="status">{t('desktop.taskBrief.progress')}</span>}
          {problem && (
            <span role="alert">
              {t(problem === 'changed' ? 'desktop.taskBrief.changed' : 'desktop.taskBrief.problem')}
            </span>
          )}
          {problem === 'changed' ? (
            <button
              type="button"
              className="pill"
              onClick={() => {
                reset();
                setGoal(undefined);
                goals.reload();
              }}
            >
              {t('desktop.taskBrief.again')}
            </button>
          ) : (
            source && (
              <>
                {text.length > briefLimit && (
                  <span role="alert">{t('desktop.taskBrief.limit', { limit: briefLimit })}</span>
                )}
                <button
                  type="button"
                  className="pill primary"
                  disabled={pending || text.length > briefLimit}
                  onClick={() => (preview ? void review(source.task) : setPreview(true))}
                >
                  {t(preview ? 'desktop.taskBrief.append' : 'desktop.taskBrief.continue')}
                </button>
              </>
            )
          )}
        </footer>
      )}
    </Drawer>
  );
}
