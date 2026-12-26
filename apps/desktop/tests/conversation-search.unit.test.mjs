import {
  CHAT_ATTACHMENT_MAX_PER_MESSAGE,
  attachmentMarkdown,
} from '@hi-harness/contracts/chat-attachment';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function loadRendererModule(path, require) {
  const source = readFileSync(new URL('../src/renderer/' + path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  new Function('exports', 'module', 'require', outputText)(mod.exports, mod, require);
  return mod.exports;
}

const loadSearchModule = () => loadRendererModule('pages/chat/conversation-search.ts');

const {
  cleanSearchSnippet,
  buildLocalConversationHits,
  fuseHybridConversationHits,
  createNavigationIntentGuard,
} = loadSearchModule();

test('cleanSearchSnippet strips system prompt boilerplate instead of showing raw prompts', () => {
  assert.equal(cleanSearchSnippet('You are hi bot, the user personal assistant...'), '');
  assert.equal(
    cleanSearchSnippet('<current_user_profile> Hi 眼中的你 </current_user_profile>'),
    '',
  );
  assert.equal(
    cleanSearchSnippet('<INSTRUCTIONS>secret</INSTRUCTIONS> 排查启动慢的真正瓶颈在 Runtime 初始化'),
    '排查启动慢的真正瓶颈在 Runtime 初始化',
  );
});

test('fuseHybridConversationHits merges local title, BM25 recent messages, and vector recall via RRF', () => {
  const ctx = {
    agentName: '小嗨',
    mainPreview: '每日推送已启用',
    goals: [
      { goalId: 'goal-1', title: '每日同步 GitHub Trending', state: 'active', updatedAt: '' },
    ],
    sidechats: [
      {
        conversationId: 'sc-1',
        title: '排查启动性能',
        profileId: 'codex',
        folderId: null,
        archived: false,
        createdAt: '2026-12-17T08:00:00Z',
        runtimeKind: 'codex',
      },
      {
        conversationId: 'sc-2',
        title: '重构配色变量',
        profileId: 'antigravity',
        folderId: null,
        archived: false,
        createdAt: '2026-12-17T07:00:00Z',
        runtimeKind: 'antigravity',
      },
    ],
  };

  ctx.sidechats.push({ ...ctx.sidechats[0], conversationId: 'legacy', external: true });
  const local = buildLocalConversationHits('启动', ctx);
  assert.ok(!local.some((hit) => hit.conversationId === 'legacy'));
  const recent = [
    {
      conversation: { sourceKind: 'agent-main', connectionId: 'main', conversationId: 'sc-1' },
      messageId: 'm-1',
      sourceRevision: 1,
      text: 'startup-coordinator 延迟从 2.4s 降到了 320ms',
      sentAt: '2026-12-17T09:00:00Z',
    },
  ];
  const memory = [
    {
      memoryId: 'm1',
      type: null,
      revision: 1,
      chunkId: 'c1',
      content: '优化了桌面冷启动耗时，去掉阻塞探活',
      headingPath: [],
      source: { kind: 'conversation', id: 's1', conversationId: 'sc-1' },
      sourceSpan: { start: 0, end: 18 },
      matchedBy: ['vector'],
      rankScore: 0.91,
    },
    {
      memoryId: 'm2',
      type: null,
      revision: 1,
      chunkId: 'c2',
      content: '设计 token 对齐暗色主题背景',
      headingPath: [],
      source: { kind: 'conversation', id: 's2', conversationId: 'sc-2' },
      sourceSpan: { start: 0, end: 12 },
      matchedBy: ['vector'],
      rankScore: 0.62,
    },
  ];

  recent.push({
    ...recent[0],
    conversation: { ...recent[0].conversation, conversationId: 'legacy' },
  });
  const fused = fuseHybridConversationHits(local, recent, memory, ctx);
  assert.ok(!fused.some((hit) => hit.conversationId === 'legacy'));
  assert.equal(fused[0].conversationId, 'sc-1');
  assert.ok(fused[0].matchKinds.includes('title'));
  assert.ok(fused[0].matchKinds.includes('keyword'));
  assert.ok(fused[0].matchKinds.includes('vector'));
  assert.match(fused[0].snippet, /startup-coordinator/);
  assert.equal(fused.filter((item) => item.conversationId === 'sc-1').length, 1);
  assert.equal(
    fused.some((item) => item.conversationId === 'sc-2'),
    true,
  );
});

test('changing query from A to B ignores stale remote hits from query A before B resolves', () => {
  const ctx = {
    agentName: 'Hi',
    goals: [],
    sidechats: [
      {
        conversationId: 'alpha-chat',
        title: 'Alpha rollout',
        profileId: 'codex',
        folderId: null,
        archived: false,
        createdAt: '2026-12-17T08:00:00Z',
      },
      {
        conversationId: 'beta-chat',
        title: 'Beta deployment',
        profileId: 'codex',
        folderId: null,
        archived: false,
        createdAt: '2026-12-17T09:00:00Z',
      },
    ],
  };

  // Remote results still belong to query 'alpha', while user already replaced input with 'beta'.
  const remoteState = {
    query: 'alpha',
    items: [
      {
        memoryId: 'm-alpha',
        type: null,
        revision: 1,
        chunkId: 'c-alpha',
        content: 'Alpha rollout details',
        headingPath: [],
        source: { kind: 'conversation', id: 's-alpha', conversationId: 'alpha-chat' },
        sourceSpan: { start: 0, end: 21 },
        matchedBy: ['vector'],
        rankScore: 0.99,
      },
    ],
  };

  const currentQuery = 'beta';
  const local = buildLocalConversationHits(currentQuery, ctx);
  const matchedMemory = remoteState.query === currentQuery ? remoteState.items : [];
  const fused = fuseHybridConversationHits(local, [], matchedMemory, ctx);
  assert.equal(fused.length, 1);
  assert.equal(fused[0].conversationId, 'beta-chat');
});

for (const mode of ['text', 'image', 'mixed', 'manual']) {
  test(
    'NewSidechatPage retries the same opening ' + mode + ' without manually renaming the draft',
    () => checkOpeningRetry(mode),
  );
}
test('NewSidechatPage saves a retry without leaving a newer selection', () =>
  checkOpeningRetry('text', true));

async function checkOpeningRetry(mode, superseded = false) {
  const navigationGuard = createNavigationIntentGuard();
  const explicitTitle = mode === 'manual' ? '新旁聊' : 'Explicit title';
  const file = { kind: 'image', name: 'demo.png', path: '/demo/.hh-attachments/example/demo.png' };
  let selection = [file];
  const commands = [];
  const source = readFileSync(
    new URL('../src/renderer/pages/chat/new-sidechat-page.tsx', import.meta.url),
    'utf8',
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });

  const slots = [];
  let cursor = 0;
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[i],
        (v) => {
          slots[i] = typeof v === 'function' ? v(slots[i]) : v;
        },
      ];
    },
    useRef(initial) {
      const i = cursor++;
      return (slots[i] ??= { current: initial });
    },
    useMemo: (fn) => fn(),
    useEffect() {},
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const exp = {};
  new Function('require', 'exports', outputText)((id) => {
    if (id === '@hi-harness/contracts/chat-attachment') return { CHAT_ATTACHMENT_MAX_PER_MESSAGE };
    if (id.endsWith('attachment-drafts.js')) return { AttachmentDrafts: 'AttachmentDrafts' };
    if (id.endsWith('attachments.js'))
      return {
        chooseChatFiles: async () => selection,
        attachmentMarkdown,
      };
    if (id === 'react') return hooks;
    if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'Fragment' };
    if (id.endsWith('locale.js')) return { t: (k) => k };
    if (id.endsWith('model-favorites.js')) return { useModelFavorites: () => ({}) };
    if (id.endsWith('use-runtime-catalogs.js'))
      return {
        useRuntimeCatalogs: () => ({
          profiles: [{ profileId: 'codex', kind: 'codex', hostId: '', availability: 'ready' }],
          catalogs: new Map(),
          loadSelectableProfiles() {},
          ensureCatalog() {},
        }),
      };
    return new Proxy({}, { get: (_t, k) => k });
  }, exp);

  const drafts = [];
  const sends = [];
  let failFirstSend = true;
  const created = [];
  const prevWindow = globalThis.window;
  globalThis.window = new EventTarget();

  try {
    const render = () => {
      cursor = 0;
      let textarea;
      let form, picker, submit, alert;
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) return node.forEach(walk);
        if (node.type === 'textarea') textarea = node.props;
        if (node.props?.className?.includes('composer-add')) picker = node.props;
        if (node.props?.role === 'alert') alert = node.props.children;
        if (node.props?.type === 'submit') submit = node.props;
        if (node.type === 'form') form = node.props;
        walk(node.props?.children);
      };
      walk(
        exp.NewSidechatPage({
          navigationGuard,
          client: {
            async createHistoryDraft(profileId, clientConversationId) {
              drafts.push({ profileId, clientConversationId });
              const recovered = (mode === 'mixed' || mode === 'manual') && sends.length > 0;
              return {
                conversationId: 'conv-1',
                profileId,
                ...(recovered ? { title: explicitTitle } : {}),
                messages: recovered ? [{ ...sends[0], role: 'user', id: 'persisted' }] : [],
              };
            },
            async manageSidechats(command) {
              commands.push(command.action);
            },
            async send(conversationId, text, clientMessageId) {
              sends.push({ conversationId, text, clientMessageId });
              if (failFirstSend) {
                failFirstSend = false;
                throw new Error('receipt_lost');
              }
            },
          },
          scopeKey: 'local',
          agentName: 'Hi',
          sources: [{ kind: 'codex', profileId: 'codex' }],
          harnessRevision: 0,
          modelSettingsRevision: 0,
          onCreated: (snap) => created.push(snap),
          onClearProject() {},
          onOpenSettings() {},
        }),
      );
      return { textarea, form, picker, submit, alert };
    };

    const flush = () => new Promise((resolve) => setImmediate(resolve));

    const text = mode === 'image' ? '' : 'Investigate startup latency';
    if (text) render().textarea.onChange({ target: { value: text } });
    if (mode !== 'text') {
      assert.ok(render().picker);
      render().picker.onClick();
      await flush();
    }
    if (mode === 'image') {
      selection = Array.from({ length: CHAT_ATTACHMENT_MAX_PER_MESSAGE }, (_, i) => ({
        ...file,
        path: file.path + i,
      }));
      render().picker.onClick();
      await flush();
      assert.equal(render().alert, 'desktop.attachments.limit');
    }
    assert.equal(render().submit.disabled, false);
    render().form.onSubmit({ preventDefault() {} });
    await flush();
    assert.equal(created.length, 0);
    assert.equal(drafts.length, 1);
    assert.equal(sends.length, 1);

    // Retry the same submission: both IDs must be reused verbatim.
    render().form.onSubmit({ preventDefault() {} });
    if (superseded) navigationGuard.advance();
    await flush();
    assert.equal(created.length, superseded ? 0 : 1);
    if (superseded) {
      assert.equal(render().textarea.value, '');
      assert.equal(render().textarea.disabled, false);
    }
    assert.equal(drafts.length, 2);
    assert.equal(sends.length, 2);
    const expected = [text, mode === 'text' ? '' : attachmentMarkdown(file)]
      .filter(Boolean)
      .join('\n\n');
    assert.deepEqual(
      sends.map((s) => s.text),
      [expected, expected],
    );
    if (!superseded) {
      assert.equal(created[0].messages.length, 1);
      if (mode === 'mixed' || mode === 'manual') {
        assert.equal(created[0].messages[0].id, 'persisted');
        assert.equal(created[0].title, explicitTitle);
      }
      assert.equal(created[0].messages[0].text, expected);
    }
    assert.deepEqual(commands, []);
    assert.equal(drafts[1].clientConversationId, drafts[0].clientConversationId);
    assert.equal(sends[1].clientMessageId, sends[0].clientMessageId);
  } finally {
    globalThis.window = prevWindow;
  }
}

