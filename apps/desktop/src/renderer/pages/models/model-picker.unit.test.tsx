import { parseHTML } from 'linkedom';
import { act, useState } from 'react';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ExecutionSelectionPatch } from './model-picker.js';
import type { ChatProfile, RuntimeModel } from '@hi-harness/contracts';

// Radix and React Aria need browser globals before import. Linkedom handles real DOM events,
// while layout and media queries are outside the scope of these interaction tests.
const { window, document } = parseHTML('<html><body><div id="app"></div></body></html>');
const stub = () => {};
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const globals: Record<string, unknown> = {
  screen: {},
  window,
  document,
  IS_REACT_ACT_ENVIRONMENT: true,
  getComputedStyle: (node: HTMLElement) =>
    new Proxy(node.style, { get: (style, key) => Reflect.get(style, key) ?? '' }),
  ResizeObserver: Observer,
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 1),
  cancelAnimationFrame: clearTimeout,
  matchMedia: () => ({
    matches: false,
    addListener: stub,
    removeListener: stub,
    addEventListener: stub,
    removeEventListener: stub,
  }),
  NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
  navigator: { platform: 'MacIntel', userAgent: 'node' },
  CSS: { escape: String, supports: () => false },
  localStorage: { getItem: () => 'en' },
};
for (const key of [
  'Window',
  'Document',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'SVGElement',
  'MutationObserver',
  'CustomEvent',
  'Event',
  'DocumentFragment',
])
  globals[key] = Reflect.get(window, key);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
document.oninput = null;
const { createRoot } = await import('react-dom/client');
const { ModelPicker } = await import('./model-picker.js');
const { PermissionMenu } = await import('../chat/permission-menu.js');
const profiles: ChatProfile[] = ['codex', 'pi'].map((kind) => ({
  kind,
  profileId: kind,
  hostId: 'local',
  availability: 'ready',
}));
const models: RuntimeModel[] = Array.from({ length: 9 }, (_, i) => ({
  id: 'm' + i,
  name: 'Model ' + i,
  source: 'native',
  reasoningEfforts: ['low', 'high'],
}));
const catalogs = new Map([
  ['codex', { profileId: 'codex', loading: false, items: models }],
  [
    'pi',
    {
      profileId: 'pi',
      loading: false,
      items: [{ id: 'pi', name: 'Pi model', source: 'native' as const }],
    },
  ],
]);
const find = (selector: string) => {
  const item = document.querySelector<HTMLElement>(selector);
  assert.ok(item, selector);
  return item;
};
const click = (selector: string) =>
  act(async () => {
    find(selector).click();
  });
const key = (key: string, extra = {}) =>
  act(async () => {
    find('input').dispatchEvent(
      Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), {
        key,
        ...extra,
      }),
    );
  });
async function fixture(
  t: test.TestContext,
  scope: 'main' | 'history' | 'goal' = 'main',
  items = models,
  sidechatRuntimeIds?: string[],
) {
  const root = createRoot(find('#app'));
  t.after(async () => {
    await act(async () => root.unmount());
  });
  const calls: ExecutionSelectionPatch[] = [];
  const loads: string[] = [];
  function Harness() {
    const [active, setActive] = useState<ExecutionSelectionPatch>({
      profileId: 'codex',
      model: { id: 'm0', reasoningEffort: 'high' },
    });
    return (
      <ModelPicker
        profileId={active.profileId}
        kind={active.profileId}
        scope={scope}
        sidechatRuntimeIds={sidechatRuntimeIds}
        profiles={profiles}
        catalogs={new Map(catalogs).set('codex', { profileId: 'codex', loading: false, items })}
        selected={active.model ?? undefined}
        disabled={false}
        busy={false}
        label="pick"
        placeholder="choose"
        favorites={{ entries: [], toggle: stub }}
        loadProfiles={() => loads.push('profiles')}
        loadCatalog={(id) => loads.push(id)}
        onSelectExecution={(patch) => {
          calls.push(patch);
          if (patch.model) setActive(patch);
        }}
        onSettings={stub}
      />
    );
  }
  await act(async () => root.render(<Harness />));
  assert.deepEqual(loads, []);
  await click('.model-picker-trigger');
  return { loads, calls };
}

