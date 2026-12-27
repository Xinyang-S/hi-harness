import { goalTitleLimit, type FollowGoalInput, type IdeaView } from '@hi-harness/contracts';

export const maximumIdeas = 5;
export const maximumDescription = 1600;
export type IdeaSummary = Pick<IdeaView, 'pluginId' | 'id' | 'activationId'> & {
  title: string;
  description: string;
};

export function ideaSummaries(
  ideas: readonly IdeaView[],
  copy: (idea: IdeaView) => { title: string; description: string },
): IdeaSummary[] {
  const result: IdeaSummary[] = [];
  for (const idea of ideas) {
    // Specialized forms, selectors and navigation actions have their own flow.
    if (!idea.placements.includes('ideas') || idea.form || idea.selector || idea.action) continue;
    if (result.some((other) => sameIdea(other, idea))) continue;
    const { title, description } = copy(idea);
    if (title.trim() && description.trim())
      result.push({
        pluginId: idea.pluginId,
        id: idea.id,
        activationId: idea.activationId,
        title: title.trim(),
        description: description.trim(),
      });
  }
  return result;
}

export function sameIdea(a: IdeaSummary, b: Pick<IdeaSummary, 'pluginId' | 'id'>) {
  return a.pluginId === b.pluginId && a.id === b.id;
}

export function currentIdea(selected: IdeaSummary, options: readonly IdeaSummary[]) {
  return options.some(
    (item) =>
      sameIdea(selected, item) &&
      selected.activationId === item.activationId &&
      selected.title === item.title &&
      selected.description === item.description,
  );
}

export function moveIdea(selected: readonly IdeaSummary[], index: number, offset: -1 | 1) {
  const next = [...selected];
  const destination = index + offset;
  if (next[index] && next[destination])
    [next[index], next[destination]] = [next[destination], next[index]];
  return next;
}

export function ideaDescription(selected: readonly IdeaSummary[]) {
  return selected
    .map(({ title, description }, i) => String(i + 1) + '. ' + title + '\n' + description)
    .join('\n\n');
}

export function reviewedGoal(
  selected: readonly IdeaSummary[],
  options: readonly IdeaSummary[],
  draft: FollowGoalInput,
): FollowGoalInput | undefined {
  if (
    selected.length < 2 ||
    selected.length > maximumIdeas ||
    selected.some(
      (item, index) =>
        !currentIdea(item, options) ||
        selected.findIndex((other) => sameIdea(item, other)) !== index,
    ) ||
    !draft.title.trim() ||
    draft.title.length > goalTitleLimit ||
    !draft.description.trim() ||
    draft.description.length > maximumDescription
  )
    return;
  return {
    title: draft.title.trim(),
    description: draft.description.trim(),
    rules: draft.rules.map((value) => value.trim()).filter(Boolean),
  };
}
