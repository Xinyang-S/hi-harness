import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  ChatSnapshot,
  ConversationRun,
  MessageContent,
  RecordedMessage,
} from '@hi-harness/contracts';
import { collectEdits, compareEdits, readEdits, type History } from './edit-overlap.js';

function history(): History {
  return { edits: [], runs: 0, excluded: 0, unavailable: 0, limited: false };
}
function msg(role: RecordedMessage['role'], part: MessageContent) {
  return { role, content: [part] } as RecordedMessage;
}
const call = (callId: string, values: string[], name = 'fileChange') =>
  msg('assistant', { type: 'tool_call', name, callId, arguments: JSON.stringify(values) });
const result = (callId: string, isError = false) =>
  msg('tool', {
    type: 'tool_result',
    name: 'fileChange',
    callId,
    isError,
    content: 'Private diff',
  });
const detail = (...messages: RecordedMessage[]) =>
  ({
    conversationId: 'a',
    runId: 'r',
    sessionId: 's',
    startedAt: '2026-09-01T15:00:00Z',
    messages,
  }) as ConversationRun;

test('only paired successful fileChange calls count once per path and retain no patch text', () => {
  const h = history();
  collectEdits(
    detail(
      call('a', ['a.ts', 'a.ts', 'b.ts']),
      call('b', ['b.ts']),
      result('b'),
      result('a'),
      call('fail', ['failed']),
      result('fail', true),
      call('unfinished', ['unsent']),
      call('cmd', ['shell'], 'commandExecution'),
      msg('assistant', { type: 'text', text: 'changed c.ts' }),
    ),
    h,
  );
  assert.deepEqual(
    h.edits.map((edit) => [edit.path, edit.count]),
    [
      ['a.ts', 1],
      ['b.ts', 2],
    ],
  );
  assert.equal(h.excluded, 2);
  assert.ok(!JSON.stringify(h).includes('Private'));
});

test('ambiguous, truncated and mismatched records never infer an edit, including across runs', () => {
  const h = history();
  collectEdits(
    detail(
      msg('assistant', {
        type: 'tool_call',
        name: 'fileChange',
        callId: 'cut',
        arguments: '["partial…',
      }),
      result('cut'),
      call('dup', ['a']),
      call('dup', ['b']),
      result('dup'),
      call('mixed', ['c']),
      result('mixed'),
      result('mixed', true),
      call('bad', ['a\nb']),
      result('bad'),
      call('empty', []),
      result('empty'),
      result('other'),
      call('missing', ['d']),
    ),
    h,
  );
  collectEdits(detail(result('missing')), h);
  assert.equal(h.edits.length, 0);
  assert.equal(h.excluded, 8);
});

test('matching names is opt-in, case sensitive and retains collisions on each side', () => {
  const left = history(),
    right = history();
  collectEdits(
    detail(
      call('a', ['/repo/shared', 'C:\\one\\same.ts', '/dir/same.ts', '/dir/Case']),
      result('a'),
    ),
    left,
  );
  collectEdits(
    detail(call('b', ['/repo/shared', '/other/same.ts', '/dir/case']), result('b')),
    right,
  );
  const both = (name: boolean) =>
    compareEdits(left, right, name).filter((g) => g.left.length && g.right.length);
  assert.deepEqual(
    both(false).map((g) => g.key),
    ['/repo/shared'],
  );
  const names = both(true);
  assert.equal(names.length, 2);
  assert.deepEqual(
    names.find((g) => g.key === 'same.ts')?.left.map((e) => e.path),
    ['C:\\one\\same.ts', '/dir/same.ts'],
  );
});

test('caps unique paths and still counts earlier edits to included files', () => {
  const h = history();
  collectEdits(
    detail(
      call(
        'many',
        Array.from({ length: 121 }, (_, i) => String(i)),
      ),
      result('many'),
    ),
    h,
  );
  collectEdits(detail(call('one', ['1']), result('one')), h);
  assert.equal(h.edits.length, 120);
  assert.equal(h.edits[1]?.count, 2);
  assert.ok(h.limited);
});

function snapshot() {
  return {
    conversationId: 'a',
    purpose: 'history',
    sessions: [
      { sessionId: 's', kind: 'codex' },
      { sessionId: 'p', kind: 'pi' },
    ],
    runs: ['1', '2', '3', '4', '5', 'pi'].map((runId) => ({
      runId,
      sessionId: runId === 'pi' ? 'p' : 's',
    })),
  } as ChatSnapshot;
}

test('reads latest four Codex runs only and makes missing, wrong-run and wrong-session replies visible', async () => {
  const calls: string[] = [];
  const data = await readEdits(
    {
      get: async () => snapshot(),
      run: async (_, runId) => {
        calls.push(runId);
        if (runId === '4') throw Error('offline');
        return {
          ...detail(call('a', [runId]), result('a')),
          runId: runId === '2' ? 'old' : runId,
          sessionId: runId === '3' ? 'p' : 's',
        };
      },
    },
    'a',
    () => true,
  );
  assert.deepEqual(calls, ['5', '4', '3', '2']);
  assert.equal(data.unavailable, 3);
  assert.equal(data.runs, 1);
  assert.deepEqual(
    data.edits.map((e) => e.path),
    ['5'],
  );
});

test('rejects other destinations and stops further reads when identity changes', async () => {
  let current = true;
  let calls = 0;
  const client = {
    get: async () => snapshot(),
    run: async () => {
      calls++;
      current = false;
      return detail();
    },
  };
  await assert.rejects(
    readEdits(client, 'b', () => true),
    /unavailable/,
  );
  await assert.rejects(
    readEdits(client, 'a', () => current),
    /stale/,
  );
  assert.equal(calls, 1);
});
