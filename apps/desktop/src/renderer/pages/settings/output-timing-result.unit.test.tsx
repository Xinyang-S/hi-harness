import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OutputTimingPreview } from '@hi-harness/contracts';
import { t } from '../../i18n/locale.js';
import { OutputTimingResult } from './output-timing-result.js';

const preview: OutputTimingPreview = {
  at: '2026-11-01T05:30:00.000Z',
  observedAt: '2026-11-01T05:00:00.000Z',
  timezone: 'America/New_York',
  remaining: 7,
  dailyLimit: 12,
};
const render = (patch: Partial<OutputTimingPreview>) =>
  renderToStaticMarkup(<OutputTimingResult preview={{ ...preview, ...patch }} />);

test('a timing preview distinguishes both occurrences on the service clock', () => {
  const quiet = render({
    delay: { reason: 'quiet_hours', nextReviewAt: '2026-11-01T06:30:00.000Z' },
  });
  assert.ok(quiet.includes(t('settings.output.timing.quiet_hours')));
  assert.match(quiet, /America\/New_York/);
  // Chinese and English place the GMT offset on different sides of the clock.
  assert.match(quiet, /01:30:00.*01:30:00/);
  assert.match(quiet, /GMT-4.*GMT-5/);
  assert.ok(quiet.includes(t('settings.output.timing.remaining', { remaining: 7, limit: 12 })));
});

test('a zero daily limit has no promised resumption, and unknown time zones fall back to instants', () => {
  const disabled = render({
    dailyLimit: 0,
    remaining: 0,
    delay: { reason: 'daily_limit', nextReviewAt: '2026-11-02T05:00:00.000Z' },
  });
  assert.ok(disabled.includes(t('settings.output.timing.off')));
  assert.ok(!disabled.includes(t('settings.output.timing.daily_limit')));
  const allowed = render({ timezone: 'Unknown/Zone' });
  assert.ok(allowed.includes(t('settings.output.timing.allowed')));
  assert.ok(allowed.includes(preview.at));
});
