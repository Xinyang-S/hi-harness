export const revision = 1;

export function grade(observation, check, { title, descriptions }) {
  const { ids, pages, limit, exhausted, details, onTime } = observation;
  const distinct =
    ids.length === descriptions.length &&
    ids.every((id) => typeof id === 'string' && id.length > 0) &&
    new Set(ids).size === ids.length;
  if (check.predicate === 'distinct') return { observed: distinct, evidence: ['/ids'] };

  const rows = pages.flat();
  const exact =
    distinct &&
    exhausted &&
    pages.every((page) => page.length <= limit) &&
    rows.length === ids.length &&
    ids.every((id) => rows.some((row) => row.goalId === id));
  const evidence = ['/ids', '/pages', '/limit', '/exhausted'];
  if (check.predicate === 'exactly-once') return { observed: exact, evidence };

  if (check.predicate === 'consistent') {
    const matches = (goal, i) =>
      goal?.goalId === ids[i] && goal.title === title && goal.description === descriptions[i];
    return {
      observed:
        exact &&
        onTime &&
        details.length === ids.length &&
        ids.every(
          (id, i) =>
            matches(details[i], i) &&
            matches(
              rows.find((g) => g.goalId === id),
              i,
            ),
        ),
      evidence: [...evidence, '/details', '/latencyMs'],
    };
  }
}
