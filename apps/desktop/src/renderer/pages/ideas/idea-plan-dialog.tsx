import { useLayoutEffect, useRef, useState } from 'react';
import { goalTitleLimit, type Goal } from '@hi-harness/contracts';
import { Input } from '@heroui/react/input';
import { TextArea } from '@heroui/react/textarea';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { Drawer, Icon, IconButton } from '../../ui/components.js';
import { GoalRuleFields, type RuleRow } from '../goals/goal-rule-fields.js';
import {
  currentIdea,
  ideaDescription,
  maximumDescription,
  maximumIdeas,
  moveIdea,
  reviewedGoal,
  sameIdea,
  type IdeaSummary,
} from './idea-plan.js';
import './idea-plan.css';

type Props = { options: readonly IdeaSummary[]; onCreated(goal: Goal): void };

export function IdeaPlan(props: Props) {
  const [open, setOpen] = useState(false);
  if (!open && props.options.length < 2) return null;
  return (
    <>
      <button
        type="button"
        className="pill idea-plan-trigger"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        <Icon name="plus" />
        {t('desktop.ideas.combine')}
      </button>
      {open && <PlanDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}

function PlanDialog({ options, onCreated, close }: Props & { close(): void }) {
  const [selected, setSelected] = useState<IdeaSummary[]>([]);
  const [query, setQuery] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [source, setSource] = useState('');
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [state, setState] = useState<'ready' | 'creating' | 'uncertain'>('ready');
  const locked = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const available = options.filter(
    (item) =>
      !selected.some((other) => sameIdea(item, other)) &&
      [item.title, item.description, item.pluginId].some((text) =>
        text.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );
  const suggested = ideaDescription(selected);
  const replaceEdits = source !== suggested && description !== source;
  const stale = selected.some((item) => !currentIdea(item, options));
  const ready = selected.length >= 2 && selected.length <= maximumIdeas && !stale;
  const draft = reviewedGoal(selected, options, {
    title,
    description,
    rules: rules.map((row) => row.value),
  });
  const busy = state !== 'ready';

  function review() {
    if (!ready) return;
    if (source !== suggested) {
      setDescription(suggested);
      setSource(suggested);
    }
    setReviewing(true);
  }

  async function create() {
    if (!reviewing || locked.current || !draft) return;
    locked.current = true;
    setState('creating');
    try {
      const created = await client.followGoal(draft);
      if (active.current) onCreated(created);
    } catch {
      // A lost response may still mean a goal was created. Do not submit twice.
      if (active.current) setState('uncertain');
    }
  }

  return (
    <Drawer
      title={t(reviewing ? 'desktop.ideas.reviewGoal' : 'desktop.ideas.combine')}
      className="prd-dialog goal-edit-dialog goal-new-dialog idea-plan"
      placement="center"
      onClose={() => {
        if (state !== 'creating') close();
      }}
      onBack={reviewing && !busy ? () => setReviewing(false) : undefined}
    >
      <div className="goal-create-form">
        {!reviewing && (
          <div className="goal-edit-fields">
            <p>{t('desktop.ideas.planHint', { max: maximumIdeas })}</p>
            <Input
              type="search"
              variant="secondary"
              fullWidth
              aria-label={t('desktop.ideas.searchIdeas')}
              placeholder={t('desktop.ideas.searchIdeas')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {selected.length > 0 && (
              <ol className="idea-plan-picked">
                {selected.map((item, i) => (
                  <li key={JSON.stringify([item.pluginId, item.id])}>
                    <span>
                      <strong>
                        {i + 1}. {item.title}
                      </strong>
                      <small>{item.pluginId}</small>
                      {!currentIdea(item, options) && (
                        <small role="alert">{t('desktop.ideas.ideaChanged')}</small>
                      )}
                    </span>
                    <IconButton
                      icon="arrow"
                      label={t('desktop.ideas.earlier', { title: item.title })}
                      disabled={i === 0}
                      onClick={() => setSelected(moveIdea(selected, i, -1))}
                    />
                    <IconButton
                      icon="arrow-down"
                      label={t('desktop.ideas.later', { title: item.title })}
                      disabled={i === selected.length - 1}
                      onClick={() => setSelected(moveIdea(selected, i, 1))}
                    />
                    <IconButton
                      icon="close"
                      label={t('desktop.ideas.removeIdea', { title: item.title })}
                      onClick={() => setSelected(selected.filter((row) => row !== item))}
                    />
                  </li>
                ))}
              </ol>
            )}
            <div className="idea-plan-options">
              {available.map((item) => (
                <button
                  key={JSON.stringify([item.pluginId, item.id])}
                  type="button"
                  onClick={() => setSelected([...selected, item])}
                  disabled={selected.length >= maximumIdeas}
                >
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.description}</small>
                    <small>{item.pluginId}</small>
                  </span>
                  <Icon name="plus" />
                </button>
              ))}
              {!available.length && <p>{t('desktop.ideas.noMoreIdeas')}</p>}
            </div>
          </div>
        )}
        <div className="goal-edit-fields" hidden={!reviewing}>
          <p>{t('desktop.ideas.planReviewHint')}</p>
          <label>
            {t('desktop.goal.name')}
            <Input
              variant="secondary"
              fullWidth
              required
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={goalTitleLimit}
              placeholder={t('desktop.goal.outcome')}
              disabled={busy}
            />
          </label>
          <label>
            {t('desktop.goal.description')}
            <TextArea
              variant="secondary"
              fullWidth
              rows={6}
              required
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              disabled={busy}
              aria-invalid={description.length > maximumDescription}
            />
            <span className="idea-plan-length">
              {description.length} / {maximumDescription}
            </span>
          </label>
          <GoalRuleFields rows={rules} change={setRules} disabled={busy} />
        </div>
        <footer>
          {reviewing ? (
            <>
              {state === 'uncertain' && <p role="alert">{t('desktop.ideas.checkCreated')}</p>}
              {state === 'ready' && stale && <p role="alert">{t('desktop.ideas.planChanged')}</p>}
              {state === 'ready' && !stale && description.length > maximumDescription && (
                <p role="alert">{t('desktop.ideas.shorten', { max: maximumDescription })}</p>
              )}
              {state !== 'uncertain' && (
                <button
                  type="button"
                  className="pill primary"
                  onClick={() => void create()}
                  aria-busy={state === 'creating'}
                  disabled={busy || !draft}
                >
                  {t('desktop.goal.create')}
                </button>
              )}
            </>
          ) : (
            <>
              {replaceEdits && <p role="alert">{t('desktop.ideas.replaceHint')}</p>}
              <span aria-live="polite">
                {selected.length} / {maximumIdeas}
              </span>
              <button type="button" className="pill primary" disabled={!ready} onClick={review}>
                {t(replaceEdits ? 'desktop.ideas.replaceDescription' : 'desktop.ideas.reviewGoal')}
              </button>
            </>
          )}
        </footer>
      </div>
    </Drawer>
  );
}
