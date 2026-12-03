/**
 * transcription-queue.test.mjs — queue lanes from the server's transcription
 * job (scripts/lib/transcription-queue.mjs) and how the processing section
 * chooses between them and the PC-era nightly log.
 *
 * The fixtures are shaped like what audiobook_catalog's
 * `app/tools/transcription_jobs.py` writes: `Report` (asdict + `at`) and
 * `Memo` (asdict). Keys are `book_id:sha256`.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { REPORT_STALE_MS, VALUE_MAX, chooseQueue, transcriptionQueueRows } from '../lib/transcription-queue.mjs';
import { buildProcessingSection } from '../lib/processing-board.mjs';

const SHA = 'a'.repeat(64);
const key = (id) => `${id}:${SHA}`;
const AT = '2026-12-03T01:00:04.512345-07:00';
const NOW = Date.parse('2026-12-03T08:10:00Z'); // 01:10 Phoenix, ten minutes after the tick

/** A real tick: two running, one queued, one restored, one sent, one placed, one failed. */
const REPORT = {
  at: AT,
  blocked: '',
  sent: [key('new-book')],
  would_send: [],
  open: [key('run-a'), key('run-b'), key('queued-c'), key('restored-d')],
  waiting: [`${key('queued-c')}: no worker is awake`],
  placed: [key('placed-e')],
  finished: [key('done-f')],
  rejected: [],
  withdrawn: [],
  restored: [key('restored-d')],
  problems: [{ what: 'A Lost Book', why: 'cannot be sent: no m4b' }],
  failed: [{ id: 'j9', key: key('failed-g'), error: 'CUDA out of memory' }],
};
const MEMO = {
  withdrawn: ['j1', 'j2'],
  pack_tries: { j3: 1 },
  bad: { j4: [SHA, 'checksum mismatch', true] },
  places: { 'run-a': ['Author/run-a.m4b', ['Run A']] },
};

const ok = (data, mtimeMs = NOW) => ({ state: 'ok', data, mtimeMs });
const byLane = (rows) => Object.fromEntries(rows.map((r) => [r.lane, r.count]));

test('a real report becomes lanes counted from its own lists', () => {
  const rows = transcriptionQueueRows({ report: ok(REPORT), jobs: ok(MEMO), nowMs: NOW });
  assert.deepEqual(byLane(rows), {
    'gpu-running': 2, // open 4 - waiting 1 - restored 1
    'gpu-queued': 3, // waiting 1 + restored 1 + sent 1
    'gpu-placed': 1,
    'gpu-failed': 1,
    'gpu-withdrawn': 2,
    'gpu-bad': 1,
  });
});

test('finished, rejected, problems and would_send are not lanes', () => {
  const lanes = transcriptionQueueRows({ report: ok(REPORT), nowMs: NOW }).map((r) => r.lane);
  for (const l of lanes) assert.match(l, /^gpu-(running|queued|placed|failed)$/);
});

test('blocked is said in words, as its own row with no number', () => {
  const blocked = 'the owner paused ingestion until 06:00';
  const rows = transcriptionQueueRows({ report: ok({ ...REPORT, blocked }), nowMs: NOW });
  const row = rows.find((r) => r.lane === 'gpu-not-sending');
  assert.deepEqual(row, { lane: 'gpu-not-sending', count: null, value: blocked });
  assert.ok(!transcriptionQueueRows({ report: ok(REPORT), nowMs: NOW }).some((r) => r.lane === 'gpu-not-sending'));
});

test('a long reason is cut to fit the tile value, one line', () => {
  const blocked = 'the owner paused ingestion\nuntil the window opens, and a backlog guard also holds new work back for now';
  const row = transcriptionQueueRows({ report: ok({ ...REPORT, blocked }), nowMs: NOW }).find((r) => r.lane === 'gpu-not-sending');
  assert.equal(row.value.length, VALUE_MAX);
  assert.ok(row.value.endsWith('…') && !row.value.includes('\n'));
});

test('owner 2026-12-03 "tile value only": no row carries a note (a grey line under the tile)', () => {
  const late = NOW + REPORT_STALE_MS + 60_000;
  const all = [
    ...transcriptionQueueRows({ report: ok({ ...REPORT, blocked: 'paused' }), jobs: { state: 'unreadable' }, nowMs: late }),
    ...transcriptionQueueRows({ report: { state: 'unreadable' }, nowMs: NOW }),
    ...transcriptionQueueRows({ report: ok({ blocked: '' }), nowMs: NOW }),
  ];
  assert.ok(all.every((r) => !('note' in r)), JSON.stringify(all.filter((r) => 'note' in r)));
  assert.ok(all.every((r) => r.count !== null || (typeof r.value === 'string' && r.value)), 'every row without a number has words');
});

test('⚠️ a missing or malformed list is count null, never 0', () => {
  const { open, failed, ...rest } = REPORT;
  const rows = byLane(transcriptionQueueRows({ report: ok({ ...rest, placed: 'x' }), nowMs: NOW }));
  assert.equal(rows['gpu-running'], null);
  assert.equal(rows['gpu-failed'], null);
  assert.equal(rows['gpu-placed'], null);
  assert.equal(rows['gpu-queued'], 3, 'queued does not need `open`');
});

