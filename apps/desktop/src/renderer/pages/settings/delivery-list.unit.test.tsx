import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProactiveDeliveryHistory } from '@hi-harness/contracts';
import { t } from '../../i18n/locale.js';
import { DeliveryList, type DeliveryFilter } from './delivery-list.js';

const createdAt = '2026-09-07T10:00:00Z';
const history: ProactiveDeliveryHistory = {
  scanned: 9,
  items: [
    {
      createdAt,
      status: 'deferred',
      writtenAt: createdAt,
      reason: 'quiet_hours',
      nextReviewAt: '2026-09-07T16:00:00Z',
      subject: 'event',
    },
    { createdAt, status: 'written', decision: 'inapp', subject: 'goal' },
    {
      createdAt,
      status: 'written',
      desktop: { channel: 'desktop_notification', state: 'unknown_outcome' },
      subject: 'task',
    },
    {
      createdAt,
      status: 'written',
      desktop: { channel: 'companion_bubble', state: 'suppressed' },
      reason: 'viewing',
      subject: 'task',
    },
  ],
};
const render = (filter: DeliveryFilter, data = history) =>
  renderToStaticMarkup(<DeliveryList history={data} filter={filter} />);

test('deferred alerts can already have a chat write and show a separate review time', () => {
  const delayed = render('delayed');
  assert.ok(delayed.includes(t('settings.deliveries.result', { shown: 1, total: 4, scanned: 9 })));
  assert.ok(delayed.includes(t('settings.deliveries.why.quiet_hours')));
  assert.equal(delayed.match(/GMT/g)?.length, 3);
});

test('history separates unconfirmed receipts from silent and chat-only updates', () => {
  const quiet = render('quiet');
  assert.ok(quiet.includes(t('settings.deliveries.via.inapp')));
  assert.ok(quiet.includes(t('settings.deliveries.why.viewing')));
  assert.ok(!quiet.includes(t('settings.deliveries.state.unknown_outcome')));
  const issue = render('problem');
  assert.ok(issue.includes(t('settings.deliveries.state.unknown_outcome')));
  assert.ok(issue.includes(t('settings.deliveries.result', { shown: 1, total: 4, scanned: 9 })));
  assert.ok(
    render('quiet', { scanned: 1, items: history.items.slice(0, 1) }).includes(
      t('settings.deliveries.none'),
    ),
  );
  assert.ok(render('all', { scanned: 2, items: [] }).includes(t('settings.deliveries.empty')));
});