test('trigger shows icon and effort, browsing only loads until a model is chosen', async (t) => {
  const { loads, calls } = await fixture(t);
  const trigger = find('.model-picker-trigger');
  assert.match(trigger.textContent!, /Model 0.*High/);
  assert.ok(trigger.querySelector('img[src*="codex"]'));
  assert.equal(trigger.querySelector('[data-icon="shield-alert"]'), null);
  assert.equal(find('.model-picker-choice').getAttribute('data-ui-tooltip'), null);
  assert.deepEqual(loads, ['profiles', 'codex']);
  await click('[aria-label="Pi"]');
  assert.equal(loads.at(-1), 'pi');
  assert.match(find('.model-picker-levels').textContent!, /Fixed level.*No thinking levels/);
  assert.equal(document.querySelector('.model-picker-levels .model-picker-heading small'), null);
  assert.deepEqual(calls, []);
  await click('.model-picker-choice');
  assert.deepEqual(calls, [{ profileId: 'pi', model: { id: 'pi' } }]);
  assert.equal(find('.model-picker-trigger'), trigger);
  assert.match(trigger.textContent!, /Pi model/);
  assert.ok(find('.model-picker-panel .model-picker-fixed'));
});
test('Goal supports effort updates, visible keyboard shortcuts, and decoupled footer', async (t) => {
  const { calls } = await fixture(t, 'goal');
  await click('.model-picker-level');
  assert.deepEqual(calls, [{ profileId: 'codex', model: { id: 'm0', reasoningEffort: 'low' } }]);
  assert.equal(document.querySelector('.model-picker-footer button[aria-haspopup]'), null);
  await click('.model-picker-more');
  await key('9', { metaKey: true });
  assert.deepEqual(calls[1], { profileId: 'codex', model: { id: 'm8', reasoningEffort: 'low' } });
  assert.ok(find('.model-picker-panel'));
  await key('1', { ctrlKey: true });
  assert.deepEqual(calls[2], { profileId: 'codex', model: { id: 'm0', reasoningEffort: 'low' } });
});
test('Managed sidechat selects a model on another runtime in place', async (t) => {
  const { calls } = await fixture(t, 'history', models, ['codex', 'pi']);
  await click('[aria-label="Pi"]');
  assert.deepEqual(calls, []);
  await click('.model-picker-choice');
  assert.deepEqual(calls, [{ profileId: 'pi', model: { id: 'pi' } }]);
  assert.ok(find('.model-picker-panel'));
});
test('History locks other profiles, Escape clears search before dismissing', async (t) => {
  const { calls } = await fixture(t, 'history');
  const pi = find('[aria-label="Pi"]');
  assert.ok(pi.hasAttribute('disabled'));
  assert.match(pi.getAttribute('aria-description')!, /cannot switch/);
  const input = find('input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'no-such-model',
    );
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  assert.match(document.body.textContent!, /No matching models/);
  await key('Escape');
  assert.ok(find('.model-picker-choice'));
  await key('Escape');
  assert.equal(document.querySelector('.model-picker-panel'), null);
  assert.deepEqual(calls, []);
});