test('⚠️ inconsistent arithmetic (more waiting than open) is null, not a negative or a zero', () => {
  const rows = byLane(transcriptionQueueRows({ report: ok({ ...REPORT, open: [] }), nowMs: NOW }));
  assert.equal(rows['gpu-running'], null);
});

test('a report from before `restored` existed counts nothing restored', () => {
  const { restored, ...old } = REPORT;
  const rows = byLane(transcriptionQueueRows({ report: ok({ ...old, open: [key('run-a'), key('queued-c')] }), nowMs: NOW }));
  assert.equal(rows['gpu-running'], 1);
  assert.equal(rows['gpu-queued'], 2);
});

test('an absent report gives null (no lanes from it); an unreadable one says so in words', () => {
  assert.equal(transcriptionQueueRows({ report: { state: 'absent' }, nowMs: NOW }), null);
  for (const report of [{ state: 'unreadable' }, ok(null), ok([1, 2])]) {
    const rows = transcriptionQueueRows({ report, nowMs: NOW });
    assert.deepEqual(rows, [{ lane: 'transcription-report-unreadable', count: null, value: 'unreadable' }]);
  }
});

test('an unreadable memo says so; an absent memo adds nothing', () => {
  const bad = transcriptionQueueRows({ report: ok(REPORT), jobs: { state: 'unreadable' }, nowMs: NOW });
  assert.ok(bad.some((r) => r.lane === 'transcription-jobs-unreadable' && r.count === null && r.value === 'unreadable'));
  const none = transcriptionQueueRows({ report: ok(REPORT), jobs: { state: 'absent' }, nowMs: NOW });
  assert.ok(!none.some((r) => /withdrawn|bad|jobs/.test(r.lane)));
});

test('a memo with `unsent` counts the books that could not be sent', () => {
  const rows = byLane(transcriptionQueueRows({
    report: ok(REPORT),
    jobs: ok({ ...MEMO, unsent: { x: { why: 'cannot be sent: no m4b', until: AT } } }),
    nowMs: NOW,
  }));
  assert.equal(rows['gpu-unsent'], 1);
});

test('⚠️ an old report says how old, and keeps its numbers', () => {
  const late = NOW + REPORT_STALE_MS + 60_000;
  const rows = transcriptionQueueRows({ report: ok(REPORT), nowMs: late });
  assert.equal(rows[0].lane, 'transcription-report-stale');
  assert.equal(rows[0].count, null);
  assert.equal(rows[0].value, 'written 2026-12-03 08:00 UTC');
  assert.equal(byLane(rows)['gpu-running'], 2);
});

test('a report with no `at` falls back to the file mtime', () => {
  const { at, ...noAt } = REPORT;
  const fresh = transcriptionQueueRows({ report: ok(noAt, NOW - 1000), nowMs: NOW });
  assert.ok(!fresh.some((r) => r.lane === 'transcription-report-stale'));
});

// ── choosing between the server's report and the PC-era nightly log ────────

const OLD_ROWS = [{ lane: 'audiobook', count: 900, note: 'nightly' }];

test('the report wins when present and newer than the nightly log', () => {
  const q = chooseQueue({ oldRows: OLD_ROWS, oldAtMs: NOW - 86_400_000, report: ok(REPORT), jobs: ok(MEMO), nowMs: NOW });
  assert.equal(q.source, 'transcription-report');
  assert.equal(byLane(q.rows)['gpu-running'], 2);
  assert.equal(q.at, Date.parse(AT));
});

test('the nightly log is used only when it is NEWER than the report', () => {
  const q = chooseQueue({ oldRows: OLD_ROWS, oldAtMs: Date.parse(AT) + 1000, report: ok(REPORT), nowMs: NOW });
  assert.equal(q.source, 'nightly-log');
  assert.deepEqual(q.rows, OLD_ROWS);
});

test('no report: the nightly log as before; neither: no rows (the page says unknown, not zero)', () => {
  assert.deepEqual(chooseQueue({ oldRows: OLD_ROWS, oldAtMs: 1, report: { state: 'absent' }, nowMs: NOW }).rows, OLD_ROWS);
  assert.deepEqual(chooseQueue({ oldRows: [], oldAtMs: NaN, report: { state: 'absent' }, nowMs: NOW }).rows, []);
});

test('an unreadable report keeps its row beside the old rows', () => {
  const q = chooseQueue({ oldRows: OLD_ROWS, oldAtMs: 1, report: { state: 'unreadable' }, nowMs: NOW });
  assert.deepEqual(q.rows.map((r) => r.lane), ['transcription-report-unreadable', 'audiobook']);
});

test('buildProcessingSection: on the server (no nightly log) the queue comes from the report and the note says so', () => {
  const s = buildProcessingSection({
    state: { books: {} },
    nightlyLog: '',
    transcriptionReport: ok(REPORT),
    transcriptionJobs: ok(MEMO),
    stateReadAt: '2026-12-03T08:00:00.000Z',
    nowMs: NOW,
  });
  assert.equal(byLane(s.queue)['gpu-queued'], 3);
  assert.match(s.packs.note, /Queue from the server's transcription report of 2026-12-03T08:00:04/);
});

test('buildProcessingSection: without the server files nothing changes', () => {
  const s = buildProcessingSection({ state: { books: {} }, nightlyLog: '', stateReadAt: 'x', nowMs: NOW });
  assert.deepEqual(s.queue, []);
  assert.match(s.packs.note, /nightly ingester's/);
});