test('ConversationSearchPalette pressing Enter after changing query A to B ignores stale A remote hits before B resolves', () =>
  withSearchPalette(async ({ render, opened, settleRecall }) => {
    render().input.onChange({ target: { value: 'alpha' } });
    render();
    await settleRecall();

    render().input.onChange({ target: { value: 'beta' } });
    render().press('Enter');
    assert.deepEqual(opened, ['beta-chat']);
  }));

test('remote matches can reorder results without redirecting an explicit keyboard selection', () =>
  withSearchPalette(async ({ render, opened, settleRecall }) => {
    render().input.onChange({ target: { value: 'rollout' } });
    render().press('ArrowDown');
    assert.deepEqual(render().selected, [1]);
    await settleRecall();
    const ranked = render();
    ranked.press('Enter');
    assert.deepEqual(opened, ['alpha-chat']);
    assert.deepEqual(ranked.selected, [0]);
  }));

test('arrow navigation moves button focus only when a search option has focus', () =>
  withSearchPalette(async ({ render }) => {
    render().input.onChange({ target: { value: 'rollout' } });
    render().press('ArrowDown');
    const last = render();
    assert.deepEqual(last.selected, [1]);
    assert.equal(last.focused, undefined);
    last.focusOption(1);
    last.press('ArrowUp');
    const first = render();
    assert.deepEqual(first.selected, [0]);
    assert.equal(first.focused, 0);
  }));