test('sources expand independently and metadata distinguishes custom, company and disabled models', async (t) => {
  const extras = Array.from({ length: 4 }, (_, i) => [
    {
      source: 'custom' as const,
      id: 'c' + i,
      name: 'Company ' + i,
      catalogSource: { id: 'COMPANY' },
      consumptionLabel: '2x',
    },
    {
      source: 'custom' as const,
      id: 's' + i,
      name: 'Service ' + i,
      vendor: 'deepseek.com',
      available: i !== 1,
      unavailableReason: 'No quota',
    },
  ]).flat();
  await fixture(t, 'main', [...models, ...extras]);
  const counts = () =>
    [...document.querySelectorAll('.model-picker-list section')].map(
      (s) => s.querySelectorAll('.model-picker-row').length,
    );
  assert.deepEqual(counts(), [3, 2, 2]);
  assert.equal(document.querySelectorAll('.model-picker-heading .model-picker-more').length, 3);
  await click('.model-picker-more');
  assert.deepEqual(counts(), [9, 2, 2]);
  await click('.model-picker-more');
  const company = find('.model-picker-choice [data-icon="company"]').parentElement!;
  assert.match(company.textContent!, /2x/);
  const custom = find('.model-picker-choice [data-icon="chip"]').parentElement!;
  assert.equal(custom.querySelector('img'), null);
  assert.equal(custom.querySelector('small')?.textContent, 'deepseek.com');
  const off = find('.model-picker-choice[disabled]');
  assert.match(off.textContent!, /No quota/);
  assert.equal(off.getAttribute('data-ui-tooltip'), 'No quota');
  assert.equal(custom.getAttribute('data-ui-tooltip'), null);
  assert.equal(off.parentElement!.querySelector('kbd'), null);
  await act(async () => custom.click());
  assert.ok(find('.model-picker-trigger [data-icon="chip"]'));
  assert.match(find('.model-picker-levels').textContent!, /Fixed level/);
});
test('model click stays open and a preview level commits model and effort together', async (t) => {
  const { calls } = await fixture(t);
  const rows = [...document.querySelectorAll<HTMLElement>('.model-picker-choice')];
  await act(async () => rows[1]!.click());
  assert.match(find('.model-picker-trigger').textContent!, /Model 1.*High/);
  assert.equal(document.querySelector('.model-picker-levels .model-picker-heading small'), null);
  await act(async () => {
    rows[2]!.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
  });
  assert.equal(rows[2]!.parentElement!.getAttribute('data-preview'), 'true');
  assert.equal(calls.length, 1);
  await click('.model-picker-level');
  assert.deepEqual(calls[1], { profileId: 'codex', model: { id: 'm2', reasoningEffort: 'low' } });
  assert.match(find('.model-picker-trigger').textContent!, /Model 2.*Low/);
  assert.equal(rows[2]!.parentElement!.getAttribute('data-selected'), 'true');
  // Focusing a Thinking Level and then hovering another model must keep focus inside the popover.
  const level = find('.model-picker-level');
  const searchInput = find('input');
  let searchFocused = false;
  searchInput.addEventListener('focus', () => {
    searchFocused = true;
  });
  Object.defineProperty(document, 'activeElement', { configurable: true, value: level });
  try {
    await act(async () => {
      rows[1]!.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
    });
  } finally {
    delete (document as unknown as { activeElement?: unknown }).activeElement;
  }
  assert.equal(searchFocused, true);
  await key('2', { ctrlKey: true });
  assert.deepEqual(calls[2], { profileId: 'codex', model: { id: 'm1', reasoningEffort: 'low' } });
});
test('standalone PermissionMenu arrows wrap and Home and End focus the endpoints', async (t) => {
  const root = createRoot(find('#app'));
  t.after(async () => {
    await act(async () => root.unmount());
  });
  await act(async () =>
    root.render(
      <PermissionMenu
        label="Permission"
        icon="shield"
        danger={false}
        busy={false}
        disabled={false}
        onOpen={stub}
      >
        {(close) =>
          (['ask', 'auto', 'full'] as const).map((level) => (
            <button
              key={level}
              type="button"
              role="menuitemradio"
              aria-checked={level === 'ask'}
              className={level === 'full' ? 'danger' : ''}
              onClick={close}
            >
              {level}
            </button>
          ))
        }
      </PermissionMenu>,
    ),
  );
  await click('.permission-trigger');
  await new Promise((resolve) => setTimeout(resolve, 10));
  const items = [...document.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]')];
  let focused = 0;
  items.forEach((item, index) =>
    item.addEventListener('focus', () => {
      focused = index;
    }),
  );
  for (const [key, index] of [
    ['ArrowDown', 1],
    ['End', 2],
    ['ArrowDown', 0],
    ['ArrowUp', 2],
    ['Home', 0],
  ] as const) {
    await act(async () => {
      items[focused]!.dispatchEvent(
        Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key }),
      );
    });
    assert.equal(focused, index);
  }
});

test('a diagonal path across other rows preserves the intended preview until the inspector', async (t) => {
  await fixture(t);
  const rows = [...document.querySelectorAll<HTMLElement>('.model-picker-choice')];
  const inspector = find('.model-picker-levels');
  Object.defineProperty(inspector, 'getBoundingClientRect', {
    value: () => ({ top: 0, bottom: 384, left: 376 }),
  });
  const point = (index: number, clientX: number, clientY: number) =>
    act(async () => {
      rows[index]!.dispatchEvent(
        Object.assign(new window.Event('pointermove', { bubbles: true }), {
          clientX,
          clientY,
          pointerType: 'mouse',
        }),
      );
    });
  await point(4, 100, 234);
  await point(3, 175, 198);
  await point(2, 250, 162);
  assert.equal(rows[4]!.parentElement!.getAttribute('data-preview'), 'true');
  await act(async () => {
    rows[2]!.dispatchEvent(
      Object.assign(new window.Event('pointerout', { bubbles: true }), {
        relatedTarget: inspector,
      }),
    );
  });
  await new Promise((resolve) => setTimeout(resolve, 230));
  assert.equal(rows[4]!.parentElement!.getAttribute('data-preview'), 'true');
  await point(2, 100, 162);
  assert.equal(rows[2]!.parentElement!.getAttribute('data-preview'), 'true');
});

test('comparison spans harnesses and only applies the chosen side after an explicit click', async (t) => {
  const { calls } = await fixture(t);
  await click('.model-compare-toggle');
  await key('1', { metaKey: true });
  assert.match(find('.model-comparison-hint').textContent!, /Model 0/);
  await click('[aria-label="Pi"]');
  await click('.model-picker-choice');
  assert.equal(document.querySelectorAll('.model-comparison-column').length, 2);
  assert.match(find('.model-comparison').textContent!, /Model 0.*Pi model/);
  assert.ok(
    find('.model-comparison-column:first-child .model-comparison-apply').hasAttribute('disabled'),
  );
  assert.deepEqual(calls, []);
  await click('.model-comparison-column:last-child .model-comparison-apply');
  assert.deepEqual(calls, [{ profileId: 'pi', model: { id: 'pi' } }]);
  assert.equal(document.querySelector('.model-comparison'), null);
});

