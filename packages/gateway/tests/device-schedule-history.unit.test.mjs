import assert from 'node:assert/strict';
import test from 'node:test';
import { isDirectAccessRouteAllowed } from '../dist/index.js';

test('paired devices may read the run history for one schedule without gaining write routes', () => {
  const id = 'a'.repeat(64);
  const path = '/v1/schedules/' + id;
  assert.equal(isDirectAccessRouteAllowed('GET', path + '/runs'), true);
  assert.equal(isDirectAccessRouteAllowed('GET', '/v1/schedules/plan-1/runs'), true);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal(isDirectAccessRouteAllowed(method, path + '/runs'), false);
    assert.equal(isDirectAccessRouteAllowed(method, path + '/edit'), false);
  }
  for (const route of [
    path,
    path + '/edit',
    path + '/runs/',
    path + '/runs/item',
    '/v1/schedules//runs',
    '/v1/schedules/a%2Fb/runs',
    '/v1/schedules/' + 'x'.repeat(129) + '/runs',
  ]) {
    assert.equal(isDirectAccessRouteAllowed('GET', route), false, route);
  }
});
