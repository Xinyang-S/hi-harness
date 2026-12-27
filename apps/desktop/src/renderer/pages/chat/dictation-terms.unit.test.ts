import assert from 'node:assert/strict';
import { desktopStorageScope, rememberIdentity } from '../../host/account-client.js';
import test from 'node:test';
import {
  appendDictation,
  applyTermMatches,
  dictationMatches,
  duplicateTerm,
  saveTerms,
  termSnapshot,
  validTerm,
} from './dictation-terms.js';

const spelling = { heard: 'harness', written: 'Harness' };
const full = { heard: 'hi harness', written: 'hi-harness' };

test('match the longest literal form once without matching within a word or changing offsets', () => {
  const text = '👋 Hi HARNESS, hi harness! preharness Harness harness_2 harness3.';
  const { matches, limited } = dictationMatches(text, [spelling, full]);
  assert.equal(limited, false);
  assert.deepEqual(
    matches.map((m) => text.slice(m.start, m.end)),
    ['Hi HARNESS', 'hi harness'],
  );
  assert.equal(applyTermMatches(text, matches, new Set()), text);
  const corrected = applyTermMatches(text, matches, new Set([matches[1]!.start]));
  assert.equal(
    appendDictation('hi harness', corrected),
    'hi harness\n👋 Hi HARNESS, hi-harness! preharness Harness harness_2 harness3.',
  );
  assert.equal(appendDictation('', corrected), corrected);
  assert.equal(appendDictation('existing', ''), 'existing');
});
test('match CJK and punctuation without cascading replacements or interpreting templates', () => {
  const text = '用海纳和c++测试海纳';
  const { matches } = dictationMatches(text, [
    { heard: '海纳', written: 'C++' },
    { heard: 'c++', written: '$&' },
  ]);
  assert.equal(
    applyTermMatches(text, matches, new Set(matches.map((m) => m.start))),
    '用C++和$&测试C++',
  );
});
test('cap suggestions without dropping the rest of the transcript', () => {
  const text = 'harness '.repeat(51);
  const { matches, limited } = dictationMatches(text, [spelling]);
  assert.equal(limited, true);
  assert.equal(matches.length, 50);
  assert.equal(
    applyTermMatches(text, matches, new Set(matches.map((m) => m.start))),
    'Harness '.repeat(50) + 'harness ',
  );
  assert.equal(dictationMatches(text.slice(8), [spelling]).limited, false);
});
test('reject control characters, reference delimiters and damaged local data', () => {
  for (const value of ['', '  ', 'a\nb', 'a\uFFFCb', 'a\u202eb', 'a'.repeat(81)])
    assert.equal(validTerm('abc', value), false);
  assert.equal(duplicateTerm([spelling], 'HARNESS'), true);
  for (const raw of [
    '{',
    'true',
    '[{}]',
    JSON.stringify([spelling, spelling]),
    JSON.stringify(Array(51).fill(full)),
  ]) {
    assert.throws(() => termSnapshot({ getItem: () => raw }, 'test'));
  }
});
test('save only terms, reject stale snapshots and clear just this scope', () => {
  const data = new Map<string, string>([['other', '[]']]);
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
  const snapshot = termSnapshot(storage, 'current');
  assert.equal(saveTerms(storage, snapshot, [spelling]), true);
  assert.equal(saveTerms(storage, snapshot, [full]), false);
  assert.equal(data.get('current'), JSON.stringify([spelling]));
  const current = termSnapshot(storage, 'current');
  assert.throws(() => saveTerms(storage, current, [full, full]));
  assert.equal(saveTerms(storage, current, []), true);
  assert.deepEqual([...data], [['other', '[]']]);
});
test('desktop storage follows the service, tenant, account and assistant across login revisions', (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { dispatchEvent: () => true },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  function scope(
    serviceId = 'one',
    tenantId = 'a',
    accountId = 'b',
    agentId = 'c',
    revision = 'login',
  ) {
    rememberIdentity({
      serviceId,
      session: {
        account: {
          accountId,
          tenantId,
          username: 'user',
          displayName: 'Display',
          kind: 'registered',
        },
        agent: { accountId, agentId, name: 'Assistant', createdAt: '' },
      },
      revision,
    });
    return desktopStorageScope();
  }
  const initial = scope();
  assert.equal(initial, JSON.stringify(['one', 'a', 'b', 'c']));
  assert.equal(scope('one', 'a', 'b', 'c', 'renewed'), initial);
  assert.equal(
    new Set([
      initial,
      scope('two'),
      scope('one', 'new'),
      scope('one', 'a', 'new'),
      scope('one', 'a', 'b', 'new'),
    ]).size,
    5,
  );
  assert.equal(scope(''), null);
  rememberIdentity({ session: null, revision: null });
  assert.equal(desktopStorageScope(), null);
});
