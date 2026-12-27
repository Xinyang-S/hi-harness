import { useState } from 'react';
import { artifactsByMessage } from '../src/renderer/pages/chat/cards/artifact-cards.js';
import { OutputBrowser } from '../src/renderer/pages/chat/cards/output-browser.js';

const firstMessage = { id: 'reply', role: 'assistant', text: 'Ready', runId: 'first' };
const samples = Array.from({ length: 23 }, (_, index) => ({
  id: 'item-' + index,
  title: index < 2 ? 'Weekly report' : 'Delivery ' + index,
  runId: index === 0 ? 'first' : 'missing-' + index,
  type: 'document',
  subtype: index % 2 ? 'md' : 'txt',
  createdAt: new Date(Date.UTC(2026, 3, index + 1)).toISOString(),
  path: '/hidden/' + index,
  summary: index === 0 ? 'Monday' : index === 1 ? 'Tuesday' : 'Next',
}));

export function OutputBrowserAcceptance() {
  const [messages, setMessages] = useState([firstMessage]);
  const [actions, setActions] = useState([]);
  return (
    <>
      <button data-unload onClick={() => setMessages([])}>
        Unload
      </button>
      <div className="chat-composer-actions">
        <OutputBrowser
          conversationId="current"
          artifacts={samples}
          messages={messages}
          cards={artifactsByMessage(messages, samples)}
          preview={(item) =>
            setActions((rows) => [...rows, 'path' in item ? 'unexpected' : item.id])
          }
          jump={(id) => setActions((rows) => [...rows, id])}
        />
      </div>
      <output>{actions.join(',')}</output>
    </>
  );
}

export async function verifyOutputBrowser(waitFor, changeLanguage) {
  const find = (selector) => document.querySelector(selector);
  const click = async (selector) => (await waitFor(() => find(selector))).click();
  const open = '.chat-output-launcher';
  const count = () => document.querySelectorAll('.chat-output-preview').length;
  await click(open);
  await waitFor(() => count() === 20);
  await click('.chat-output-list .pill');
  await waitFor(() => count() === 23);
  const input = find('.chat-output-browser input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'WeekLY');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await waitFor(() => count() === 2);
  await changeLanguage('en');
  if (
    input.value !== 'WeekLY' ||
    find('output').textContent ||
    find('.chat-output-list').textContent.includes('/hidden/')
  )
    throw Error('Unexpected preview or reset');
  await click('.chat-output-tools [aria-pressed]');
  await waitFor(() => count() === 1);
  await click('.chat-output-jump');
  await waitFor(() => find('output').textContent === 'reply');
  await click(open);
  await click('.chat-output-tools [aria-pressed]');
  await waitFor(() => count() === 2);
  await click('[data-unload]');
  await waitFor(() => !find('.chat-output-jump'));
  if (!find('.chat-output-preview').textContent.includes('Tuesday')) throw Error('Incorrect order');
  await click('.chat-output-preview');
  await waitFor(() => find('output').textContent === 'reply,item-1');
}
