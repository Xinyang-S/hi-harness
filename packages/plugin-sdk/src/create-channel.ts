// The host discovers these read-only operations after the user connects the channel.
export function channelProject(id: string, version: string) {
  const entry = `import { notes } from './notes.js';

const textField = (key) => ({
  type: 'object',
  additionalProperties: false,
  required: [key],
  properties: { [key]: { type: 'string', minLength: 1, maxLength: 120 } },
});

function argument(input, key) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== 1 || !Object.hasOwn(input, key) ||
      typeof input[key] !== 'string' || !input[key].trim() || input[key].length > 120) {
    throw new Error('Expected a short ' + key);
  }
  return input[key].trim();
}

export default {
  manifest: {
    id: '${id}',
    name: '${id}',
    description: 'Find and read sample release notes.',
    kind: 'channel',
    version: '${version}',
    contractVersion: 1,
    implementation: 'experimental',
    capabilities: [],
  },
  presentation: {
    name: '${id}',
    description: 'Read a small offline collection of release notes.',
    summary: 'Sample release notes',
    logo: '',
    sources: [],
    abilities: ['Search release notes', 'Read a note by ID'],
    permissions: [],
  },
  tools: [
    {
      name: 'find_notes',
      description: 'Search sample release notes for a phrase. Returns up to ten IDs and titles.',
      inputSchema: textField('query'),
    },
    {
      name: 'read_note',
      description: 'Read one sample release note by an ID from find_notes.',
      inputSchema: textField('id'),
    },
  ],
  async create({ signal }) {
    let connected = false;
    return {
      capabilities: () => ({ ingress: [], outbound: false, resumable: false }),
      async start() {
        signal.throwIfAborted();
        connected = true;
      },
      async stop() { connected = false; },
      async deliver() { throw new Error('Read-only channel'); },
      async invokeTool(name, input) {
        signal.throwIfAborted();
        if (!connected) throw new Error('Connect the channel first');
        if (name === 'find_notes') {
          const query = argument(input, 'query').toLowerCase();
          return {
            items: notes.filter(({ title, text }) =>
              (title + ' ' + text).toLowerCase().includes(query)
            ).slice(0, 10).map(({ id, title }) => ({ id, title })),
          };
        }
        if (name === 'read_note') {
          const id = argument(input, 'id');
          const note = notes.find((item) => item.id === id);
          return { note: note ? { ...note } : null };
        }
        throw new Error('Unknown operation');
      },
    };
  },
};
`;

  return {
    files: ['index.js', 'notes.js'],
    scripts: { test: 'node --test' },
    definition: { permissions: ['channel:register'] },
    contents: { 'index.js': entry, 'notes.js': notes, 'plugin.test.js': test },
    guide,
  };
}

const notes = `// Replace these public examples with your own data source. Everything here ships in the package.
export const notes = [
  { id: 'friday', title: 'Friday release', text: 'Add offline search to the library.' },
  { id: 'monday', title: 'Monday release', text: 'Make table headers accessible.' },
];
`;

const test = `import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import plugin from './index.js';

test('channel metadata matches the installed package', async () => {
  const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, plugin.manifest.version);
  assert.equal(pkg.hhPlugin.kind, plugin.manifest.kind);
  assert.deepEqual(pkg.hhPlugin.permissions, ['channel:register']);
});

test('read operations respect the lifetime of each connection', async () => {
  const first = new AbortController();
  const second = new AbortController();
  const a = await plugin.create({ signal: first.signal });
  const b = await plugin.create({ signal: second.signal });
  const search = (adapter) => adapter.invokeTool('find_notes', { query: 'OFFLINE' });
  await assert.rejects(search(a), /Connect/);
  await a.start({ connectionId: 'one' });
  await b.start({ connectionId: 'two' });
  const result = await search(a);
  assert.deepEqual(result.items, [{ id: 'friday', title: 'Friday release' }]);
  const { note } = await a.invokeTool('read_note', { id: result.items[0].id });
  assert.match(note.text, /offline search/);
  assert.equal((await a.invokeTool('read_note', { id: 'unknown' })).note, null);
  await assert.rejects(a.invokeTool('find_notes', { query: ' ' }), /Expected/);
  await assert.rejects(a.invokeTool('read_note', { id: 'friday', extra: true }), /Expected/);
  await assert.rejects(a.invokeTool('write_note', {}), /Unknown/);
  await assert.rejects(a.deliver({}), /Read-only/);
  await a.stop('one');
  await assert.rejects(search(a), /Connect/);
  assert.deepEqual(await search(b), result);
  second.abort();
  await assert.rejects(search(b), { name: 'AbortError' });
  await b.stop('two');
});
`;

const guide = `This read-only channel searches a fictional release notebook. Use Node.js 22.19 or later.

1. Run \`npm test\` and \`hh plugin validate .\` offline.
2. Use \`npm pack --ignore-scripts\` and validate the archive with \`hh plugin validate <filename.tgz>\`.
3. From a hi harness checkout run \`pnpm dev --local-plugin /absolute/path/to/this/project\` on macOS or \`pnpm desktop:windows:dev --local-plugin D:/projects/channel\` on Windows. Substitute the actual project path. Enable the plugin in Settings.
4. In **Settings → Connections → Add connection**, choose this channel and connect it.
5. Ask the assistant to find the release about offline search and read the matching note.
   The host lists the channel's tools through \`connections_discover\` and calls them with \`connections_execute\`.
   Disconnect when finished.

The package requests only \`channel:register\`. The example makes no network requests and cannot deliver messages.
All files in the archive are shared with recipients. Keep private data and credentials out of the package.
Replace the sample lookup in \`index.js\` with an authorized source, pass the connection's AbortSignal to requests,
and update the tests when you change the sample data. Keep the manifest and package versions in sync.
`;
