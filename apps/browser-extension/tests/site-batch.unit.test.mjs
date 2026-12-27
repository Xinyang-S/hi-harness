import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewSiteBatch, mergeSiteBatch, siteBatchLimit } from '../dist/site-batch.js';

test('previews the exact saved domains without retaining paths, query strings, ports or fragments', () => {
  const raw = [
    'https://EXAMPLE.com.:8040/private?note=hidden#redacted',
    'example.com',
    '例子.测试:8443',
    'XN--FSQU00A.XN--0ZWM56D',
    '[::1]:9911',
    '127.0.0.1:8080',
    'localhost',
  ].join('\r\n');
  const result = reviewSiteBatch(raw, []);
  assert.deepEqual(result.additions, [
    'example.com',
    'xn--fsqu00a.xn--0zwm56d',
    '[::1]',
    '127.0.0.1',
    'localhost',
  ]);
  assert.equal(result.rows[1].status, 'siteBatchDuplicate');
  assert.equal(result.rows[3].status, 'siteBatchDuplicate');
  assert.equal(result.invalid, false);
  assert.doesNotMatch(JSON.stringify(result), /private|hidden|redacted|:8040|:8443|:9911|:8080/);
  assert.deepEqual(mergeSiteBatch(result.additions, [], []), result.additions.slice().sort());
});

test('preserves explicit rules and resolves parent coverage regardless of input order', () => {
  const existing = ['keep.example.org', 'work.example.com'];
  const raw = [
    'old.sub.example.org',
    'a.work.example.com',
    'notexample.org',
    'example.org',
    'sub.example.org',
    'EXAMPLE.ORG.',
  ];
  const plan = reviewSiteBatch(raw.join('\n'), existing);
  assert.deepEqual(plan.additions, ['notexample.org', 'example.org']);
  assert.deepEqual(plan.rows[0], {
    line: 1,
    domain: 'old.sub.example.org',
    status: 'siteBatchCovered',
    coveredBy: 'example.org',
  });
  assert.equal(plan.rows[1].coveredBy, 'work.example.com');
  assert.equal(plan.rows[1].status, 'siteBatchExisting');
  assert.equal(plan.rows[4].coveredBy, 'example.org');
  assert.equal(plan.rows[5].status, 'siteBatchDuplicate');
  assert.deepEqual(
    reviewSiteBatch(raw.slice().reverse().join('\n'), existing).additions.sort(),
    plan.additions.slice().sort(),
  );
  assert.deepEqual(mergeSiteBatch(plan.additions, existing, existing), [
    'example.org',
    'keep.example.org',
    'notexample.org',
    'work.example.com',
  ]);
  assert.deepEqual(existing, ['keep.example.org', 'work.example.com']);
});

test('rejects invalid addresses with line numbers and no echoed contents', () => {
  for (const value of [
    '*.example.org',
    'file:///private.txt',
    'https://name:pass@example.com',
    'https://invalid hostname',
    'C:/folder/name',
    'bad..org',
    'foo\\bar.org',
    'bad.org:999999',
    '//bad.org',
    'chrome://settings',
    '<a>',
    '-example.org',
    'a'.repeat(64) + '.org',
  ]) {
    const result = reviewSiteBatch('a.org\n\n  ' + value + '\n', []);
    assert.equal(result.invalid, true, value);
    assert.deepEqual(result.rows[1], { line: 3, status: 'invalidSite' });
  }
});
test('enforces both limits without accepting a truncated list', () => {
  const hosts = Array.from({ length: siteBatchLimit }, (_, i) => i + '.example.org');
  assert.equal(reviewSiteBatch(hosts.join('\n'), []).additions.length, siteBatchLimit);
  assert.throws(() => reviewSiteBatch([...hosts, 'extra.org'].join('\n'), []), /siteBatchTooLarge/);
  assert.throws(() => reviewSiteBatch('x'.repeat(32769), []), /siteBatchTooLarge/);
  assert.deepEqual(reviewSiteBatch(' \n\t', []).rows, []);
});
test('a stale preview cannot overwrite changes made from another window', () => {
  const current = ['existing.org'];
  assert.throws(() => mergeSiteBatch(['a.org'], [], current), /siteBatchChanged/);
  assert.throws(() => mergeSiteBatch(['a.org'], ['old.org'], current), /siteBatchChanged/);
  assert.deepEqual(current, ['existing.org']);
});
test('the worker accepts only canonical new rules and rejects partial batches', () => {
  const current = ['existing.org'];
  for (const domains of [
    [],
    null,
    ['EXAMPLE.ORG'],
    ['a.org', 'a.org'],
    ['a.org', 'b.a.org'],
    ['a.org', 17],
    ['https://a.org/path'],
    ['a.org', 'existing.org'],
    ['sub.existing.org'],
    ['a.org\nb.org'],
    Array(101).fill('a.org'),
  ]) {
    assert.throws(() => mergeSiteBatch(domains, current, current), /invalidSite/);
  }
  assert.deepEqual(current, ['existing.org']);
});
