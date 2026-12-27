import { useEffect, useState, type ReactNode } from 'react';
import type { FollowGoalInput } from '@hi-harness/contracts';
import { Button } from '@heroui/react/button';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import { LoadingLabel } from '../../ui/loading.js';
import { UiEmptyState } from '../../ui/ui-empty-state.js';
import type { RuleRow } from './goal-rule-fields.js';
import './goal-template.css';

export function GoalTemplateSource({
  goalId,
  onClose,
  children,
}: {
  goalId: string;
  onClose(): void;
  children(template: FollowGoalInput): ReactNode;
}) {
  const [source, setSource] = useState<FollowGoalInput>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void client.goal(goalId).then(
      (goal) => {
        if (!live) return;
        if (goal.goalId !== goalId) {
          setFailed(true);
          return;
        }
        // The creation form only ever sees these fields. Keep the original
        // workspace, conversation and execution settings out of the draft.
        setSource({ title: goal.title, description: goal.description, rules: goal.rules });
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [goalId, attempt]);

  if (source) return children(source);
  return (
    <Drawer
      title={t('desktop.goal.useTemplate')}
      className="prd-dialog goal-edit-dialog"
      placement="center"
      onClose={onClose}
    >
      {failed ? (
        <UiEmptyState size="sm" role="alert" title={t('settings.App.couldNotLoadGoalDetails')}>
          <Button
            variant="secondary"
            onPress={() => {
              setFailed(false);
              setAttempt((value) => value + 1);
            }}
          >
            {t('desktop.items.reload')}
          </Button>
        </UiEmptyState>
      ) : (
        <LoadingLabel>{t('desktop.action.loading')}</LoadingLabel>
      )}
    </Drawer>
  );
}

export function TemplateRules({
  source,
  rows,
  change,
  disabled,
}: {
  source: readonly string[];
  rows: RuleRow[];
  change(rows: RuleRow[]): void;
  disabled: boolean;
}) {
  if (!source.length) return null;
  const selected = new Set(rows.map((row) => row.id));
  return (
    <details className="goal-template-rules">
      <summary>{t('desktop.goal.chooseTemplateRules', { count: source.length })}</summary>
      <ul>
        {source.map((value, index) => {
          // Imported rules keep a stable negative ID while the editor
          // assigns nonnegative IDs to newly written rules.
          const id = -index - 1;
          const added = selected.has(id);
          return (
            <li key={id}>
              <span>{value}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                isDisabled={disabled || added}
                aria-label={t(
                  added ? 'desktop.goal.templateRuleAdded' : 'desktop.goal.addTemplateRule',
                  { number: index + 1 },
                )}
                onPress={() => change([...rows, { id, value }])}
              >
                {t(added ? 'desktop.goal.ruleAdded' : 'desktop.goal.addRule')}
              </Button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
