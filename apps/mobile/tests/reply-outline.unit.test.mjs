import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMarkdownDocument, replyOutline, tokenizeInline } from '../dist/ui/markdown.js';

test('outlines respect parsed boundaries, skip quoted and fenced headings, and preserve deferred references', () => {
  const doc = parseMarkdownDocument(
    [
      'Introduction',
      '',
      '# **Plan**',
      '',
      'Body [see][details].',
      '',
      '~~~md',
      '# Example',
      '~~~',
      '',
      '> ## Quoted',
      '',
      '### [Tools][details]',
      '',
      'Code follows.',
      '',
      'Results',
      '-------',
      '',
      'End.',
      '',
      '[details]: https://example.org/info',
    ].join('\n'),
  );
  const sections = replyOutline(doc.blocks, doc.links);
  assert.deepEqual(
    sections.map((section) => section.label),
    ['Plan', 'Tools', 'Results'],
  );
  assert.deepEqual(
    sections.map((section) => section.depth),
    [0, 1, 1],
  );
  const current = sections[0];
  const reader = parseMarkdownDocument({
    ...doc,
    blocks: doc.blocks.slice(current.index, current.end),
  });
  assert.equal(reader.links, doc.links);
  assert.deepEqual(
    reader.blocks.map((block) => block.type),
    ['heading', 'paragraph', 'code', 'blockquote', 'heading', 'paragraph', 'heading', 'paragraph'],
  );
  assert.equal(
    tokenizeInline(reader.blocks[1].text, reader.links)[1].url,
    'https://example.org/info',
  );
  assert.equal(doc.blocks[0].text, 'Introduction');
});
test('streamed partial and duplicate titles get their own ranges without changing the original document', () => {
  const original = '# Title\n\nText\n\n## Same\n\nA';
  const before = parseMarkdownDocument(original);
  assert.deepEqual(replyOutline(before.blocks, before.links), []);
  const after = parseMarkdownDocument(original + '\n\n## Same\n\nB');
  const sections = replyOutline(after.blocks, after.links);
  assert.deepEqual(
    sections.map((section) => [section.index, section.end]),
    [
      [0, 6],
      [2, 4],
      [4, 6],
    ],
  );
  assert.equal(before.blocks.length, 4);
});