test('changing a query reveals the default result again before remote matches arrive', () =>
  withSearchPalette(async ({ render }) => {
    render().input.onChange({ target: { value: 'roll' } });
    render().press('ArrowUp');
    const last = render();
    assert.equal(last.scrolled, 1);
    last.input.onChange({ target: { value: 'rollout' } });
    const first = render();
    assert.deepEqual(first.selected, [0]);
    assert.equal(first.scrolled, 0);
  }));

test('a new snippet reveals the selected row without scrolling on unrelated renders', () =>
  withSearchPalette(async ({ render, settleRecall }) => {
    render().input.onChange({ target: { value: 'alpha' } });
    assert.equal(render().scrolled, 0);
    await settleRecall();
    assert.equal(render().scrolled, 0);
    assert.equal(render().scrolled, undefined);
  }));

test('an empty search response leaves the list in place after choosing a result', () =>
  withSearchPalette(async ({ render, settleRecall }) => {
    render().input.onChange({ target: { value: 'roll' } });
    render().focusOption(1);
    assert.equal(render().scrolled, 1);
    await settleRecall();
    const refreshed = render();
    assert.deepEqual(refreshed.selected, [1]);
    assert.equal(refreshed.scrolled, undefined);
  }));

test('scrolling the results pauses automatic reveals until the next navigation', () =>
  withSearchPalette(async ({ render, settleRecall }) => {
    render().input.onChange({ target: { value: 'rollout' } });
    render().focusOption(1);
    const selected = render();
    assert.equal(selected.scrolled, 1);
    selected.wheel();
    await settleRecall();
    const ranked = render();
    assert.deepEqual(ranked.selected, [0]);
    assert.equal(ranked.scrolled, undefined);
    ranked.press('ArrowDown');
    assert.equal(render().scrolled, 1);
  }));

