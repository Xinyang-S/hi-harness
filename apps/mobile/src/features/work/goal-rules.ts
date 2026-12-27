import type { Goal } from '@hi-harness/contracts';
import type { ChatClientInstance } from '../../session/chat-coordinator';

type RuleClient = Pick<
  ChatClientInstance,
  'goal' | 'addGoalRule' | 'updateGoalRule' | 'deleteGoalRule'
>;

export type RuleChange =
  | { action: 'add'; text: string }
  | { action: 'edit'; number: number; text: string }
  | { action: 'delete'; number: number };

export function canEditRules(goal: Goal) {
  return goal.state === 'active' || goal.state === 'paused';
}

export function changedRules(goal: Goal, change: RuleChange) {
  if (!canEditRules(goal)) throw new Error('This goal is closed.');
  const rules = [...goal.rules];
  if (
    change.action !== 'add' &&
    (!Number.isSafeInteger(change.number) || change.number < 1 || change.number > rules.length)
  ) {
    throw new Error('Unknown rule number.');
  }
  if (change.action === 'delete') rules.splice(change.number - 1, 1);
  else {
    const text = change.text.trim();
    if (!text) throw new Error('A rule cannot be empty.');
    if (change.action === 'add') rules.push(text);
    else rules[change.number - 1] = text;
  }
  return rules;
}

function equalRules(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((rule, index) => rule === right[index]);
}

export function verifyGoal(before: Goal, after: Goal) {
  if (
    before.goalId !== after.goalId ||
    before.scope.tenantId !== after.scope.tenantId ||
    before.scope.accountId !== after.scope.accountId ||
    before.scope.agentId !== after.scope.agentId ||
    !Number.isSafeInteger(after.revision) ||
    after.revision < before.revision ||
    !Array.isArray(after.rules) ||
    after.rules.some((rule) => typeof rule !== 'string')
  ) {
    throw new Error('Unexpected goal response.');
  }
}

type Result = { goal: Goal; kind: 'saved' | 'warning' | 'observed' | 'conflict' };

/** Rule numbers are relative to one revision. Never rebase an edit onto a new list. */
export async function saveRule(
  client: RuleClient,
  original: Goal,
  change: RuleChange,
  active: () => boolean,
  isAuthError: (error: unknown) => boolean,
): Promise<Result | undefined> {
  const { goalId, revision } = original;
  const expected = changedRules(original, change);
  if (!active()) return;

  function compare(goal: Goal): Result | undefined {
    verifyGoal(original, goal);
    if (equalRules(expected, goal.rules)) return { goal, kind: 'observed' };
    if (
      !canEditRules(goal) ||
      goal.revision !== revision ||
      !equalRules(original.rules, goal.rules)
    ) {
      return { goal, kind: 'conflict' };
    }
  }

  const current = await client.goal(goalId);
  if (!active()) return;
  const existing = compare(current);
  if (existing) return existing;
  try {
    const saved =
      change.action === 'delete'
        ? await client.deleteGoalRule(goalId, change.number, revision)
        : change.action === 'edit'
          ? await client.updateGoalRule(goalId, change.number, change.text.trim(), revision)
          : await client.addGoalRule(goalId, change.text.trim(), revision);
    if (!active()) return;
    verifyGoal(original, saved);
    if (saved.revision <= revision || !equalRules(saved.rules, expected)) {
      throw new Error('Unexpected rule update.');
    }
    const warning = saved.notificationWarnings?.length || saved.notificationUnconfirmed?.length;
    return { goal: saved, kind: warning ? 'warning' : 'saved' };
  } catch (error) {
    if (!active()) return;
    if (isAuthError(error)) throw error;
    // A missing acknowledgement may mean the change is already stored.
    const latest = await client.goal(goalId);
    if (!active()) return;
    const result = compare(latest);
    if (result) return result;
    throw error;
  }
}