test('comparison levels are provisional and preserve the execution identity without display metadata', async (t) => {
  const custom: RuntimeModel = {
    id: 'external',
    configurationId: 'custom-provider',
    provider: 'demo',
    name: 'Studio',
    source: 'custom',
    budgetLabel: 'Local budget',
    reasoningEfforts: ['low', 'high'],
  };
  const { calls } = await fixture(t, 'main', [models[0]!, custom]);
  await click('.model-compare-toggle');
  await key('1', { ctrlKey: true });
  await key('2', { ctrlKey: true });
  assert.match(find('.model-comparison').textContent!, /Local budget/);
  await click('.model-comparison-column:last-child .model-comparison-efforts button:last-child');
  assert.deepEqual(calls, []);
  await click('.model-comparison-column:last-child .model-comparison-apply');
  assert.deepEqual(calls, [
    {
      profileId: 'codex',
      model: {
        id: 'external',
        configurationId: 'custom-provider',
        provider: 'demo',
        reasoningEffort: 'high',
      },
    },
  ]);
});

test('unavailable models can be inspected but cannot be applied, and replacement keeps the other side', async (t) => {
  const { calls } = await fixture(
    t,
    'history',
    [
      models[0]!,
      {
        id: 'blocked',
        name: 'Blocked',
        available: false,
        unavailableReason: 'Provider paused',
        source: 'native',
      },
    ],
    [],
  );
  await click('.model-compare-toggle');
  await click('.model-picker-choice');
  await click('.model-picker-row:last-child .model-picker-choice');
  assert.match(find('.model-comparison').textContent!, /Provider paused/);
  assert.ok(
    find('.model-comparison-column:last-child .model-comparison-apply').hasAttribute('disabled'),
  );
  await click('.model-comparison-column:last-child .model-comparison-header button');
  assert.match(find('.model-comparison-hint').textContent!, /Model 0/);
  await click('.model-compare-toggle');
  assert.equal(document.querySelector('.model-comparison-hint'), null);
  assert.deepEqual(calls, []);
});

test('stale groups, loading catalogs and profiles removed from the side chat allowlist cannot be reused', async () => {
  const { comparisonPin, resolveComparison } = await import('./model-comparison.js');
  const { pickerSections } = await import('./model-picker-groups.js');
  const section = pickerSections(models, 'Codex')[0]!;
  const group = section.groups[0]!;
  const pin = comparisonPin(
    { ...group, profileId: 'codex', key: JSON.stringify(['codex', section.id, group.id]) },
    profiles[0]!,
  );
  assert.ok(resolveComparison(pin, profiles, catalogs));
  assert.equal(resolveComparison(pin, [profiles[1]!], catalogs), undefined);
  assert.equal(
    resolveComparison(pin, [{ ...profiles[0]!, hostId: 'new-host' }], catalogs),
    undefined,
  );
  assert.equal(
    resolveComparison(
      pin,
      profiles,
      new Map(catalogs).set('codex', { profileId: 'codex', loading: true, items: models }),
    ),
    undefined,
  );
  const changed = [{ ...models[0]!, available: false }, ...models.slice(1)];
  assert.equal(
    resolveComparison(
      pin,
      profiles,
      new Map(catalogs).set('codex', { profileId: 'codex', loading: false, items: changed }),
    ),
    undefined,
  );
});

test('comparison selects the exact variant of a grouped model, dropping its display metadata', async (t) => {
  const variants: RuntimeModel[] = ['fast', 'deep'].map((name) => ({
    id: name,
    name,
    groupLabel: 'Writer',
    groupKey: 'writer',
    levelLabel: name,
    levelKey: name,
    source: 'native',
    consumptionLabel: name === 'fast' ? '1×' : '2×',
  }));
  const { calls } = await fixture(t, 'goal', [models[0]!, ...variants]);
  await click('.model-compare-toggle');
  await key('1', { metaKey: true });
  await key('2', { metaKey: true });
  const target = '.model-comparison-column:last-child ';
  await click(target + '.model-comparison-efforts button:last-child');
  assert.equal(find(target + 'code').textContent, 'deep');
  assert.match(find(target + '.model-comparison-facts').textContent!, /2×/);
  assert.deepEqual(calls, []);
  await click(target + '.model-comparison-apply');
  assert.deepEqual(calls, [{ profileId: 'codex', model: { id: 'deep' } }]);
});
