import { goalTitleLimit, type FollowGoalInput, type Goal } from '@hi-harness/contracts/goal';

export type GoalDraft = {
  title: string;
  description: string;
  rules: string;
};

export function goalDefinition(draft: GoalDraft): FollowGoalInput | null {
  const title = draft.title.trim();
  const description = draft.description.trim();
  if (!title || title.length > goalTitleLimit || !description) return null;
  return {
    title,
    description,
    rules: draft.rules
      .split(/\r\n?|\n/)
      .map((rule) => rule.trim())
      .filter(Boolean),
  };
}

export type CreationError = 'conflict' | 'rejected' | 'uncertain';

export function creationError(error: unknown): CreationError {
  if (error && typeof error === 'object' && 'status' in error) {
    if (error.status === 409) return 'conflict';
    if ([400, 403, 404, 413, 422].some((status) => status === error.status)) return 'rejected';
  }
  return 'uncertain';
}

type Result = Goal & { replayed?: true; warnings?: readonly string[] };
type Client = { followGoal(input: FollowGoalInput): Promise<Result> };

// Keep the request and its key together through a lost acknowledgement. Nothing is sent on reconnect.
export function reviewGoal(definition: FollowGoalInput, clientRequestId: string) {
  const input = { ...definition, rules: [...definition.rules], clientRequestId };
  let busy = false;
  return {
    input,
    get busy() {
      return busy;
    },
    async submit(client: Client) {
      if (busy) return;
      busy = true;
      try {
        const goal = await client.followGoal(input);
        if (!goal?.goalId || goal.kind !== 'ongoing') throw new Error('Missing goal receipt');
        return goal;
      } finally {
        busy = false;
      }
    },
  };
}
