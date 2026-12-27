import assert from 'node:assert/strict';
import test from 'node:test';
import { tableSeries, compareTableRows } from '@hi-harness/client-sdk';
import { parseMarkdownBlocks } from '../dist/ui/markdown.js';

test('use the parsed table and retain only complete numeric columns', () => {
  const [block] = parseMarkdownBlocks(
    '| Team | Share | Spend | Mixed | Left |\n|---|---|---|---|---|\n|Aa\\|B|0.1%|$0.30|2%|3|\n|C|0.3%|−$0.10|1|',
  );
  const list = tableSeries(block.headers, block.rows);
  assert.deepEqual(
    list.map((s) => s.title),
    ['Share', 'Spend'],
  );
  const options = { ranked: false, baseline: 'Aa|B', page: 0 };
  const percent = compareTableRows(list[0], options);
  assert.equal(percent.points, true);
  assert.deepEqual(
    percent.rows.map((r) => [r.raw, r.delta]),
    [
      ['0.1%', '0'],
      ['0.3%', '+0.2'],
    ],
  );
  const money = compareTableRows(list[1], options);
  assert.equal(money.zero, 100);
  assert.equal(money.rows[1].delta, '−$0.4');
  assert.equal(money.rows[1].width, 100);
});

test('rank stably across pages and use the entire series to scale signed bars', () => {
  const rows = [-2, 3, 3, 1, 4, 0, 2, -3, 7].map((value, i) => ['T' + i, String(value)]);
  const [series] = tableSeries(['Team', 'Change'], rows);
  const first = compareTableRows(series, { ranked: false, page: 0 });
  assert.equal(first.zero, 30);
  assert.equal(first.rows[0].left, 10);
  assert.equal(first.rows[0].width, 20);
  assert.equal(first.rows[5].width, 0);
  const last = compareTableRows(series, { ranked: false, page: 99 });
  assert.equal(last.page, 1);
  assert.deepEqual(last.rows, [{ label: 'T8', raw: '7', delta: undefined, left: 30, width: 70 }]);
  const ranked = compareTableRows(series, { ranked: true, page: 0, baseline: 'T7' });
  assert.deepEqual(
    ranked.rows.slice(0, 4).map((r) => r.label),
    ['T8', 'T4', 'T1', 'T2'],
  );
  assert.equal(ranked.rows[0].delta, '+10');
  assert.equal(series.rows[0].label, 'T0');
  assert.equal(
    compareTableRows(series, { ranked: false, page: 0, baseline: 'gone' }).baseline,
    undefined,
  );
});

test('zero spans and precision limits have well-defined values', () => {
  const [zero] = tableSeries(
    ['Name', 'Score'],
    [
      ['a', '0'],
      ['b', '-0'],
    ],
  );
  assert.ok(
    compareTableRows(zero, { page: 0, ranked: true }).rows.every(
      (r) => r.left === 0 && r.width === 0,
    ),
  );
  const [limits] = tableSeries(
    ['Name', 'Price'],
    [
      ['a', '-€999999999.99999'],
      ['b', '€999999999.99999'],
    ],
  );
  assert.equal(
    compareTableRows(limits, { page: 0, ranked: false, baseline: 'a' }).rows[1].delta,
    '+€1999999999.99998',
  );
});

test('decline ambiguous, rich, mixed or oversized input without partial comparisons', () => {
  const h = ['Team', 'Size'];
  for (const cell of [
    '1,000',
    '1e9',
    '013',
    '1_000',
    '--1',
    '1%',
    '2 kg',
    '$2',
    '[2](x)',
    '**4**',
    'N/A',
    '1.234567',
    '1234567890',
    '',
    '5'.repeat(150),
  ]) {
    assert.deepEqual(
      tableSeries(h, [
        ['A', cell],
        ['B', '1'],
      ]),
      [],
    );
  }
  assert.deepEqual(
    tableSeries(h, [
      ['A', '2'],
      ['A', '3'],
    ]),
    [],
  );
  assert.deepEqual(tableSeries(h, [['A', '2'], ['B']]), []);
  assert.deepEqual(
    tableSeries(h, [
      ['[secret](link)', '1'],
      ['B', '2'],
    ]),
    [],
  );
  assert.deepEqual(
    tableSeries(
      [...h, 'Size'],
      [
        ['A', '2', '3'],
        ['B', '1', '4'],
      ],
    ),
    [],
  );
  assert.deepEqual(
    tableSeries(
      h,
      Array.from({ length: 61 }, (_, i) => [String(i), '2']),
    ),
    [],
  );
});
