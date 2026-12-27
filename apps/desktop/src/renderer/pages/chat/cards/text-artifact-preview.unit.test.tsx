import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArtifactPreviewContent } from './artifact-cards.js';

function renderText(path: string, content: string) {
  const html = renderToStaticMarkup(
    <ArtifactPreviewContent
      preview={{ kind: 'text', content }}
      source={{ title: 'Report', messageId: 'message', offset: 0, path }}
      title="Report"
    />,
  );
  return parseHTML(html).document;
}

test('a linked spreadsheet uses the authorized text and renders only one inert page', () => {
  const doc = renderText(
    '/reports/Report.CSV',
    [
      'Code,Description,Weight',
      '001,<img src=invalid>,=1+1',
      '002,"A ""quoted"" note",',
      '003,https://example.com',
      ...Array.from({ length: 20 }, (_, i) => String(i) + ',item,42'),
      '099,last,10',
    ].join('\n'),
  );
  assert.equal(doc.querySelectorAll('tbody tr').length, 20);
  assert.equal(doc.querySelectorAll('th[scope="col"]').length, 4);
  assert.equal(doc.querySelector('th[scope="row"]')?.textContent, '2');
  assert.equal(doc.querySelector('td')?.textContent, '001');
  assert.equal(doc.querySelector('td:nth-child(3)')?.textContent, '<img src=invalid>');
  assert.equal(doc.querySelector('td:nth-child(4)')?.textContent, '=1+1');
  assert.equal(
    doc.querySelector('tbody tr:nth-child(2) td:nth-child(3)')?.textContent,
    'A "quoted" note',
  );
  assert.equal(doc.querySelectorAll('td em').length, 1);
  assert.equal(doc.querySelectorAll('td img, td a, td script').length, 0);
  assert.doesNotMatch(doc.querySelector('table')?.textContent ?? '', /last/);
});

test('ordinary text, broken quoting and oversized tables keep the original text intact', () => {
  for (const [path, content] of [
    ['notes.txt', 'a,b\n1,2'],
    ['broken.csv', 'a,b\n"1,2'],
    ['large.tsv', 'a\tb\n'.repeat(10_001)],
  ] as const) {
    const doc = renderText(path, content);
    assert.equal(doc.querySelector('table'), null);
    assert.equal(doc.querySelector('pre')?.textContent, content);
    assert.equal(Boolean(doc.querySelector('[role="status"]')), !path.endsWith('.txt'));
  }
});
