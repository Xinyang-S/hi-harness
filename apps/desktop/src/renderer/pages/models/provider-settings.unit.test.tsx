import assert from 'node:assert/strict';
import test, { before, after } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  resolveModelMetadata,
  type ChatProfile,
  type ConfiguredModelProvider,
  type GatewayStatus,
} from '@hi-harness/contracts';

let settings: typeof import('./use-model-settings.js');
let form: typeof import('./provider-form.js');
let ui: typeof import('./provider-settings.js');
let policies: typeof import('./runtime-policy-settings.js');
const saved: ConfiguredModelProvider = {
  name: 'Team',
  id: 'provider',
  revision: 3,
  hasApiKey: true,
  presetId: 'team:test',
  presetUnavailable: true,
  endpoints: [{ protocol: 'responses', baseUrl: 'https://example.org/v1' }],
  models: [
    {
      id: 'child',
      model: 'm',
      name: 'Reasoner',
      enabled: true,
      resolvedMetadata: resolveModelMetadata({ liveCatalog: { contextWindow: 200000 } }),
    },
  ],
};
const profile: ChatProfile = {
  profileId: 'work',
  kind: 'codex',
  hostId: 'h',
  availability: 'ready',
  modelProtocols: ['responses'],
};
const status: GatewayStatus = { execution: 'external', protocolVersion: 1, persistence: 'sqlite' };

const channel = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
before(async () => {
  Object.defineProperty(globalThis, 'BroadcastChannel', { value: undefined, configurable: true });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener() {},
      removeEventListener() {},
      localStorage: { getItem: () => 'en' },
    },
  });
  const { initializeLanguage } = await import('../../i18n/locale.js');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { documentElement: {} },
  });
  initializeLanguage();
  Reflect.deleteProperty(globalThis, 'document');
  settings = await import('./use-model-settings.js');
  form = await import('./provider-form.js');
  ui = await import('./provider-settings.js');
  policies = await import('./runtime-policy-settings.js');
});
after(() => {
  Reflect.deleteProperty(globalThis, 'window');
  if (channel) Object.defineProperty(globalThis, 'BroadcastChannel', channel);
});

test('legacy requires a missing capability, structured not_found and a successful flat read', async () => {
  let reads = 0;
  const api = (code: string) => ({
    configuredModelProviders: async () => {
      throw Object.assign(new Error('Gateway'), { code });
    },
    modelConfigurations: async () => {
      reads++;
      return [];
    },
  });
  for (const code of [
    'forbidden',
    'conflict',
    'invalid_request',
    'unauthenticated',
    'gateway_http_404',
    'offline',
  ])
    await assert.rejects(
      settings.readProviders(api(code), async () => status),
      { code },
    );
  for (const configuredModelProviders of [true, false])
    await assert.rejects(
      settings.readProviders(api('not_found'), async () => ({
        ...status,
        capabilities: { configuredModelProviders },
      })),
      { code: 'not_found' },
    );
  assert.equal(reads, 0);
  const result = await settings.readProviders(api('not_found'), async () => status);
  assert.equal(result.legacy, true);
  assert.equal(reads, 1);
  await assert.rejects(
    settings.readProviders(
      {
        ...api('not_found'),
        modelConfigurations: async () => {
          throw Error('forbidden');
        },
      },
      async () => status,
    ),
    /forbidden/,
  );
});

test('provider settings render model provenance, missing presets, protocol and policy compatibility', () => {
  const html = renderToStaticMarkup(
    <ui.ProviderSettings
      providers={[saved]}
      presets={[]}
      profiles={[
        profile,
        { ...profile, kind: 'pi', profileId: 'private', externalProviderMode: 'native-only' },
      ]}
      onChanged={async () => {}}
    />,
  );
  for (const text of [
    'Team',
    'Reasoner',
    '200K',
    'Live',
    'Responses',
    'Codex',
    'Native-only',
    'Preset unavailable',
    'API key saved',
  ])
    assert.ok(html.includes(text), text);
  const input = settings.providerInput(saved);
  assert.deepEqual(input.models, [{ id: 'child', model: 'm', name: 'Reasoner', enabled: true }]);
  assert.equal(input.expectedRevision, 3);
  assert.equal('hasApiKey' in input, false);
  assert.throws(() => settings.saveProvider({ ...input, name: 'a'.repeat(115000) }), /too_large/);
});

