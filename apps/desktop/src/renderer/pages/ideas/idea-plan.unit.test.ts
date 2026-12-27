import assert from 'node:assert/strict';
import test from 'node:test';
import { goalTitleLimit, type IdeaView } from '@hi-harness/contracts';
import {
  ideaDescription,
  ideaSummaries,
  maximumDescription,
  maximumIdeas,
  moveIdea,
  reviewedGoal,
  type IdeaSummary,
} from './idea-plan.js';

const first: IdeaSummary = {
  pluginId: 'weekly',
  id: 'plan',
  activationId: 'v1',
  title: 'Weekly review',
  description: 'Review projects.',
};
const second: IdeaSummary = {
  ...first,
  pluginId: 'daily',
  title: 'Daily plan',
  description: 'Prepare for today.',
};
const options = [first, second];
const draft = { title: 'This week', description: 'Plan each day.', rules: ['Ask before sending'] };

test('combining ideas uses only visible gallery copy and disambiguates plugin sources', () => {
  const source: IdeaView = {
    pluginId: first.pluginId,
    id: first.id,
    activationId: first.activationId,
    placements: ['ideas'],
    icon: 'calendar',
    order: 1,
    defaultLocale: 'en',
    copy: {
      title: 'Original name',
      description: 'Original description',
      how: 'Never include hidden fields',
    },
  };
  const calls: string[] = [];
  const summaries = ideaSummaries(
    [
      source,
      source,
      { ...source, pluginId: second.pluginId },
      { ...source, id: 'empty' },
      { ...source, id: 'setup', action: { kind: 'navigate', target: 'connections' } },
      { ...source, id: 'new-goal', form: 'goal' },
      { ...source, id: 'review', form: 'github-pr-review' },
      { ...source, id: 'custom', selector: 'custom-selector' },
      { ...source, id: 'inspiration', placements: ['inspiration'] },
    ],
    (idea) => {
      calls.push(idea.id);
      if (idea.id === 'empty') return { title: ' ', description: 'No title' };
      return { ...(idea.pluginId === first.pluginId ? first : second), how: 'hidden' };
    },
  );
  assert.deepEqual(calls, ['plan', 'plan', 'empty']);
  assert.deepEqual(summaries, options);
});

test('ordering keeps every title and summary intact without rewriting the original catalog', () => {
  const moved = moveIdea(options, 1, -1);
  assert.equal(
    ideaDescription(moved),
    '1. Daily plan\nPrepare for today.\n\n2. Weekly review\nReview projects.',
  );
  assert.deepEqual(moveIdea(moved, 0, 1), options);
  assert.deepEqual(moveIdea(options, 0, -1), options);
  assert.deepEqual(moveIdea(options, 1, 1), options);
  assert.deepEqual(options, [first, second]);
});

test('only the reviewed title, description and non-empty rules reach goal creation', () => {
  assert.deepEqual(
    reviewedGoal(options, options, {
      title: '  This week ',
      description: 'Plan each day.\n',
      rules: [' Ask before sending ', ' '],
    }),
    draft,
  );
  const valid = {
    ...draft,
    title: 'x'.repeat(goalTitleLimit),
    description: 'y'.repeat(maximumDescription),
  };
  assert.deepEqual(reviewedGoal(options, options, valid), valid);
  for (const change of [
    { title: ' ' },
    { description: ' ' },
    { title: valid.title + 'x' },
    { description: valid.description + 'x' },
  ])
    assert.equal(reviewedGoal(options, options, { ...draft, ...change }), undefined);
  const long = [first, { ...second, description: valid.description }];
  assert.ok(ideaDescription(long).length > maximumDescription);
  assert.equal(
    reviewedGoal(long, long, { ...draft, description: ideaDescription(long) }),
    undefined,
  );
  assert.deepEqual(reviewedGoal(long, long, draft), draft);
});

test('selection must be bounded, unique and unchanged at submission', () => {
  const extras = Array.from({ length: maximumIdeas + 1 }, (_, index) => ({
    ...first,
    id: 'idea-' + index,
  }));
  assert.deepEqual(reviewedGoal(extras.slice(0, maximumIdeas), extras, draft), draft);
  for (const choices of [[], [first], [first, first], extras])
    assert.equal(reviewedGoal(choices, [...options, ...extras], draft), undefined);
  for (const catalog of [
    [second],
    [second, { ...first, activationId: 'v2' }],
    [second, { ...first, title: 'changed' }],
    [second, { ...first, description: 'changed' }],
  ])
    assert.equal(reviewedGoal(options, catalog, draft), undefined);
});
