import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { initializeLanguage } from '../../i18n/locale.js';

const broadcastChannel = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
let language = 'zh-CN';
const nativeWindow = {
  addEventListener() {},
  removeEventListener() {},
  localStorage: { getItem: () => language },
  navigator: { language },
  __hhDesktopLanguage: language as unknown,
};
let settings: typeof import('./model-settings.js');

function initializeLanguageFor(value: 'zh-CN' | 'en') {
  nativeWindow.__hhDesktopLanguage = value;
  language = value;
  // initializeLanguage only touches document.documentElement.lang. Keep document absent while
  // rendering so React Aria skips its browser-only focus listeners.
  Object.defineProperty(globalThis, 'document', {
    value: { documentElement: { lang: '' } },
    configurable: true,
  });
  try {
    initializeLanguage();
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
  }
}

before(async () => {
  Object.defineProperties(globalThis, {
    window: { value: nativeWindow, configurable: true },
    BroadcastChannel: { value: undefined, configurable: true },
  });
  settings = await import('./model-settings.js');
});
after(() => {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'document');
  if (broadcastChannel) Object.defineProperty(globalThis, 'BroadcastChannel', broadcastChannel);
  else Reflect.deleteProperty(globalThis, 'BroadcastChannel');
});

test('the max output tokens field parses positive integers and rejects other input', () => {
  assert.equal(settings.parseMaxOutputTokens(''), null);
  assert.equal(settings.parseMaxOutputTokens('   '), null);
  assert.equal(settings.parseMaxOutputTokens('4096'), 4096);
  assert.equal(settings.parseMaxOutputTokens(' 2048 '), 2048);
  for (const raw of ['0', '-1', '1.5', '1e3', 'abc', '9007199254740992'])
    assert.equal(settings.parseMaxOutputTokens(raw), undefined, raw);
});

test('a custom context window must leave room for input', () => {
  assert.equal(settings.parseContextWindow('', 4096), null);
  assert.equal(settings.parseContextWindow(' 32768 ', 4096), 32768);
  assert.equal(settings.parseContextWindow('32768', null), 32768);
  for (const raw of ['1', '-2', '1.5', '3e3', '4096', '4095', '9007199254740992']) {
    assert.equal(settings.parseContextWindow(raw, 4096), undefined);
  }
  for (const lang of ['en', 'zh-CN'] as const) {
    initializeLanguageFor(lang);
    const field = renderToStaticMarkup(
      <settings.ContextWindowField value="1024" invalid disabled={false} onChange={() => {}} />,
    );
    assert.match(field, /aria-invalid="true"/);
    assert.match(field, lang === 'en' ? /above the output limit/ : /高于输出上限/);
  }
});

test('the output token limit field explains the Responses limit and disables it for Chat Completions', () => {
  initializeLanguageFor('zh-CN');
  const supported = renderToStaticMarkup(
    <settings.MaxOutputTokensField protocol="responses" value="2048" onChange={() => {}} />,
  );
  assert.match(supported, /输出 Token 上限/);
  assert.match(supported, /max_output_tokens/);
  assert.match(supported, /value="2048"/);
  assert.doesNotMatch(supported, /disabled=""/);
  const unsupported = renderToStaticMarkup(
    <settings.MaxOutputTokensField protocol="chat-completions" value="2048" onChange={() => {}} />,
  );
  assert.match(unsupported, /不支持/);
  assert.match(unsupported, /disabled=""/);
  assert.doesNotMatch(unsupported, /value="2048"/);

  initializeLanguageFor('en');
  const english = renderToStaticMarkup(
    <settings.MaxOutputTokensField protocol="chat-completions" value="2048" onChange={() => {}} />,
  );
  assert.match(english, /cannot honor/);
  assert.match(english, /disabled=""/);
});

test('model settings keep custom management and goal choices without conversation defaults', () => {
  const render = (kind: string, goalTitle?: string) =>
    renderToStaticMarkup(
      <settings.RuntimeConversationModels
        kind={kind}
        goalTitle={goalTitle}
        onModelsChanged={() => {}}
        label="Goal choice"
        value="example"
        options={[{ value: 'example', label: 'Example' }]}
        placeholder=""
        disabled={false}
        busy={false}
        error=""
        nextRunNote=""
        onSave={async () => true}
      />,
    );
  for (const locale of ['en', 'zh-CN'] as const) {
    initializeLanguageFor(locale);
    for (const kind of ['codex', 'pi']) {
      const main = render(kind);
      assert.match(main, /Custom models|自定义模型/);
      assert.doesNotMatch(
        main,
        /Main chat model|主聊模型|Side chat title model|旁聊标题模型|Example/i,
      );
    }
    assert.equal(render('antigravity'), '');
    const goal = render('antigravity', 'Example goal');
    assert.match(goal, /Example goal/);
    assert.doesNotMatch(goal, /Side chat title model|旁聊标题模型/i);
  }
});
