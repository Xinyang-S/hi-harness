import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { initializeLanguage } from '../../i18n/locale.js';
import { SkillImportDetails, hasSkillChanges, type SkillImport } from './skill-import-details.js';

test('review exposes omitted files, preserves literal text and explains effective source and state', () => {
  let language = 'en';
  Object.defineProperties(globalThis, {
    window: { value: { localStorage: { getItem: () => language } }, configurable: true },
    document: { value: { documentElement: { lang: '' } }, configurable: true },
  });
  try {
    initializeLanguage();
    const pending: SkillImport = {
      pkg: { files: [{ path: 'SKILL.md', text: '<strong>incoming</strong>' }] },
      skipped: 2,
      review: {
        name: 'example',
        description: 'test',
        revision: 'example',
        replaces: true,
        disabled: true,
        previous: 'old skill text',
        currentSource: 'workspace',
        changes: { added: [], changed: ['SKILL.md'], removed: ['old/guide.md'], unchanged: [] },
      },
    };
    const render = () =>
      renderToStaticMarkup(<SkillImportDetails pending={pending} sourceLabel={() => 'Company'} />);
    assert.equal(hasSkillChanges(pending.review), true);
    const markup = render();
    assert.match(markup, /old skill text/);
    assert.match(markup, /&lt;strong&gt;incoming/);
    assert.match(markup, /Skipped hidden, binary or non-UTF-8 files \(2\)/);
    assert.match(markup, /stay disabled/);
    assert.match(markup, /Files to remove/);
    assert.match(markup, /old\/guide.md/);
    pending.review.currentSource = 'builtin';
    assert.match(render(), /built-in skill/);
    assert.doesNotMatch(render(), /stay disabled/);
    pending.review.currentSource = 'company';
    assert.match(render(), /skill from Company/);
    pending.review.changes = { added: [], changed: [], removed: [], unchanged: ['SKILL.md'] };
    assert.equal(hasSkillChanges(pending.review), false);
    language = 'zh-CN';
    initializeLanguage();
    assert.match(render(), /无需替换/);
    assert.match(render(), /来自「Company」/);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  }
});
