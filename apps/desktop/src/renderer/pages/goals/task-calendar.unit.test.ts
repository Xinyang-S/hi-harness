import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTaskCalendar, calendarEntries, currentCalendarSelection } from './task-calendar.js';

const task = {
  taskId: 'private-id',
  revision: 2,
  state: 'open',
  worker: 'human',
  title: 'Review draft',
  description: 'private description',
  dueAt: '2027-01-01T00:30:00+08:00',
  checkAt: '2026-12-31T08:00:00Z',
} as const;
const labels = { deadline: 'Due', start: 'Start' };

test('a preview orders instants, treats coincident times as a deadline and skips unusable dates', () => {
  const result = calendarEntries(
    [
      task,
      { ...task, taskId: 'same', checkAt: '2026-12-31T16:30:00Z' },
      { ...task, taskId: 'no-date', checkAt: null, dueAt: null },
      { ...task, taskId: 'bad', checkAt: '2027-01-02T12:00', dueAt: 'invalid' },
      { ...task, taskId: 'done', state: 'done' },
      { ...task, taskId: 'delegate', worker: 'agent' },
      { ...task, taskId: 'running', state: 'in_progress', dueAt: null },
    ],
    labels,
  );
  assert.deepEqual(
    result.map((entry) => entry.summary),
    ['Start · Review draft', 'Start · Review draft', 'Due · Review draft', 'Due · Review draft'],
  );
  assert.equal(result[2]?.time, Date.parse('2026-12-31T16:30:00Z'));
});

test('exports private, non-blocking UTC events with distinct repeatable identities', async () => {
  const rows = calendarEntries([task], labels);
  const file = await buildTaskCalendar(rows, 0);
  assert.ok(file.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(file.endsWith('END:VCALENDAR\r\n'));
  assert.match(file, /DTSTART:20261231T163000Z\r\nSEQUENCE:2/);
  assert.match(file, /DTSTAMP:19700101T000000Z/);
  assert.match(file, /CLASS:PRIVATE\r\nTRANSP:TRANSPARENT/);
  assert.doesNotMatch(file, /private-id|private description|DESCRIPTION|VALARM|DTEND/);
  const ids = (content: string) => content.match(/^UID:.*$/gm);
  assert.equal(new Set(ids(file)).size, 2);
  const edited = calendarEntries([{ ...task, title: 'Updated', revision: 3 }], {
    start: '开始',
    deadline: '截止',
  });
  assert.deepEqual(ids(file), ids(await buildTaskCalendar(edited)));
  await assert.rejects(buildTaskCalendar([]));
});

test('folding honors UTF-8 octets and untrusted text cannot introduce properties', async () => {
  const title = '复核🌍'.repeat(24) + '\\x;y,z\r\nBEGIN:VALARM\nX-TEST:1\rEND:VEVENT\u0000';
  const file = await buildTaskCalendar(
    calendarEntries([{ ...task, title, checkAt: null }], labels),
  );
  for (const line of file.split('\r\n')) {
    assert.ok(Buffer.byteLength(line) <= 75);
    assert.doesNotMatch(line, /[\r\n\u0000]/);
  }
  const unfolded = file.replaceAll('\r\n ', '');
  assert.ok(
    unfolded.includes(
      'SUMMARY:Due · ' +
        '复核🌍'.repeat(24) +
        '\\\\x\\;y\\,z\\nBEGIN:VALARM\\nX-TEST:1\\nEND:VEVENT\r\n',
    ),
  );
  assert.equal(unfolded.match(/^END:VEVENT$/gm)?.length, 1);
});

test('verifies each selected task once and blocks changed, missing or unrelated records', async () => {
  const rows = calendarEntries([task], labels);
  let calls = 0;
  assert.ok(
    await currentCalendarSelection(rows, async () => {
      calls++;
      return task;
    }),
  );
  assert.equal(calls, 1);
  assert.equal(await currentCalendarSelection(rows, async () => ({ ...task, revision: 3 })), false);
  assert.equal(
    await currentCalendarSelection(rows, async () => ({ ...task, taskId: 'other' })),
    false,
  );
  await assert.rejects(
    currentCalendarSelection(rows, async () => {
      throw new Error('not_found');
    }),
  );
});
