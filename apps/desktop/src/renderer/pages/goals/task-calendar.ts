import type { Task } from '@hi-harness/contracts';

type CalendarTask = Pick<
  Task,
  'taskId' | 'revision' | 'title' | 'checkAt' | 'dueAt' | 'state' | 'worker'
>;
type Kind = 'deadline' | 'start';

export interface CalendarEntry {
  taskId: string;
  revision: number;
  kind: Kind;
  time: number;
  summary: string;
}

function instant(source: string | null) {
  if (!source || !/(Z|[+-]\d\d:\d\d)$/i.test(source)) return undefined;
  const time = Date.parse(source);
  if (!Number.isFinite(time) || !/^\d{4}-/.test(new Date(time).toISOString())) return undefined;
  return Math.floor(time / 1000) * 1000;
}

export function calendarEntries(tasks: readonly CalendarTask[], labels: Record<Kind, string>) {
  const entries: CalendarEntry[] = [];
  for (const task of tasks) {
    if (task.worker !== 'human' || (task.state !== 'open' && task.state !== 'in_progress'))
      continue;
    const deadline = instant(task.dueAt);
    const start = instant(task.checkAt);
    const add = (kind: Kind, time: number) => {
      entries.push({
        taskId: task.taskId,
        revision: task.revision,
        kind,
        time,
        summary: labels[kind] + ' · ' + task.title,
      });
    };
    if (deadline !== undefined) add('deadline', deadline);
    if (start !== undefined && start !== deadline) add('start', start);
  }
  return entries.sort((a, b) => a.time - b.time);
}

export async function currentCalendarSelection(
  entries: readonly CalendarEntry[],
  read: (taskId: string) => Promise<Pick<Task, 'taskId' | 'revision'>>,
) {
  const versions = new Map(entries.map(({ taskId, revision }) => [taskId, revision]));
  const selected = [...versions.keys()];
  for (let i = 0; i < selected.length; i += 5) {
    const current = await Promise.all(
      selected.slice(i, i + 5).map(async (id) => {
        const task = await read(id);
        return task.taskId === id && task.revision === versions.get(id);
      }),
    );
    if (!current.every(Boolean)) return false;
  }
  return true;
}

function utc(time: number) {
  return new Date(time)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

const utf8 = new TextEncoder();

// RFC 5545 section 3.1 counts the leading continuation space in the 75 octets.
function fold(line: string) {
  let size = 0;
  let text = '';
  for (const point of line) {
    const length = utf8.encode(point).length;
    if (size + length > 75) {
      text += '\r\n ';
      size = 1;
    }
    text += point;
    size += length;
  }
  return text;
}

function calendarText(value: string) {
  return value
    .replace(/[\\;,]/g, '\\$&')
    .replace(/\r\n?|\n/g, '\\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

async function eventId({ taskId, kind }: CalendarEntry) {
  const digest = await crypto.subtle.digest('SHA-256', utf8.encode(JSON.stringify([taskId, kind])));
  return (
    Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('') +
    '@hi-harness'
  );
}

export async function buildTaskCalendar(entries: readonly CalendarEntry[], now = Date.now()) {
  if (!entries.length) throw new Error('Empty calendar');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//hi harness//Tasks//EN'];
  const stamp = utc(now);
  for (const entry of entries) {
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + (await eventId(entry)),
      'DTSTAMP:' + stamp,
      'DTSTART:' + utc(entry.time),
      'SEQUENCE:' + entry.revision,
      'CLASS:PRIVATE',
      'TRANSP:TRANSPARENT',
      'SUMMARY:' + calendarText(entry.summary),
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR', '');
  const body = lines.map(fold).join('\r\n');
  if (utf8.encode(body).length > 1024 * 1024) throw new Error('Calendar too large');
  return body;
}
