import test from 'node:test';
import assert from 'node:assert/strict';
import { actionMatcher, indexAction } from '../src/action-search.js';

const page = new URL('https://docs.example.com/hidden?private=token#fragment');
const item = {
  command: 'remember',
  note: 'Gather launch dates',
  taskId: 'private-task',
  source: {
    title: 'Release guide',
    quote: 'Résumé of the ＰＬＡＮ.\n  提交  报告！',
    location: { heading: 'Delivery options' },
  },
};
const row = indexAction(item, page);

test('history search matches a literal phrase across line breaks, scripts, casing and full-width forms', () => {
  for (const query of [
    'plan. 提交',
    '提交 报告!',
    're\u0301sume\u0301',
    ' LAUNCH ',
    'guide',
    'delivery',
    'EXAMPLE.COM',
  ]) {
    assert.ok(actionMatcher(query, '', '')(row), query);
  }
  assert.equal(actionMatcher('.*', '', '')(row), null);
  assert.ok(actionMatcher('plan', '', '')(row).includes('ＰＬＡＮ'));
  assert.equal(actionMatcher('', '', '')(row), '');
});

test('site and command filters intersect and keep local files separate from unlinked notes', () => {
  assert.equal(actionMatcher('', 'remember', 'docs.example.com')(row), '');
  assert.equal(actionMatcher('', 'remember', 'example.com')(row), null);
  assert.equal(actionMatcher('', 'translate', 'docs.example.com')(row), null);
  const file = indexAction(item, new URL('file:///users/local/brief.txt'));
  assert.equal(actionMatcher('', 'remember', 'file:')(file), '');
  const note = indexAction({ command: 'send', note: 'offline' }, null);
  assert.equal(actionMatcher('OFFLINE', 'send', 'none:')(note), 'offline');
  assert.equal(actionMatcher('', 'send', 'file:')(note), null);
});

test('the local index excludes URL paths and query data, file paths and task identifiers', () => {
  for (const query of ['private-task', 'private=token', 'fragment', 'hidden']) {
    assert.equal(actionMatcher(query, '', '')(row), null);
  }
  const file = indexAction(item, new URL('file:///users/local/brief.txt'));
  assert.equal(actionMatcher('brief.txt', '', '')(file), null);
});

test('a long quotation yields a bounded plain text excerpt without splitting surrogate pairs', () => {
  const source = { quote: '😀'.repeat(10000) + '<html>' + '😀'.repeat(10000) };
  const record = indexAction({ command: 'explain', source }, page);
  const excerpt = actionMatcher('<html>', 'explain', '')(record);
  assert.ok(excerpt.includes('<html>'));
  assert.ok(excerpt.length < 125 && excerpt.isWellFormed());
  assert.ok(excerpt.startsWith('…') && excerpt.endsWith('…'));
  assert.ok(actionMatcher('😀'.repeat(5000), '', '')(record).length < 210);
});
