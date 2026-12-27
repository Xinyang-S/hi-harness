import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownView } from '../dist/ui/primitives/MarkdownView.js';

const render = (source) => renderToStaticMarkup(createElement(MarkdownView, { source }));
const source = [
  'Intro',
  '# Plan',
  'A[^x]',
  '',
  '### Next',
  '~~~md',
  '# Example',
  '~~~',
  '',
  '> ## Quoted',
  '',
  '## Next',
  'Notes',
  '',
  '[^x]: Confirmed',
].join('\n');
test('web contents isolate each message and preserve real headings, code, quotations and footnotes', () => {
  const html = render(source);
  assert.equal(html.match(/class="reply-section"/g)?.length, 3);
  assert.equal(html.match(/<button [^>]*aria-controls=/g)?.length, 3);
  assert.match(html, /<summary[^>]*><h3>Next<\/h3><\/summary>/);
  assert.match(html, /# Example/);
  assert.match(html, /<h2>Quoted<\/h2>/);
  assert.match(html, /<\/details>\s*<section data-footnotes/);
  assert.match(html, /Confirmed/);
});
test('duplicate titles in separate replies have distinct jump targets', () => {
  const html = renderToStaticMarkup(
    createElement(
      'div',
      null,
      createElement(MarkdownView, { source }),
      createElement(MarkdownView, { source }),
    ),
  );
  const ids = Array.from(html.matchAll(/aria-controls="([^"]+)"/g), ([, id]) => id);
  assert.equal(new Set(ids).size, 6);
  for (const id of ids) assert.ok(html.includes('id="' + id + '"'));
});
test('headings stay literal and short messages do not gain controls', () => {
  assert.doesNotMatch(render('## One\n\n## Two'), /reply-section|reply-contents/);
  const html = render('# <script>alert(1)</script>\n\n## **Two**\n\n### Three');
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});
