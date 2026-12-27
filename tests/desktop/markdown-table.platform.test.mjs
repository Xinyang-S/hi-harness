import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';

// Run each renderer with its own React installation. A fixed table width makes
// this independent of the operating system's fonts and scrollbar preferences.
function verify(render, flush) {
  const source = [
    '| **Area** | Owner | Code | |',
    '|---|---|---|---|',
    '| Calendar | [Ana](https://example.org/) | `a  b` | |',
    '| Search | Luis | **Filters** | OK |',
  ];
  const find = (selector) => document.querySelector(selector);
  const check = (value, message) => {
    if (!value) throw Error(message);
  };
  const toggle = () =>
    Array.from(document.querySelectorAll('button')).find((button) =>
      /逐行阅读|返回表格/.test(button.textContent),
    );
  const key = (key) =>
    flush(() => toggle().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  const draw = (lines) => flush(() => render(lines.join('\n')));
  draw(source);
  check(toggle(), 'No row reader for an overflowing table');
  const viewport = find('table').parentElement;
  viewport.scrollLeft = 42;
  viewport.dispatchEvent(new Event('scroll'));
  flush(() => toggle().click());
  check(find('dt strong')?.textContent === 'Area', 'Header formatting lost');
  check(find('dd a')?.href === 'https://example.org/', 'Link target lost');
  check(find('dd code')?.textContent === 'a  b', 'Code spacing lost');
  check(find('dl').textContent.includes('第 4 列空白'), 'Blank column lost');
  check(find('[aria-label="上一行"]').disabled, 'First row boundary missing');
  key('ArrowRight');
  check(find('dd strong')?.textContent === 'Filters', 'Wrong row');
  draw([...source, '| Notes | Lin | <script>x</script> | |']);
  check(find('dl').textContent.includes('Luis'), 'Stream reset the reader');
  key('End');
  check(find('dl').textContent.includes('<script>x</script>') && !find('dl script'), 'Unsafe cell');
  check(find('[aria-label="下一行"]').disabled, 'Last row boundary missing');
  flush(() => find('[aria-label="上一行"]').click());
  flush(() => toggle().click());
  check(find('table').parentElement.scrollLeft === 42, 'Scroll offset changed');
  flush(() => toggle().click());
  check(find('dl').textContent.includes('Luis'), 'Selection lost');
  draw(source.slice(0, -1));
  check(find('dl').textContent.includes('Calendar'), 'Removed row was not clamped');
  document.body.dataset.verification = 'passed';
}

for (const app of ['desktop', 'web']) {
  test(app + ' reads wide Markdown tables by row and preserves rich cell content', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'hh-table-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const desktop = app === 'desktop';
    const component = desktop
      ? './src/renderer/pages/chat/messages/message-markdown'
      : './src/ui/primitives/MarkdownView';
    await build({
      stdin: {
        resolveDir: resolve('apps', app),
        loader: 'jsx',
        contents: `
        import {createRoot} from 'react-dom/client';
        import {flushSync} from 'react-dom';
        import {${desktop ? 'MessageMarkdown' : 'MarkdownView'} as Reply} from '${component}';
        window.__hhDesktopLanguage='zh-CN';
        const root=createRoot(document.getElementById('root'));
        (${verify})(text=>root.render(${desktop ? '<Reply assistantMessage text={text} />' : '<Reply source={text} />'}),flushSync);
      `,
      },
      bundle: true,
      format: 'esm',
      jsx: 'automatic',
      outfile: join(dir, 'check.js'),
      loader: { '.svg': 'dataurl', '.md': 'text' },
      define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env.DEV': 'false' },
    });
    const page = join(dir, 'index.html');
    await writeFile(
      page,
      `<!doctype html><meta charset="utf-8">
      <style>#root{width:320px}table{width:640px}.markdown-table,.chat-table{overflow:auto}</style>
      <div id="root"></div><script>onerror=message=>{document.body.textContent=message};</script><script type="module" src="check.js"></script>`,
    );
    const chrome =
      process.env.CHROME_BIN ??
      (process.platform === 'darwin'
        ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        : 'google-chrome');
    try {
      const { stdout } = await promisify(execFile)(
        chrome,
        [
          '--headless',
          '--disable-gpu',
          '--no-first-run',
          '--disable-background-networking',
          '--allow-file-access-from-files',
          '--user-data-dir=' + join(dir, 'profile'),
          '--virtual-time-budget=6000',
          '--dump-dom',
          pathToFileURL(page).href,
        ],
        { timeout: 60000 },
      );
      assert.match(stdout, /data-verification="passed"/);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      t.skip('Chrome is unavailable');
    }
  });
}
