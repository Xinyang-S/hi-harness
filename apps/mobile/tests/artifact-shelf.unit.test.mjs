import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import {
  archiveBytes,
  filterArtifacts,
  maxBytes,
  maxFiles,
  prepareArchive,
} from '../dist/features/artifacts/artifact-shelf.js';

const docs = [
  {
    id: 'one',
    title: '../../合同.md',
    type: 'doc',
    tags: ['Private'],
    summary: 'For Joe',
    path: 'not-a-path',
  },
  { id: 'two', title: '../../合同.md', type: 'doc', subtype: '../../exe', url: 'not-a-url' },
  { id: 'three', title: 'CON', type: 'audio' },
  { id: 'four', title: 'photo.PNG', type: 'image' },
  { id: 'five', title: 'report.html', type: 'doc' },
];
const privateText = '中文 🚀\r\nNext';
const previews = {
  one: { kind: 'markdown', content: privateText },
  two: { kind: 'text', content: 'Line 2' },
  three: { kind: 'audio', mimeType: 'audio/wav', base64: 'AQID' },
  four: { kind: 'image', mimeType: 'image/png', base64: 'AAH+/w==' },
  five: { kind: 'html', content: '<h1>Example</h1>' },
};
const read = async (id) => previews[id];
const current = () => true;

test('search combines title, type, summary and tags without using paths or links', () => {
  assert.deepEqual(filterArtifacts(docs, 'PRIVATE joe 合同'), [docs[0]]);
  assert.deepEqual(filterArtifacts(docs, 'audio'), [docs[2]]);
  assert.deepEqual(filterArtifacts(docs, 'not-a'), []);
  assert.equal(filterArtifacts(docs, ' '), docs);
});

test('the ZIP contains only reviewed preview bytes in selection order, with safe unique names', async () => {
  const requested = [];
  const { archive } = await prepareArchive(
    docs,
    async (id) => {
      requested.push(id);
      return read(id);
    },
    current,
  );
  assert.deepEqual(
    requested,
    docs.map((d) => d.id),
  );
  const entries = unzipSync(archiveBytes(archive));
  assert.deepEqual(Object.keys(entries), [
    '01-合同.md',
    '02-合同.txt',
    '03-CON.wav',
    '04-photo.png',
    '05-report.txt',
  ]);
  assert.equal(strFromU8(entries['01-合同.md']), privateText);
  assert.equal(strFromU8(entries['02-合同.txt']), 'Line 2');
  assert.deepEqual([...entries['03-CON.wav']], [1, 2, 3]);
  assert.deepEqual([...entries['04-photo.png']], [0, 1, 254, 255]);
  assert.equal(strFromU8(entries['05-report.txt']), previews.five.content);
  assert.equal(
    archive.total,
    Object.values(entries).reduce((n, file) => n + file.length, 0),
  );
  const pair = await prepareArchive([docs[0], docs[1]], async () => previews.one, current);
  assert.deepEqual(Object.keys(unzipSync(archiveBytes(pair.archive))), [
    '01-合同.md',
    '02-合同.md',
  ]);
});

test('links, unsupported formats, missing files and errors stop the entire selection', async () => {
  for (const [error, data] of [
    ['unsupported', { kind: 'link', url: 'https://example.com/' }],
    ['unsupported', { kind: 'image', mimeType: 'image/svg+xml', base64: 'AQID' }],
    ['unsupported', { kind: 'image', mimeType: 'audio/wav', base64: 'AQID' }],
    ['unavailable', { kind: 'unavailable', reason: 'private server path' }],
    ['failed', { kind: 'image', mimeType: 'image/png', base64: 'not valid' }],
    ['failed', null],
  ]) {
    const ids = [];
    const result = await prepareArchive(
      docs,
      async (id) => {
        ids.push(id);
        if (id === 'one') return previews.one;
        if (!data) throw Error('server error');
        return data;
      },
      current,
    );
    assert.deepEqual(result, { error, title: docs[1].title });
    assert.deepEqual(ids, ['one', 'two']);
  }
});

