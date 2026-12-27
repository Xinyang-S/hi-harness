import assert from 'node:assert/strict';
import test from 'node:test';
import { filterDelimitedRows, parseDelimitedArtifact } from '../dist/index.js';

const csv = { title: 'April report', path: 'C:\\reports\\april.CSV' };

test('CSV preserves quoted delimiters, escaped quotes, multiline fields, blank rows and trailing cells', () => {
  const table = parseDelimitedArtifact(
    csv,
    '\ufeffCity,Code,Notes\r\n"Beijing, CN",001,"He said ""hello"".\r\nOK"\r\n\r\nTokyo,002,\r\n',
  );
  assert.deepEqual(table, {
    kind: 'table',
    columnCount: 3,
    rows: [
      ['City', 'Code', 'Notes'],
      ['Beijing, CN', '001', 'He said "hello".\r\nOK'],
      [''],
      ['Tokyo', '002', ''],
    ],
  });
  assert.deepEqual(filterDelimitedRows(table, ' hello ', true), [1]);
  assert.deepEqual(filterDelimitedRows(table, 'CiTy', true), []);
  assert.deepEqual(filterDelimitedRows(table, 'CiTy', false), [0]);
  assert.deepEqual(filterDelimitedRows(table, '', true), [1, 2, 3]);
});

test('TSV chooses separators from the file and leaves formulas, links and markup as plain strings', () => {
  const body = 'A\tA\r"One\ttwo"\t=SUM(3,4)\t<script>bad()</script>\n北京\thttps://example.com\t';
  const table = parseDelimitedArtifact({ title: 'Data', subtype: 'tsv' }, body);
  assert.deepEqual(table, {
    kind: 'table',
    columnCount: 3,
    rows: [
      ['A', 'A'],
      ['One\ttwo', '=SUM(3,4)', '<script>bad()</script>'],
      ['北京', 'https://example.com', ''],
    ],
  });
  assert.deepEqual(filterDelimitedRows(table, '北京', true), [2]);
  assert.deepEqual(parseDelimitedArtifact({ title: 'Output.tsv' }, body), table);
  assert.equal(
    parseDelimitedArtifact({ title: 'Output.csv', path: '/notes.txt' }, '1,2'),
    undefined,
  );
  assert.equal(parseDelimitedArtifact(csv, ''), undefined);
});

test('malformed quotes and preview limits fall back to the complete source without partial rows', () => {
  for (const tail of ['"unfinished', 'a"b,c', '"quoted"extra,d']) {
    assert.deepEqual(parseDelimitedArtifact(csv, 'a,b\n1,2\n' + tail), { kind: 'invalid' });
  }
  for (const text of [
    'a\n'.repeat(10_001),
    ','.repeat(128),
    'a,'.repeat(10).concat('\n').repeat(9_100),
    'a'.repeat(8193),
    '"' + '""'.repeat(8193) + '"',
    'x'.repeat(1024 * 1024 + 1),
  ]) {
    assert.deepEqual(parseDelimitedArtifact(csv, text), { kind: 'limit' });
  }
  assert.equal(parseDelimitedArtifact(csv, 'a\n'.repeat(10_000)).rows.length, 10_000);
  assert.equal(parseDelimitedArtifact(csv, ','.repeat(127)).columnCount, 128);
  assert.equal(parseDelimitedArtifact(csv, 'a'.repeat(8192)).rows[0][0].length, 8192);
});
