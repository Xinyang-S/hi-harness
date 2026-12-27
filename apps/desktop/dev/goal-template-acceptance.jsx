import { useState } from 'react';
import { client } from '../src/renderer/host/chat-client.js';
import { GoalActions } from '../src/renderer/pages/goals/goal-page.js';
import { IdeaDialog } from '../src/renderer/pages/ideas/ideas.js';

const source = {
  goalId: 'last-month',
  state: 'achieved',
  title: 'Last month',
  description: 'Review launch readiness',
  rules: ['Ask for approval', 'Private team only'],
  workspace: 'private-folder',
  goalSessionId: 'private-session',
  doneWhen: ['Ship once'],
};

export function GoalTemplateAcceptance() {
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState('');
  return (
    <>
      <GoalActions goal={source} onReuse={() => setOpen(true)} />
      {open && (
        <IdeaDialog
          templateGoalId={source.goalId}
          idea={{
            id: 'manual',
            pluginId: 'hh-ideas',
            form: 'goal',
            copy: { title: '', description: '' },
          }}
          onClose={() => setOpen(false)}
          onCompose={() => {
            throw Error('A template cannot submit to Main');
          }}
          direct={{
            onCreated(goal) {
              setCreated(goal.goalId);
              setOpen(false);
            },
          }}
        />
      )}
      <output>{created}</output>
    </>
  );
}

export async function verifyGoalTemplate(waitFor, changeLanguage) {
  const find = (selector) => document.querySelector(selector);
  const open = async () => {
    (await waitFor(() => find('.goal-more'))).click();
    (await waitFor(() => find('.goal-action-list:not([hidden]) button'))).click();
  };
  const edit = (field, value) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  let reads = 0;
  const obsolete = Promise.withResolvers();
  const writes = [];
  const receipt = Promise.withResolvers();
  client.goal = async (id) => {
    if (id !== source.goalId) throw Error('Wrong source');
    if (++reads === 1) return obsolete.promise;
    if (reads === 2) throw Error('Unavailable');
    return source;
  };
  client.followGoal = async (request) => {
    writes.push(request);
    return receipt.promise;
  };
  await open();
  (await waitFor(() => find('dialog[open]'))).dispatchEvent(
    new Event('cancel', { cancelable: true }),
  );
  await waitFor(() => !find('dialog[open]'));
  await open();
  (await waitFor(() => find('dialog [role="alert"] button'))).click();
  const name = await waitFor(() => find('.goal-create-form input'));
  const description = find('.goal-create-form textarea');
  const submit = find('.goal-create-form [type="submit"]');
  if (
    name.value ||
    description.value !== source.description ||
    !submit.disabled ||
    writes.length ||
    find('.goal-edit-rule') ||
    !find('dialog').innerText.includes('用作模板')
  )
    throw Error('The template must start as a private draft with no rules selected');
  edit(name, '  Next month  ');
  edit(description, '  Review a new release  ');
  find('.goal-template-rules summary').click();
  const importRule = find('.goal-template-rules button');
  importRule.click();
  const rule = await waitFor(() => find('.goal-edit-rule textarea'));
  if (!importRule.disabled || rule.value !== source.rules[0] || document.activeElement !== rule)
    throw Error('Rule selection failed');
  find('.goal-edit-rule button').click();
  await waitFor(() => !importRule.disabled && !find('.goal-edit-rule'));
  importRule.click();
  edit(await waitFor(() => find('.goal-edit-rule textarea')), '  Ask before launch  ');
  obsolete.resolve({ ...source, description: 'Stale source' });
  await changeLanguage('en');
  if (
    !find('dialog').innerText.includes('Use as template') ||
    description.value.trim() !== 'Review a new release' ||
    reads !== 3 ||
    writes.length
  )
    throw Error('The source was reloaded or replaced the draft');
  submit.click();
  submit.click();
  await waitFor(() => submit.disabled && writes.length);
  const expected = {
    title: 'Next month',
    description: 'Review a new release',
    rules: ['Ask before launch'],
  };
  if (JSON.stringify(writes) !== JSON.stringify([expected]))
    throw Error('Unexpected template payload or duplicate save');
  receipt.resolve({ goalId: 'created' });
  await waitFor(() => find('output')?.textContent === 'created' && !find('dialog[open]'));
}
