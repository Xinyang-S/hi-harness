import assert from 'node:assert/strict';
import test from 'node:test';
import { AcpClient, AcpTransportError } from '../dist/driver-acp.js';

const peer = `
  const { closeSync, writeSync } = require('node:fs');
  const { createInterface } = require('node:readline');
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method } = JSON.parse(line);
    const reply = (result) => writeSync(1, JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
    if (method === 'initialize') reply({ protocolVersion: 1 });
    // Leave session/new pending. Acknowledge session/list only after closing the input pipe.
    if (method === 'session/list') {
      closeSync(0);
      reply({ sessions: [] });
      setTimeout(() => process.exit(), 15000);
    }
  });
`;

test(
  'ACP rejects pending requests and retires a peer that closed stdin',
  { timeout: 10_000 },
  async (t) => {
    const { client } = await AcpClient.start({
      command: process.execPath,
      args: ['-e', peer],
      cwd: process.cwd(),
    });
    t.after(() => client.stop());
    const closed = Promise.withResolvers();
    client.disposeOnClose(async () => closed.resolve());

    const lost = (error) =>
      error instanceof AcpTransportError && error.reason === 'runtime_connection_lost';
    const pending = assert.rejects(
      client.request('session/new', { cwd: process.cwd(), mcpServers: [] }),
      lost,
    );
    await client.request('session/list');

    await Promise.all([pending, assert.rejects(client.request('session/list'), lost)]);
    assert.equal(client.alive, false);
    await assert.rejects(client.request('session/list'), lost);
    await closed.promise;
  },
);
