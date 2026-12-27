import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownView } from '../dist/ui/primitives/MarkdownView.js';

const render = (body) =>
  renderToStaticMarkup(createElement(MarkdownView, { source: '|Name|Done|\n|---|---|\n' + body }));
test('retain the source table and offer comparisons only for plain numeric data', () => {
  const result = render('|First|1|\n|Second|2|');
  assert.match(result, /<table>/);
  assert.match(result, /<td>Second<\/td>/);
  assert.match(result, /aria-expanded="false"/);
  assert.doesNotMatch(result, /table-comparison-track/);
  for (const value of ['[2](https://example.org/)', '**2**', '2%', '1,000', '']) {
    assert.doesNotMatch(render('|First|1|\n|Second|' + value + '|'), /table-comparison/);
  }
  assert.doesNotMatch(render('|[A](https://example.org/)|1|\n|B|2|'), /table-comparison/);
});
