import { GoalRuntimeDetail } from '../src/renderer/app/App.js';
import { client } from '../src/renderer/host/chat-client.js';

const goal = {
  goalId: 'review',
  state: 'paused',
  title: 'Review',
  description: 'Check the draft',
  updatedAt: new Date().toISOString(),
  rules: [],
  revision: 1,
};
const drafts = new Map();
const calls = [];
const notes = [];

export function configureGoalNotes() {
  const empty = async () => ({ items: [] });
  Object.assign(client, {
    goal: async () => goal,
    schedules: empty,
    taskCounts: empty,
    tasks: empty,
    progress: async () => ({ items: [], scopeApplied: 'goal_only' }),
    goalUpdatesFeedV2: async () => ({
      items: [...notes],
      totalCount: notes.length,
      latestSeq: notes.length,
    }),
    async addGoalNote(goalId, title, requestId) {
      calls.push({ goalId, title, requestId });
      if (calls.length === 1) {
        notes.push({
          updateId: 'note1',
          seq: 1,
          goalId,
          goalTitle: goal.title,
          kind: 'update',
          authoredByUser: true,
          publishedAt: new Date().toISOString(),
          title,
          preview: '',
          hasDetail: false,
        });
        throw Error('Receipt lost');
      }
      return { goalId, progressId: 'note1', recordedAt: notes[0].publishedAt };
    },
  });
}

export function GoalNoteAcceptance() {
  return (
    <GoalRuntimeDetail
      goalId={goal.goalId}
      state={goal.state}
      agentName="Sam"
      activeTaskId=""
      onActiveTaskTitleChange={() => {}}
      conversation={{
        heading: {},
        drafts,
        active: false,
        unread: false,
        view: () => null,
        onChange: () => {},
      }}
    />
  );
}

export async function verifyGoalNotes(waitFor, changeLanguage) {
  const find = (selector) => document.querySelector(selector);
  const trigger = await waitFor(() => find('.goal-note button'));
  if (trigger.closest('[hidden]')) {
    find('.goal-tabs [aria-controls$="activity-panel"]').click();
    await waitFor(() => !trigger.closest('[hidden]'));
  }
  if (!trigger.innerText.includes('记录进展')) throw Error('Missing note action');
  trigger.click();
  const input = await waitFor(() => find('.goal-note-dialog input'));
  const submit = find('.goal-note-dialog button[type="submit"]');
  if (!submit.disabled || document.activeElement !== input) throw Error('Unexpected empty editor');
  const text = '  Approved in the meeting  ';
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await waitFor(() => !submit.disabled);
  submit.click();
  submit.click();
  await waitFor(() => find('.goal-note-dialog [role=alert]'));
  if (!input.readOnly || input.value !== text || calls.length !== 1)
    throw Error('Lost in-flight note');
  await changeLanguage('en');
  if (!submit.innerText.includes('Retry save')) throw Error('Retry did not follow language');
  submit.click();
  const label = await waitFor(() => find('.progress-row .progress-kind'));
  if (
    calls.length !== 2 ||
    calls[1].goalId !== goal.goalId ||
    calls[1].title !== text.trim() ||
    !calls[1].requestId ||
    JSON.stringify(calls[1]) !== JSON.stringify(calls[0]) ||
    label.innerText !== 'My note' ||
    !find('.progress-row').innerText.includes(text.trim()) ||
    find('.goal-note-dialog')
  )
    throw Error('Retry lost request identity, contents or attribution');
  await changeLanguage('zh-CN');
  if (!find('.progress-row .progress-kind').innerText.includes('我的笔记'))
    throw Error('Missing attribution');
}