test('a longer list keeps the row under the pointer in place until the query changes', () =>
  withSearchPalette(async ({ render }) => {
    render().input.onChange({ target: { value: 'roll' } });
    let top = 100;
    const pointed = { getBoundingClientRect: () => ({ top }) };
    const list = {
      scrollTop: 180,
      ownerDocument: { elementFromPoint: () => ({ closest: () => pointed }) },
      contains: (row) => row === pointed,
    };
    render().wheel(list);
    top += 20;
    const goals = [{ goalId: 'new', title: 'rollout' }];
    const updated = render(true, goals);
    assert.equal(updated.scrolled, undefined);
    assert.equal(list.scrollTop, 200);
    updated.input.onChange({ target: { value: 'rollout' } });
    assert.equal(render(true, goals).scrolled, 0);
  }));

test('Enter follows the best match until the user selects a row', () =>
  withSearchPalette(async ({ render, opened, settleRecall }) => {
    render().input.onChange({ target: { value: 'rollout' } });
    render();
    await settleRecall();
    render().press('Enter');
    assert.deepEqual(opened, ['alpha-chat']);
  }));

for (const method of ['Tab', 'ArrowDown']) {
  test(`Enter waits for a new choice after removing a result selected by ${method}`, () =>
    withSearchPalette(async ({ render, opened }) => {
      render().input.onChange({ target: { value: 'rollout' } });
      if (method === 'Tab') render().focusOption(1);
      else render().press('ArrowDown');
      render();
      const goals = Array.from({ length: 20 }, (_, index) => ({
        goalId: 'goal-' + index,
        title: 'rollout',
      }));
      const changed = render(true, goals);
      assert.deepEqual(changed.selected, []);
      assert.equal(changed.focused, method === 'Tab' ? 'input' : undefined);
      changed.press('Enter');
      assert.deepEqual(opened, []);
      changed.press('ArrowUp');
      render(true, goals).press('Enter');
      assert.deepEqual(opened, ['goal-19']);
    }));
}