test('limits count decoded bytes, including UTF-8 and exact binary padding', async () => {
  const input = docs.slice(0, 2);
  const boundary = Buffer.alloc(4, 3).toString('base64');
  for (const extra of [0, 1]) {
    const result = await prepareArchive(
      input,
      async (id) =>
        id === 'one'
          ? { kind: 'text', content: '界' + 'a'.repeat(maxBytes - 7 + extra) }
          : { kind: 'image', mimeType: 'image/png', base64: boundary },
      current,
    );
    if (extra === 0) assert.equal(result.archive.total, maxBytes);
    else assert.equal(result.error, 'size');
  }
  const large = await prepareArchive(
    [docs[0]],
    async () => ({ kind: 'text', content: '文'.repeat(Math.ceil(maxBytes / 3)) }),
    current,
  );
  assert.equal(large.error, 'size');
  for (const items of [
    [],
    [docs[0], docs[0]],
    Array.from({ length: maxFiles + 1 }, (_, id) => ({ id: String(id) })),
  ]) {
    assert.equal(
      (await prepareArchive(items, async () => assert.fail(), current)).error,
      'changed',
    );
  }
});

test('cancel, close or a changed identity invalidates in-flight reads before the next item', async () => {
  let valid = true;
  let count = 0;
  const result = await prepareArchive(
    docs,
    async (id) => {
      count++;
      valid = false;
      return read(id);
    },
    () => valid,
  );
  assert.equal(result, null);
  assert.equal(count, 1);
  assert.equal(
    await prepareArchive(
      docs,
      async () => assert.fail(),
      () => false,
    ),
    null,
  );
});

test('native sharing checks scope after availability and cleans up only its own file', async () => {
  const imports = {
    'expo-file-system': 'export const File=globalThis.archiveTest.File,Paths={cache:"cache"}',
    'expo-sharing':
      'export const shareAsync=globalThis.archiveTest.share,isAvailableAsync=globalThis.archiveTest.available',
  };
  const calls = [];
  let valid = true;
  let outcome = 'success';
  globalThis.archiveTest = {
    File: class {
      constructor(path, name) {
        assert.equal(path, 'cache');
        assert.match(name, /^artifacts-.*\.zip$/);
        this.uri = 'uri';
      }
      create({ overwrite }) {
        assert.equal(overwrite, false);
        if (outcome === 'collision') throw Error('exists');
        calls.push('create');
        this.exists = true;
      }
      write(bytes) {
        calls.push('write');
        assert.equal(Object.keys(unzipSync(bytes)).length, 1);
        if (outcome === 'disk') throw Error('disk');
      }
      delete() {
        calls.push('delete');
      }
    },
    async share(uri, options) {
      assert.equal(uri, 'uri');
      assert.equal(options.mimeType, 'application/zip');
      calls.push('share');
      if (outcome === 'denied') throw Error('denied');
    },
    async available() {
      if (outcome === 'switched') valid = false;
      return outcome !== 'unavailable';
    },
  };
  const hooks = registerHooks({
    resolve(id, context, next) {
      if (Object.hasOwn(imports, id))
        return {
          url: 'data:text/javascript,' + encodeURIComponent(imports[id]),
          shortCircuit: true,
        };
      return next(id === './artifact-shelf' ? id + '.js' : id, context);
    },
  });
  try {
    const { shareArchive } = await import('../dist/features/artifacts/share-archive.js');
    const { archive } = await prepareArchive([docs[0]], read, current);
    for (const [testOutcome, expected] of [
      ['success', ['create', 'write', 'share', 'delete']],
      ['denied', ['create', 'write', 'share', 'delete']],
      ['disk', ['create', 'write', 'delete']],
      ['collision', []],
      ['unavailable', []],
      ['switched', []],
    ]) {
      outcome = testOutcome;
      valid = true;
      calls.length = 0;
      const share = shareArchive(archive, 'Review', () => valid);
      if (['success', 'switched'].includes(outcome)) await share;
      else await assert.rejects(share);
      assert.deepEqual(calls, expected);
    }
  } finally {
    hooks.deregister();
    delete globalThis.archiveTest;
  }
});
