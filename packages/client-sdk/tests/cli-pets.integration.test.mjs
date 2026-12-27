import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, truncate } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { petZipMaxBytes } from '@hi-harness/contracts';
import { petCommand } from '../dist/cli-pets.js';
import { readPetZip } from '../dist/cli-pet-archive.js';

test('pet commands reject incomplete reviews and unrelated arguments before connecting', async () => {
  for (const [command, ...args] of [
    ['list', 'extra'],
    ['inspect', 'not.zip', 'extra'],
    ['inspect', 'not-an-archive.tgz'],
    ['import', 'file.zip'],
    ['import', 'file.zip', '--review', 'fake'],
    ['import', 'file.zip', '--review', 'cat.' + '0'.repeat(64) + '.' + '1'.repeat(64), 'duplicate'],
    ['export', 'pet', 'existing.txt'],
    ['export', 'a/b', 'out.zip'],
    ['remove', 'pet'],
  ])
    await assert.rejects(
      petCommand(command, args, { baseUrl: 'not a URL', token: 'test' }),
      /Invalid pet command/,
    );
});

test('pet ZIP selection refuses empty files, invalid content and archives over 20 MiB', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hh-pet-files-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'pet.zip');
  await writeFile(file, '');
  await assert.rejects(readPetZip(file), /20 MiB/);
  await writeFile(file, 'other data');
  await assert.rejects(readPetZip(file), /Expected a Pet ZIP/);
  await truncate(file, petZipMaxBytes + 1);
  await assert.rejects(readPetZip(file), /20 MiB/);
});

test('an export requests the listed digest and refuses redirects and non-ZIP responses', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hh-pet-download-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const contentDigest = '1'.repeat(64);
  const item = { id: 'demo', status: 'available', contentDigest };
  const requests = [];
  let redirect = true;
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/status') {
      res.end(
        JSON.stringify({ scope: { tenantId: 'local', accountId: 'me', agentId: 'selected' } }),
      );
      return;
    }
    if (req.url === '/v1/pets?petApiVersion=1') {
      res.end(JSON.stringify({ items: [item] }));
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push([req.url, req.headers['x-agent-id'], Buffer.concat(chunks).toString('utf8')]);
    if (redirect && req.url !== '/elsewhere') {
      res.writeHead(307, { Location: '/elsewhere' });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/zip' });
    res.end('invalid');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const connection = { baseUrl: 'http://127.0.0.1:' + server.address().port, token: 'test' };
  const dest = join(root, 'target.zip');
  const run = () => petCommand('export', ['demo', dest], connection);
  await assert.rejects(run());
  redirect = false;
  await assert.rejects(run(), /Invalid Pet ZIP response/);
  await assert.rejects(readFile(dest), { code: 'ENOENT' });
  const expected = ['/v1/pets/archive/demo/export', 'selected', JSON.stringify({ contentDigest })];
  assert.deepEqual(requests, [expected, expected]);
});
