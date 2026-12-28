import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CodexDriver } from '@hi-harness/harness-driver-codex';

test('Codex only gets the context window of the explicitly selected custom provider', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'hh-model-window-'));
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 3 }));
  const script = join(cwd, 'fixture.mjs');
  await writeFile(
    script,
    `
    import {writeFileSync} from 'node:fs';
    import {createInterface} from 'node:readline';
    writeFileSync('window.json',JSON.stringify(process.argv.filter(arg=>arg.startsWith('model_context_window='))));
    for await(const line of createInterface({input:process.stdin})){
      const request=JSON.parse(line);
      if(request.method==='initialize')console.log(JSON.stringify({id:request.id,result:{userAgent:'codex/0.1.0'}}));
    }
  `,
  );
  const base = { id: 'shared', baseUrl: 'http://127.0.0.1:9', protocol: 'responses' };
  for (const [provider, expected] of [
    ['hh-local-a', 32768],
    ['hh-local-b', 64000],
    ['hh-local-c'],
    [undefined],
  ]) {
    const driver = new CodexDriver({
      cwd,
      command: process.execPath,
      commandArgs: [script],
      ...(provider && { modelProvider: provider }),
      customModels: [
        { ...base, provider: 'hh-local-a', contextWindow: 32768 },
        { ...base, provider: 'hh-local-b', contextWindow: 64000 },
        { ...base, provider: 'hh-local-c' },
      ],
    });
    try {
      assert.equal((await driver.describe()).availability, 'ready');
      assert.deepEqual(
        JSON.parse(await readFile(join(cwd, 'window.json'), 'utf8')),
        expected ? ['model_context_window=' + expected] : [],
      );
    } finally {
      await driver.dispose();
    }
  }
});
