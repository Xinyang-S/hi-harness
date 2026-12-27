import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { initializeLanguage, t } from '../src/renderer/i18n/locale.js';
import { PartnerArchive } from '../src/renderer/pages/archive/partner-archive.js';
import { client } from '../src/renderer/host/chat-client.js';
import { DesktopToastLayer } from '../src/renderer/ui/result-toast.js';

async function verify(language) {
  localStorage.setItem('hh.desktop.language', language);
  initializeLanguage();
  const marker = '<!-- hh:communication-language --> Preferred communication language: French\n';
  let profile =
    marker +
    '# Notes\n\n<!-- hh-memory:start -->\n## Style\n\n- Short（[详情](<wiki/id.md>)）\n<!-- hh-memory:end -->';
  client.memory = async (file) => ({ file, text: file === 'user' ? profile : 'Persona' });
  client.saveMemory = async (file, text, expected) => {
    if (file !== 'user' || expected !== profile) throw Error('conflict');
    profile = marker + text;
    return { file, text: profile };
  };
  const root = createRoot(document.querySelector('#root'));
  const open = () =>
    act(async () => document.querySelectorAll('.archive-document button')[1].click());
  const editor = () => document.querySelector('dialog textarea');
  const click = async (key) => {
    const button = [...document.querySelectorAll('dialog button')].find(
      (b) => b.textContent.trim() === t(key),
    );
    if (!button || button.disabled) throw Error('Unavailable action ' + key);
    await act(async () => button.click());
  };
  const input = (value) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(
        editor(),
        value,
      );
      editor().dispatchEvent(new Event('input', { bubbles: true }));
    });
  try {
    await act(async () =>
      root.render(
        <>
          <PartnerArchive agent={{ name: 'Hi' }} initiallyManage={false} />
          <DesktopToastLayer />
        </>,
      ),
    );
    await open();
    if (
      editor().value !== '# Notes\n\n## Style\n\n- Short' ||
      editor().clientHeight < 150 ||
      document.activeElement !== editor() ||
      document.querySelectorAll('dialog textarea').length !== 1 ||
      document.querySelector('.archive-preference')
    )
      throw Error('Expected one focused Markdown editor');
    if (
      editor().getAttribute('aria-label') !== t('settings.memory.userTitle', { agent: 'Hi' }) ||
      !document
        .querySelector('.archive-discuss')
        .textContent.includes(t('desktop.chat.discussArchiveSection'))
    )
      throw Error('Missing localized controls');
    const custom = '# My style\n\n- Detailed';
    await input(custom);
    await click('settings.memory.save');
    if (profile !== marker + custom || editor()) throw Error('Save failed');
    await open();
    if (editor().value !== custom) throw Error('Saved Markdown missing');
    await input('My draft');
    profile = marker + 'Concurrent change';
    await click('settings.memory.save');
    await click('settings.memory.reloadLatest');
    if (editor().value !== 'My draft' || profile !== marker + 'Concurrent change')
      throw Error('Reload lost the draft or overwrote the file');
    await click('settings.memory.saveDraft');
    if (profile !== marker + 'My draft') throw Error('Draft replacement failed');
    await open();
    await click('desktop.action.cancel');

    // Merge a local change, a remote one and an overlap with the real profile editor.
    await open();
    await input('Title\n\nStyle\n\nReport');
    await click('settings.memory.save');
    await open();
    const local = 'Title edited\n\nStyle\n\nLocal report';
    const remote = 'Title\n\nNew style\n\nRemote report';
    await input(local);
    profile = marker + remote;
    await click('settings.memory.save');
    await click('settings.memory.reloadLatest');
    await click('settings.profileMerge.compare');
    const dialog = () => document.querySelector('.profile-merge-dialog');
    if (
      !dialog() ||
      dialog().textContent.includes('French') ||
      dialog().textContent.includes('hh-memory')
    )
      throw Error('Review should show only editable text');
    if (!dialog().querySelector('button[type="submit"]').disabled)
      throw Error('Unresolved overlapping edits cannot be applied');
    await click('settings.profileMerge.back');
    if (editor().value !== local || document.activeElement !== editor())
      throw Error('Cancel lost draft or focus');
    const review = async () => {
      await click('settings.profileMerge.compare');
      const changes = dialog().querySelectorAll('.profile-change');
      if (changes.length !== 3) throw Error('Expected three separate changes');
      await act(async () => changes[2].querySelectorAll('button')[1].click());
      await click('settings.profileMerge.apply');
    };
    await review();
    const merged = 'Title edited\n\nNew style\n\nRemote report';
    if (editor().value !== merged || profile !== marker + remote)
      throw Error('Merge should only update the draft');
    await click('settings.profileMerge.undo');
    if (editor().value !== local) throw Error('Undo lost original draft');
    await review();
    profile += '\nAnother edit';
    await click('settings.memory.save');
    await click('settings.memory.reloadLatest');
    await click('settings.profileMerge.compare');
    await click('settings.profileMerge.apply');
    if (editor().value !== merged + '\nAnother edit') throw Error('Second concurrent update lost');
    await click('settings.memory.save');
    if (profile !== marker + merged + '\nAnother edit')
      throw Error('Save lost text or hidden language');

    // Two valid versions can combine into an invalid document.
    await open();
    await input('x'.repeat(4050) + '\n\nNew style\n\nRemote report\nAnother edit');
    profile = marker + merged + '\n' + 'y'.repeat(4050);
    await click('settings.memory.save');
    await click('settings.memory.reloadLatest');
    await click('settings.profileMerge.compare');
    if (
      !dialog().querySelector('button[type="submit"]').disabled ||
      !dialog().querySelector('[role="alert"]')
    )
      throw Error('Oversized draft must stay in preview');
    await click('settings.profileMerge.back');
    await click('desktop.action.cancel');
  } finally {
    await act(async () => root.unmount());
  }
}
window.IS_REACT_ACT_ENVIRONMENT = true;
for (const language of ['zh-CN', 'en']) await verify(language);
document.documentElement.dataset.verification = 'passed';