test('provider form uses saved credentials only for unchanged endpoints and validates capacity separately from input', () => {
  const endpoint = saved.endpoints[0]!;
  const other = { ...endpoint, baseUrl: 'https://other.example/v1' };
  assert.equal(form.requiresNewKey(saved, [other]), true);
  assert.equal(
    form.requiresNewKey(saved, [{ ...endpoint, baseUrl: 'https://example.org/v2' }]),
    false,
  );
  assert.deepEqual(form.discoveryInput(saved, endpoint, ''), {
    providerConfigId: saved.id,
    protocol: 'responses',
  });
  assert.deepEqual(form.discoveryInput(saved, other, 'fresh'), { ...other, apiKey: 'fresh' });
  assert.equal(form.validLimits({ contextWindow: 2048, maxOutputTokens: 2048 }), false);
  assert.equal(form.validLimits({ maxInputTokens: 1024, maxOutputTokens: 2048 }), true);
  assert.equal(form.validLimits({}), true);
  assert.equal(form.validLimits({ contextWindow: -1 }), false);
});

test('runtime policy shows a disabled native-only control and explains the host lock', () => {
  const html = renderToStaticMarkup(
    <policies.RuntimePolicySettings
      profiles={[profile]}
      policies={[{ profileId: 'work', revision: 0, mode: 'native-only', lockedByHost: true }]}
      onChanged={async () => {}}
    />,
  );
  assert.match(html, /disabled=""/);
  assert.match(html, /aria-checked="true"/);
  assert.match(html, /host administrator/);
});

test('runtime model catalog failure can only show flat rows on confirmed legacy runtimes', async () => {
  const { savedModelsAfterFailure } = await import('./runtime-models.js');
  const items = [
    {
      id: 'legacy',
      name: 'Legacy',
      model: 'old',
      protocol: 'responses' as const,
      hasApiKey: true,
      revision: 2,
    },
  ];
  assert.deepEqual(
    await savedModelsAfterFailure(async () => ({ legacy: false, providers: [saved] })),
    [],
  );
  const legacy = await savedModelsAfterFailure(async () => ({
    legacy: true,
    providers: [],
    items,
  }));
  assert.equal(legacy[0]?.configurationId, 'legacy');
});

test('memory settings share enabled provider models with graph and retain native, account and legacy IDs', async () => {
  const { memoryModelOptions } = await import('../memory/memory-settings.js');
  const catalog = await memoryModelOptions(
    {
      profiles: async () => [profile],
      models: async () => [{ id: 'native', name: 'Native', source: 'native' }],
      modelProviders: async () => [{ id: 'account', name: 'Account', runtimes: {} }],
      providerModels: async () => [{ id: 'remote', name: 'Remote', source: 'custom' }],
    },
    async () => ({
      legacy: false,
      providers: [
        { ...saved, models: [...saved.models, { ...saved.models[0]!, id: 'off', enabled: false }] },
      ],
      items: [
        {
          id: 'legacy',
          model: 'old',
          name: 'Old',
          hasApiKey: false,
          revision: 1,
          protocol: 'gemini',
        },
      ],
    }),
  );
  assert.equal(catalog.incomplete, false);
  assert.equal(catalog.options.length, 4);
  assert.equal(catalog.options.find((o) => o.key === 'child')?.contextWindow, 200000);
  assert.equal(
    catalog.options.find((o) => o.key === 'off'),
    undefined,
  );
  assert.ok(catalog.options.some((o) => o.accountProviderId === 'account'));
  assert.ok(catalog.options.some((o) => o.profileId === 'work'));
  assert.ok(catalog.options.some((o) => o.configurationId === 'legacy'));
});

