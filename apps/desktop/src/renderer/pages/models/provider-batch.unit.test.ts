import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareProviderBatch } from './provider-batch.js';

const endpoint = 'https://example.test/v1';
const key = 'synthetic-only';
test('review separates existing IDs and duplicate lines without retaining the typed key', () => {
  const base = {
    id: 'one',
    revision: 2,
    model: 'one',
    name: 'First',
    baseUrl: endpoint,
    protocol: 'responses' as const,
    hasApiKey: true,
  };
  const result = prepareProviderBatch(
    endpoint + '/',
    'responses',
    ' one\r\ntwo\n two \nthree\n',
    key,
    [
      base,
      { ...base, model: 'two', protocol: 'chat-completions' },
      { ...base, model: 'three', baseUrl: 'https://different.test/v1' },
    ],
  );
  assert.deepEqual(result, {
    baseUrl: endpoint + '/',
    protocol: 'responses',
    additions: ['two', 'three'],
    existing: ['one'],
    repeats: 1,
  });
  assert.ok(!JSON.stringify(result).includes(key));
});

test('invalid input stays out of the review, including a key pasted into another field', () => {
  for (const [url, lines] of [
    ['file:///samples', 'model'],
    ['https://user@sample.test', 'model'],
    [endpoint + '?query=true', 'one'],
    [endpoint, ' '],
    [endpoint, 'x'.repeat(257)],
    [endpoint, Array(51).fill('x').join('\n')],
    [endpoint, key],
    [endpoint + '/' + key, 'one'],
  ] as const) {
    const review = prepareProviderBatch(url, 'responses', lines, key, []);
    assert.ok(review.error);
    assert.ok(!JSON.stringify(review).includes(key));
  }
});
