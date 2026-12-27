import test from 'node:test';
import assert from 'node:assert/strict';
import {
  notePreview,
  parseMarkdownDocument,
  parseNoteBody,
  tokenizeInline,
  sameBlock,
} from '../dist/ui/markdown.js';

const noteTokens = (doc, text) => tokenizeInline(text, doc.links, doc.notes);
const numbers = (doc) => Array.from(doc.notes.values(), (n) => [n.label, n.number]);

test('the note index shows bounded readable text rather than Markdown destinations', () => {
  assert.equal(
    notePreview('**Bold** [a label](https://example.org/private)\ncontinued\n\nNext paragraph'),
    'Bold a label continued',
  );
  assert.ok(notePreview('x'.repeat(5000)).length <= 384);
});

test('numbers unique notes by first use across headings, lists, tables and block quotes', () => {
  const source = [
    '# Status[^b]',
    '',
    '- **Ready[^A]**',
    '',
    '> Check[^来源]',
    '',
    '|Item|Cost|',
    '|---|---|',
    '|A|42[^price]|',
    '',
    'Summary[^a][^b]',
    '',
    '[^a]: Alpha',
    '[^来源]: 中文链接',
    '[^price]: Price',
    '[^b]: Beta',
  ].join('\r\n');
  const doc = parseMarkdownDocument(source);
  assert.deepEqual(numbers(doc), [
    ['b', 1],
    ['a', 2],
    ['来源', 3],
    ['price', 4],
  ]);
  assert.deepEqual(
    noteTokens(doc, '[^A][^b][^a]').map((t) => t.note.number),
    [2, 1, 2],
  );
  assert.equal(noteTokens(doc, '**链接[^来源]**')[0].children[1].note.number, 3);
  assert.equal(doc.blocks.length, 5);
});
test('keeps indented continuations, multiple paragraphs and code inside a note', () => {
  const source = [
    'A[^long]',
    '',
    '[^long]: First line',
    '    continued',
    '',
    '    Another **paragraph**.',
    '',
    '    ```js',
    '    const x = "[^nested]";',
    '    ```',
    '',
    'Outside',
  ].join('\n');
  const doc = parseMarkdownDocument(source);
  const note = doc.notes.get('long');
  const body = parseNoteBody(note.body, doc.links);
  assert.equal(body.blocks[0].text, 'First line\ncontinued');
  assert.equal(body.blocks[1].text, 'Another **paragraph**.');
  assert.deepEqual(body.blocks[2], {
    type: 'code',
    language: 'js',
    code: 'const x = "[^nested]";',
  });
  assert.equal(doc.blocks.at(-1).text, 'Outside');
  assert.equal(doc.notes.size, 1);
});
test('leaves escaped references, code spans, fenced examples and literal link labels alone', () => {
  const source = [
    '`[^code]` and \\[^escape] [keep[^link]](https://example.org) real[^real]',
    '',
    '~~~md',
    '[^code]: Example',
    '~~~',
    '',
    '    [^escape]: Indented',
    '',
    '[^real]: Real',
    '[^code]: Unused',
    '[^link]: Not a nested button',
  ].join('\n');
  const doc = parseMarkdownDocument(source);
  const tokens = noteTokens(doc, doc.blocks[0].text);
  assert.equal(tokens[0].kind, 'code');
  assert.equal(tokens[0].value, '[^code]');
  assert.equal(tokens.filter((t) => t.kind === 'footnote').length, 1);
  assert.equal(tokens.find((t) => t.kind === 'link').url, 'https://example.org');
  assert.equal(doc.notes.get('real').number, 1);
  assert.equal(doc.notes.has('escape'), false);
  assert.equal(doc.notes.get('code').body, 'Unused');
  assert.equal(doc.blocks[1].code, '[^code]: Example');
});
test('a streamed marker stays literal until its definition has text', () => {
  const start = 'Earlier paragraph.\n\nRead[^source]';
  const first = parseMarkdownDocument(start);
  for (const suffix of ['', '\n\n[^sou', '\n\n[^source]', '\n\n[^source]:', '\n\n[^source]:  \n']) {
    const doc = parseMarkdownDocument(start + suffix);
    assert.equal(doc.notes, undefined);
    assert.equal(
      noteTokens(doc, doc.blocks[1].text).some((t) => t.kind === 'footnote'),
      false,
    );
    assert.equal(sameBlock(first.blocks[0], doc.blocks[0]), true);
  }
  const doc = parseMarkdownDocument(start + '\n\n[^source]: Note');
  assert.equal(noteTokens(doc, doc.blocks[1].text).at(-1).note.body, 'Note');
  assert.equal(sameBlock(first.blocks[0], doc.blocks[0]), true);
  assert.equal(parseMarkdownDocument('[^source]').notes, undefined);
});
test('the first definition wins and reply-local reference links retain the normal policy', () => {
  const source =
    'See[^a].\n\n[^a]: [site][docs] and [file](folder/report.md) and [bad](javascript:alert)\n\n[^A]: Different\n\n[docs]: https://example.org';
  const doc = parseMarkdownDocument(source);
  assert.equal(doc.notes.size, 1);
  const body = parseNoteBody(doc.notes.get('a').body, doc.links);
  const tokens = tokenizeInline(body.blocks[0].text, body.links);
  assert.equal(tokens.filter((t) => t.kind === 'link').length, 1);
  assert.equal(tokens[0].url, 'https://example.org');
  assert.equal(tokens.find((t) => t.kind === 'file').path, 'folder/report.md');
  assert.ok(tokens.some((t) => t.kind === 'text' && t.value === 'bad'));
  assert.equal(noteTokens(doc, '[^a](https://example.org)')[0].kind, 'link');
  assert.equal(noteTokens(doc, '[^missing]')[0].value, '[^missing]');
  assert.equal(parseMarkdownDocument('Other[^a]').notes, undefined);
});
test('accepts many repeated references without numbering duplicates or treating IDs as object properties', () => {
  const repeated = '[^__proto__]'.repeat(500);
  const doc = parseMarkdownDocument(repeated + '\n\n[^__proto__]: short');
  assert.equal(doc.notes.size, 1);
  const tokens = noteTokens(doc, repeated);
  assert.equal(tokens.length, 500);
  assert.ok(tokens.every((t) => t.note === doc.notes.get('__proto__')));
});