test('the desktop transport preserves structured authorization and conflict errors without write retries', async (context) => {
  const { client } = await import('../../host/chat-client.js');
  const requests: string[] = [];
  const errors = ['not_found', 'forbidden', 'conflict', 'invalid_request', 'unauthenticated'];
  Object.assign(window, {
    dispatchEvent() {
      return true;
    },
  });
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    const code = errors[requests.length];
    requests.push(url);
    return Response.json({ error: { code } }, { status: code === 'not_found' ? 404 : 403 });
  });
  for (const code of errors)
    await assert.rejects(client.saveConfiguredModelProvider(settings.providerInput(saved)), {
      code,
      message: code,
    });
  assert.deepEqual(
    requests,
    errors.map(() => '/hh-api/v1/configured-model-providers'),
  );
});

test('localized provider rows distinguish input-only capacity from total context', async () => {
  const { initializeLanguage, t } = await import('../../i18n/locale.js');
  const switchLanguage = (language: string) => {
    Object.assign(window, { localStorage: { getItem: () => language } });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { documentElement: {} },
    });
    initializeLanguage();
    Reflect.deleteProperty(globalThis, 'document');
  };
  try {
    switchLanguage('zh-CN');
    const entry = {
      ...saved.models[0]!,
      resolvedMetadata: resolveModelMetadata({ userOverride: { maxInputTokens: 128000 } }),
    };
    const html = renderToStaticMarkup(
      <ui.ProviderSettings
        providers={[{ ...saved, models: [entry] }]}
        presets={[]}
        profiles={[profile]}
        onChanged={async () => {}}
      />,
    );
    for (const key of [
      'providers.unknown',
      'providers.maxInputTokens',
      'providers.user-override',
      'providers.missing',
    ] as const)
      assert.ok(html.includes(t(key)), key);
  } finally {
    switchLanguage('en');
  }
});

test('compatibility badges restrict bearer anthropic-messages endpoints to Claude Code', () => {
  const bearerProvider: ConfiguredModelProvider = {
    ...saved,
    endpoints: [
      {
        protocol: 'anthropic-messages',
        baseUrl: 'https://anthropic.example.org',
        authHeader: 'authorization',
      },
    ],
  };
  const html = renderToStaticMarkup(
    <ui.ProviderSettings
      providers={[bearerProvider]}
      presets={[]}
      profiles={[
        {
          profileId: 'claude',
          kind: 'claude-code',
          hostId: 'h',
          availability: 'ready',
          modelProtocols: ['anthropic-messages'],
        },
        {
          profileId: 'pi',
          kind: 'pi',
          hostId: 'h',
          availability: 'ready',
          modelProtocols: ['responses', 'chat-completions', 'anthropic-messages', 'gemini'],
        },
      ]}
      onChanged={async () => {}}
    />,
  );
  assert.match(html, /title="claude" data-compatible="true"/);
  assert.match(html, /title="pi" data-compatible="false"/);
});

test('inline Settings -> Models cards render providers and runtime policies inside field groups', () => {
  const providersHtml = renderToStaticMarkup(
    <ui.ProviderSettings
      providers={[saved]}
      presets={[]}
      profiles={[profile]}
      grouped
      onChanged={async () => {}}
    />,
  );
  assert.match(providersHtml, /settings-field-group/);
  assert.match(providersHtml, /provider-settings-card/);
  assert.match(providersHtml, /Add provider/);
  assert.match(providersHtml, /Team/);

  const policiesHtml = renderToStaticMarkup(
    <policies.RuntimePolicySettings
      profiles={[
        profile,
        {
          profileId: 'antigravity',
          kind: 'antigravity',
          hostId: 'h',
          availability: 'ready',
          modelProtocols: [],
        },
        {
          profileId: 'claude',
          kind: 'claude-code',
          hostId: 'h',
          availability: 'ready',
          modelProtocols: ['anthropic-messages'],
        },
      ]}
      policies={[
        { profileId: 'work', revision: 0, mode: 'coexist', lockedByHost: false },
        { profileId: 'antigravity', revision: 0, mode: 'coexist', lockedByHost: false },
        { profileId: 'claude', revision: 0, mode: 'native-only', lockedByHost: false },
      ]}
      grouped
      onChanged={async () => {}}
    />,
  );
  assert.match(policiesHtml, /settings-field-group/);
  assert.match(policiesHtml, /Codex · work/);
  assert.match(policiesHtml, /Claude Code · claude/);
  assert.doesNotMatch(policiesHtml, /antigravity/);
});
