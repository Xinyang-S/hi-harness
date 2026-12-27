import { useState } from 'react';
import { client } from '../src/renderer/host/chat-client.js';
import { GoalEditDialog } from '../src/renderer/pages/goals/goal-edit-dialog.js';
import { CreateGoalDialog } from '../src/renderer/pages/goals/goal-page.js';

const submitted = [];

export function PortableGoalAcceptance() {
  const [edit, setEdit] = useState(true);
  client.goal = async () => ({
    goalId: 'sample',
    state: 'active',
    title: 'Old name',
    description: 'Old description',
    rules: ['Check [[project]] first', 'Private rule'],
    workspace: 'Private folder',
  });
  return edit ? (
    <GoalEditDialog
      goalId="sample"
      onClose={() => setEdit(false)}
      onSaved={() => {
        throw Error('Unexpected save');
      }}
    />
  ) : (
    <CreateGoalDialog
      direct
      preparing={false}
      error=""
      onClose={() => {}}
      onCompose={(title, description, rules) => submitted.push({ title, description, rules })}
    />
  );
}

export async function verifyPortableGoal(waitFor, changeLanguage) {
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      async writeText(value) {
        copied.push(value);
      },
    },
  });
  const find = (selector) => document.querySelector(selector);
  const click = async (selector) => (await waitFor(() => find(selector))).click();
  const type = (field, value) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const next = '.portable-goal footer button.primary';
  const back = '.portable-goal footer button:first-child';
  const check = '.portable-goal input[type="checkbox"]';
  await click('.portable-goal-entry');
  const boxes = document.querySelectorAll(check);
  if (boxes.length !== 4 || [...boxes].some((box) => box.checked) || !find(next).disabled)
    throw Error('Fields must start unchecked');
  for (const box of [...boxes].slice(0, 3)) box.click();
  await waitFor(() => find('.portable-goal-row textarea'));
  const [name, context] = document.querySelectorAll('.portable-goal-row textarea');
  type(name, 'Ship [[project]]');
  type(context, 'Compare [[project]]');
  await changeLanguage('en');
  if (name.value !== 'Ship [[project]]' || find(next).textContent !== 'Review template')
    throw Error('Lost edited field');
  await click(next);
  const review = await waitFor(() => find('.portable-goal textarea[readonly]'));
  const text = review.value;
  if (copied.length || !text.includes('Check [[project]] first') || /Old|Private/.test(text))
    throw Error('Unexpected template data');
  await click(next);
  await waitFor(() => copied[0] === text && !find(back).disabled);
  await click(back);
  await waitFor(() => find('.portable-goal-row'));
  await click(back);
  await waitFor(() => find('form:not([hidden])'));
  if (find('form input').value !== 'Old name') throw Error('Template changed the original');
  await click('form footer button[type="button"]');
  await click('.portable-goal-open');
  const paste = await waitFor(() => find('.portable-goal textarea'));
  type(paste, 'broken');
  await waitFor(() => find('.portable-goal [role="alert"]'));
  if (!find(next).disabled) throw Error('Accepted invalid input');
  type(paste, text);
  const value = await waitFor(() =>
    find('.portable-goal input[type="text"], .portable-goal input:not([type])'),
  );
  type(value, 'One');
  await click(check);
  await waitFor(() => !find(next).disabled);
  type(value, 'Two');
  await changeLanguage('zh-CN');
  if (
    !find(next).disabled ||
    !find('.portable-goal-preview').textContent.includes('Check Two first')
  )
    throw Error('Preview is stale');
  await click(check);
  await waitFor(() => !find(next).disabled);
  await click(next);
  const draft = await waitFor(() => find('form:not([hidden]) input'));
  if (draft.value !== 'Ship Two' || find('.portable-goal-open') || submitted.length)
    throw Error('Draft was not held for review');
  type(draft, 'Reviewed');
  await click('form button[type="submit"]');
  await waitFor(() => submitted.length);
  if (
    JSON.stringify(submitted) !==
    JSON.stringify([{ title: 'Reviewed', description: 'Compare Two', rules: ['Check Two first'] }])
  )
    throw Error('Incorrect final goal');
}