test('a workspace read from a closed search cannot replace the next selection', () =>
  withSearchPalette(async ({ render, opened, client, flush }) => {
    const load = client.sidechats;
    const workspace = await load();
    let finish;
    render(false);
    client.sidechats = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    render();
    render(false);
    client.sidechats = load;
    render();
    await flush();
    render().input.onChange({ target: { value: 'rollout' } });
    render().press('ArrowDown');
    finish({ ...workspace, sessions: [workspace.sessions[1]] });
    await flush();
    render().press('Enter');
    assert.deepEqual(opened, ['alpha-chat']);
  }));

async function withSearchPalette(run) {
  const source = readFileSync(
    new URL('../src/renderer/pages/chat/conversation-search-palette.tsx', import.meta.url),
    'utf8',
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });

  const slots = [];
  const effectDeps = [];
  const cleanups = [];
  let cursor = 0;
  let effectCursor = 0;
  let pendingEffects = [];
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[i],
        (v) => {
          slots[i] = typeof v === 'function' ? v(slots[i]) : v;
        },
      ];
    },
    useRef(initial) {
      const i = cursor++;
      return (slots[i] ??= { current: initial });
    },
    useMemo: (fn) => fn(),
    useEffect(fn, deps) {
      const i = effectCursor++;
      const prev = effectDeps[i];
      const changed = !prev || !deps || deps.some((d, idx) => !Object.is(d, prev[idx]));
      if (changed) {
        effectDeps[i] = deps;
        pendingEffects.push(() => {
          cleanups[i]?.();
          cleanups[i] = fn();
        });
      }
    },
  };

  hooks.useLayoutEffect = hooks.useEffect;

  let resolveBetaRecall;
  const searchModule = loadSearchModule();
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const exp = {};
  new Function('require', 'exports', outputText)((id) => {
    if (id === 'react') return hooks;
    if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'Fragment' };
    if (id === 'react-dom') return { createPortal: (node) => node };
    if (id.endsWith('locale.js')) return { t: (k) => k, useDesktopLanguage: () => 'en-US' };
    if (id.endsWith('conversation-search.js')) return searchModule;
    if (id.endsWith('use-backdrop-dismiss.js'))
      return loadRendererModule('ui/use-backdrop-dismiss.ts', (name) => {
        assert.equal(name, 'react');
        return hooks;
      });
    if (id.endsWith('chat-timeline.js')) return { sidechatDisplayTitle: (s) => s.title || '' };
    if (id.endsWith('harness-settings.js')) return { runtimeIcons: {} };
    if (id.endsWith('chat-client.js'))
      return {
        memoryClient: {
          async recallRecentMessages({ query }) {
            if (query === 'roll') return { items: [] };
            if (query === 'alpha' || query === 'rollout') {
              return {
                items: [
                  {
                    conversation: {
                      sourceKind: 'agent-main',
                      connectionId: 'main',
                      conversationId: 'alpha-chat',
                    },
                    content: 'Alpha rollout details',
                    occurredAt: '2026-12-17T08:00:00Z',
                  },
                ],
              };
            }
            return await new Promise((resolve) => {
              resolveBetaRecall = () => resolve({ items: [] });
            });
          },
          async recall({ query }) {
            if (query === 'roll') return { items: [] };
            if (query === 'alpha' || query === 'rollout') {
              return {
                items: [
                  {
                    memoryId: 'm-alpha',
                    type: null,
                    revision: 1,
                    chunkId: 'c-alpha',
                    content: 'Alpha rollout details',
                    headingPath: [],
                    source: { kind: 'conversation', id: 's-alpha', conversationId: 'alpha-chat' },
                    sourceSpan: { start: 0, end: 21 },
                    matchedBy: ['vector'],
                    rankScore: 0.99,
                  },
                ],
              };
            }
            return await new Promise(() => {});
          },
        },
      };
    return new Proxy({}, { get: (_t, k) => k });
  }, exp);

  const timers = [];
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const prevDocument = globalThis.document;
  globalThis.document = { body: {} };
  globalThis.setTimeout = (fn) => {
    timers.push(fn);
    return timers.length;
  };
  globalThis.clearTimeout = () => {};

  const opened = [];
  const sidechatClient = {
    async sidechats() {
      return {
        folders: [],
        sources: [],
        sessions: [
          {
            conversationId: 'alpha-chat',
            title: 'Alpha rollout',
            profileId: 'codex',
            folderId: null,
            archived: false,
            createdAt: '2026-12-17T08:00:00Z',
          },
          {
            conversationId: 'beta-chat',
            title: 'Beta rollout',
            profileId: 'codex',
            folderId: null,
            archived: false,
            createdAt: '2026-12-17T09:00:00Z',
          },
        ],
      };
    },
  };

  try {
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    let previousRef;
    const render = (open = true, goals = []) => {
      cursor = 0;
      effectCursor = 0;
      pendingEffects = [];
      const options = [];
      let input;
      let onKeyDown;
      let list;
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) return node.forEach(walk);
        if (node.type === 'input') input = node.props;
        if (node.props?.role === 'listbox') list = node.props;
        if (node.props?.role === 'option') options.push(node.props);
        if (typeof node.props?.onKeyDown === 'function') onKeyDown = node.props.onKeyDown;
        walk(node.props?.children);
      };
      walk(
        exp.ConversationSearchPalette({
          open,
          onClose() {},
          client: sidechatClient,
          agentName: 'Hi',
          goals,
          onOpenMain() {},
          onOpenGoal: (goal) => opened.push(goal.goalId),
          onOpenSidechat: (id) => opened.push(id),
          onNewSidechat() {},
        }),
      );
      // Record requests to the input and active button without simulating browser layout.
      let focused, scrolled;
      if (previousRef) previousRef.current = null;
      if (input) input.ref.current = { focus: () => (focused = 'input') };
      options.forEach((option, index) => {
        if (!option.ref) return;
        previousRef = option.ref;
        option.ref.current = {
          focus: () => (focused = index),
          scrollIntoView: () => (scrolled = index),
        };
      });
      for (const fn of pendingEffects) fn();
      return {
        input,
        focused,
        scrolled,
        wheel(viewport) {
          if (viewport) list.ref.current = viewport;
          list.onWheel({ clientX: 20, clientY: 40 });
        },
        focusOption: (index) => options[index].onFocus(),
        selected: options.flatMap((row, index) => (row['aria-selected'] ? [index] : [])),
        press: (key) =>
          onKeyDown({ key, nativeEvent: { isComposing: false }, preventDefault() {} }),
      };
    };

    render();
    await flush();
    await run({
      render,
      opened,
      client: sidechatClient,
      flush,
      async settleRecall() {
        timers.pop()?.();
        await flush();
      },
    });
    resolveBetaRecall?.();
  } finally {
    for (const cleanup of cleanups) cleanup?.();
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
    globalThis.document = prevDocument;
  }
}

test('navigation intent guard discards delayed open of A after B is selected', async () => {
  const guard = createNavigationIntentGuard();
  let active = 'main';
  let resolveA;
  const openA = guard.openLatest(
    () =>
      new Promise((resolve) => {
        resolveA = () => resolve('sidechat-A');
      }),
    (target) => {
      active = target;
    },
  );

  // User picks B while A is still loading
  guard.advance();
  active = 'sidechat-B';

  // Delayed lookup for A finishes afterwards
  resolveA();
  const applied = await openA;
  assert.equal(applied, false);
  assert.equal(active, 'sidechat-B');
});

test('only the current search or main-chat sidechat link can report a failed lookup', async () => {
  const guard = createNavigationIntentGuard();
  const fail = async () => {
    throw new Error('not_found');
  };
  const stale = guard.openLatest(fail, assert.fail);
  guard.advance();
  assert.equal(await stale, false);
  await assert.rejects(guard.openLatest(fail, assert.fail), /not_found/);
});
