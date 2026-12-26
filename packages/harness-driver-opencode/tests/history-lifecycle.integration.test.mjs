import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Harness } from '@hi-harness/harness-adapter';
import { createDriver } from '@hi-harness/harness-driver-opencode/build';

// Give a stuck standalone reader a finite lifetime even if the driver never stops it.
const reader = `
  const fs = require('node:fs');
  process.on('SIGTERM', () => {});
  fs.appendFileSync('readers', process.pid + '\\n');
  setTimeout(() => {
    fs.writeFileSync('late', 'finished');
    console.log(JSON.stringify({ data: [], cursor: { next: null } }));
  }, 4000);
`;

async function fixture(t, timeoutMs) {
  const directory = await mkdtemp(join(tmpdir(), 'hh-opencode-readers-'));
  const driver = createDriver({
    transport: 'acp',
    directory,
    command: process.execPath,
    commandArgs: ['-e', reader, '--'],
    timeoutMs,
  });
  const harness = new Harness(driver);
  t.after(async () => {
    await harness.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  return { harness, driver, directory };
}

test('OpenCode disposal waits for every in-flight standalone history reader to exit', async (t) => {
  const { harness, driver, directory } = await fixture(t);
  const reads = Promise.allSettled(
    ['ses_first', 'ses_second'].map((id) => harness.readSubagentResult(id)),
  );
  const file = join(directory, 'readers');
  const deadline = Date.now() + 3000;
  let pids = [];
  while (pids.length < 2) {
    assert.ok(Date.now() < deadline, 'History readers did not start');
    await delay(10);
    if (existsSync(file)) pids = (await readFile(file, 'utf8')).trim().split('\n').map(Number);
  }
  await harness.dispose();
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  for (const result of await reads) assert.equal(result.reason?.code, 'unavailable');
  await assert.rejects(driver.readSubagentResult('ses_after'), { code: 'unavailable' });
  assert.equal((await readFile(file, 'utf8')).trim().split('\n').length, 2);
});

test('OpenCode history timeouts stop readers even when they ignore termination', async (t) => {
  const { harness, directory } = await fixture(t, 1000);
  await assert.rejects(harness.readSubagentResult('ses_stuck'), { code: 'unavailable' });
  const pid = Number(await readFile(join(directory, 'readers'), 'utf8'));
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.equal(existsSync(join(directory, 'late')), false);
});
