import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { execute } from '../adapters/goal-pages.mjs';
import { grade } from '../graders/goal-pages.mjs';

const input = { title: 'Same title', descriptions: ['A', 'B', 'C'], limit: 2 };
const details = input.descriptions.map((description, i) => ({
  goalId: String(i),
  title: input.title,
  description,
}));
const ids = details.map((item) => item.goalId);
const first = [details[2], details[0]];
const board = {
  ids,
  limit: 2,
  exhausted: true,
  pages: [first, [details[1]]],
  details,
  onTime: true,
};
const observed = (snapshot, predicate) => grade(snapshot, { predicate }, input).observed;

test('same-title readback binds descriptions to creation IDs independent of page order', () => {
  assert.equal(observed(board, 'consistent'), true);
  assert.equal(observed({ ...board, ids: ['0', '0', '2'] }, 'distinct'), false);
  for (const pages of [[first], [first, [details[0]]], [details]]) {
    assert.equal(observed({ ...board, pages }, 'exactly-once'), false);
  }
  const wrong = { ...details[1], description: details[0].description };
  assert.equal(observed({ ...board, pages: [first, [wrong]] }, 'consistent'), false);
  assert.equal(observed({ ...board, details: details.toReversed() }, 'consistent'), false);
  assert.equal(observed({ ...board, onTime: false }, 'consistent'), false);
});

async function read(t, mode) {
  let created = 0;
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    function send(value) {
      res.end(JSON.stringify(value));
    }
    if (req.method === 'POST') return send(details[created++]);
    if (!created) return send({ items: [] });
    if (req.url.startsWith('/v1/goals?')) {
      const cursor = new URL(req.url, 'http://localhost').searchParams.get('cursor');
      if (!cursor) return send({ items: first, nextCursor: 'opaque+/=' });
      if (cursor === 'opaque+/=' && mode !== 'interrupted') {
        return send({ items: [details[1]], nextCursor: mode === 'loop' ? cursor : undefined });
      }
    }
    if (mode === 'loop') return send(details[Number(req.url.split('/').at(-1))]);
    res.writeHead(503).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const captures = [];
  const run = execute({ url: 'http://127.0.0.1:' + server.address().port, token: 'local' }, input, {
    capture: (snapshot) => captures.push(snapshot),
    trace() {},
    window: { deadlineMs: 15000 },
  });
  return { run, captures, requests };
}

test('a repeated opaque cursor fails even if the pages contain every ID', async (t) => {
  const { run, requests } = await read(t, 'loop');
  const { observation } = await run;
  assert.equal(observed(observation, 'exactly-once'), false);
  assert.equal(requests.filter((url) => url.includes('cursor=')).length, 1);
  assert.equal(JSON.stringify(observation).includes('opaque'), false);
});

test('an interrupted list or detail request only seals completed stages', async (t) => {
  for (const mode of ['interrupted', 'detail']) {
    const { run, captures } = await read(t, mode);
    await assert.rejects(run, /503/);
    assert.deepEqual(captures.at(-1).completeByStage, {
      'goal-create': true,
      ...(mode === 'detail' && { 'goal-pages': true }),
    });
  }
});
