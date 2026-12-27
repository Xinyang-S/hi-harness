import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from '../dist/runtime.js';
import { artifactMatches, preparePreview, sourcePage } from '../dist/artifact-preview.js';

const first = {
  id: 'draft',
  title: 'Notes',
  summary: 'Release plan',
  tags: ['Internal'],
  type: 'doc',
  subtype: 'md',
  path: 'not-a-file',
};
const second = {
  id: 'final',
  title: 'Notes',
  summary: 'Budget plan',
  type: 'doc',
  url: 'https://example.org/',
};

test('search uses visible metadata and tags, preserving separate IDs for duplicate names', () => {
  assert.deepEqual(artifactMatches([first, second], 'NOTES  plan'), [first, second]);
  assert.deepEqual(artifactMatches([first, second], 'internal MD'), [first]);
  assert.deepEqual(artifactMatches([first, second], 'example.org'), []);
  assert.deepEqual(artifactMatches([first, second], 'not-a-file'), []);
});

test('reading a specific artifact stays on the selected agent and conversation', async () => {
  const reads = [];
  const api = runtime(
    {
      forAgent: (agent) => ({
        request: async (path, method = 'GET') => {
          reads.push({ agent, path, method });
          if (path.endsWith('/preview')) return { kind: 'text', content: 'reviewed' };
          return { conversationId: 'review', artifacts: [first, second] };
        },
      }),
    },
    'writer',
  );
  const chat = await api.snapshot('review');
  assert.equal(reads.length, 1);
  const selected = chat.artifacts[1];
  assert.deepEqual(await api.previewArtifact(chat.conversationId, selected.id), {
    kind: 'text',
    content: 'reviewed',
  });
  assert.deepEqual(reads[1], {
    agent: 'writer',
    path: '/v1/conversations/review/artifacts/final/preview',
    method: 'GET',
  });
});

test('retain complete source bytes and choose inert HTML filenames', async () => {
  const content = '<script>example</script>\r\n标题 🚀';
  for (const kind of ['text', 'markdown', 'html']) {
    const file = preparePreview('../../报告.html', { kind, content });
    assert.equal(file.kind, 'file');
    assert.equal(file.format, kind);
    assert.equal(file.blob.type, 'text/plain;charset=utf-8');
    assert.equal(await file.blob.text(), content);
    assert.equal(file.filename, kind === 'markdown' ? '报告.md' : '报告.txt');
  }
});

test('source pages preserve CRLF, surrogate pairs and the tail of a long artifact', () => {
  const width = 12 * 1024;
  const source = 'a'.repeat(width - 1) + '🚀' + 'b'.repeat(width - 2) + '\r\n最后';
  const parts = Array.from(
    { length: sourcePage(source, 0).pages },
    (_, page) => sourcePage(source, page).text,
  );
  assert.ok(parts.every((s) => s.isWellFormed() && !s.endsWith('\r') && !s.startsWith('\n')));
  assert.equal(parts.join(''), source);
  assert.equal(sourcePage(source, 100).text, parts.at(-1));
  assert.equal(sourcePage('', 0).pages, 1);
});

test('only the host response supplies media bytes and supported external destinations', async () => {
  const image = preparePreview('picture.exe', {
    kind: 'image',
    mimeType: 'image/png',
    base64: 'AAH+/w==',
  });
  assert.equal(image.filename, 'picture exe.png');
  assert.deepEqual([...new Uint8Array(await image.blob.arrayBuffer())], [0, 1, 254, 255]);
  const sound = preparePreview('CON', { kind: 'audio', mimeType: 'audio/wav', base64: 'AQID' });
  assert.equal(sound.filename, 'artifact.wav');
  for (const item of [
    { kind: 'image', mimeType: 'image/svg+xml', base64: 'AQID' },
    { kind: 'image', mimeType: 'image/png', base64: '!' },
    { kind: 'image', mimeType: 'text/html', base64: 'AQID' },
    { kind: 'audio', mimeType: 'image/png', base64: 'AQID' },
    ...[
      'file:///a',
      'data:text/plain,ok',
      'https://a@example.org/',
      '//example.org',
      'https://example.org\\more',
    ].map((url) => ({ kind: 'link', url })),
  ])
    assert.equal(preparePreview('file', item).kind, 'unavailable');
  assert.deepEqual(preparePreview('file', { kind: 'link', url: 'https://example.org/news' }), {
    kind: 'link',
    href: 'https://example.org/news',
  });
  assert.deepEqual(
    preparePreview('file', {
      kind: 'unavailable',
      reason: 'private path',
      reasonCode: 'too_large',
    }),
    { kind: 'unavailable', tooLarge: true },
  );
});
