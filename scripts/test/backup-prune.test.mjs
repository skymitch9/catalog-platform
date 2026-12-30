/**
 * The nightly prune: reading what a stored version contains
 * (`lib/backup-contents.mjs`), the decision for one store
 * (`lib/backup-prune.mjs`), and the real command against a stand-in for the
 * Cloudflare API. Which versions the rule picks has its own file,
 * `backup-retention.test.mjs`.
 *
 * All names and rows here are made up.
 */

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { LOOKED_AT, readArchive, readSql } from '../lib/backup-contents.mjs';
import { lossesOf, planStore, readAccepted } from '../lib/backup-prune.mjs';
import { readWorkflowPrefixes } from '../lib/backup-keys.mjs';
import { PART_BYTES, SERIES } from '../lib/backup-retention.mjs';
import { bucketSource, folderSource, pruneAll } from '../prune-r2-backups.mjs';

const DAY = 86_400_000;
const NOW = Date.parse('2027-02-01T12:00:00Z');
const stampOf = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
const work = mkdtempSync(join(tmpdir(), 'backup-prune-test-'));
after(() => rmSync(work, { recursive: true, force: true }));
let folders = 0;
const fresh = () => {
  const dir = join(work, `f${(folders += 1)}`);
  mkdirSync(dir);
  return dir;
};
const quiet = () => {};

const GAMES = 'd1/board-game-catalog';
const table = (name, columns, rows) =>
  `CREATE TABLE "${name}" (${columns});\n${rows.map((r) => `INSERT INTO "${name}" VALUES(${r});\n`).join('')}`;
/** A made-up games database: `games` titles, and a "last looked" time. */
const games = (titles, looked = 'x') =>
  `PRAGMA defer_foreign_keys=TRUE;\n${table('game', 'id INTEGER, title TEXT', titles.map((t, i) => `${i},'${t}'`))}${table('cover_check', 'game INTEGER, last_checked_at TEXT', [`1,'${looked}'`])}`;

/** A tar.gz as the workflow makes it, from {name: text}. */
function archive(files) {
  const dir = fresh();
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  execFileSync('tar', ['-czf', '../out.tar.gz', '.'], { cwd: dir });
  const bytes = readFileSync(join(work, 'out.tar.gz'));
  rmSync(join(work, 'out.tar.gz'));
  return bytes;
}
const dump = (objects, more = {}) =>
  archive({
    'manifest.json': JSON.stringify({ bucket: 'b', generatedAt: String(Math.random()), objects: Object.entries(objects).map(([key, body]) => ({ key, etag: `e-${body}`, size: body.length, last_modified: 'x' })) }),
    ...Object.fromEntries(Object.entries(objects).map(([key, body]) => [`objects/${key}`, body])),
    ...more,
  });
const firestore = (collections, generatedAt, more = {}) =>
  archive({
    ...Object.fromEntries(Object.entries(collections).map(([path, docs]) => [`${path.replaceAll('/', '__')}.json`, JSON.stringify(docs)])),
    '_summary.json': JSON.stringify({ generatedAt, collections: Object.entries(collections).map(([path, docs]) => ({ path, docs: docs.length })), ...more }),
  });
async function read(store, ...parts) {
  const dir = fresh();
  const files = parts.map((bytes, i) => join(dir, `v.part-a${'abc'[i]}`));
  parts.forEach((bytes, i) => writeFileSync(files[i], bytes));
  return readArchive(store, files);
}

// ── What a version contains ─────────────────────────────────────────────────

test('a database: only real rows count, whatever order they come in', () => {
  const a = readSql(games(['Azul', 'Catan']), LOOKED_AT[GAMES]);
  assert.deepEqual(a.counts, { game: 2, cover_check: 1 });
  const same = (sql) => readSql(sql, LOOKED_AT[GAMES]).contents === a.contents;
  assert.ok(same(games(['Azul', 'Catan'], 'another night')), 'a "last looked" time is no change');
  assert.ok(!same(games(['Azul', 'Catan!'])));
  assert.ok(!same(games(['Azul'])));
  assert.ok(!same(`${games(['Azul', 'Catan'])}CREATE INDEX i ON game(title);`), 'a migration is a change');
  assert.notEqual(readSql(games(['Azul'], 'a')).contents, readSql(games(['Azul'], 'b')).contents, 'without a list everything counts');
  const [x, y] = [["1,'a'", "2,'b'"], ["2,'b'", "1,'a'"]].map((rows) => readSql(table('t', 'a, b', rows)).contents);
  assert.equal(x, y);
});

test('a database: types, big numbers, blobs and odd names survive the comparison', () => {
  const one = (value) => readSql(`CREATE TABLE "a ""b" (v);INSERT INTO "a ""b" VALUES(${value});`).contents;
  const values = ['1', "'1'", '1.5', 'NULL', "''", "X'31'", '9007199254740993', '9007199254740992'];
  assert.equal(new Set(values.map(one)).size, values.length);
});

test('a database: tables may come before the ones they point at, as in a real export', () => {
  assert.deepEqual(readSql('CREATE TABLE c(p INTEGER REFERENCES p(id));INSERT INTO c VALUES(1);CREATE TABLE p(id INTEGER PRIMARY KEY);INSERT INTO p VALUES(1);').counts, { c: 1, p: 1 });
});

test('a job log is left out of the comparison, and still counted', () => {
  const lib = (runs, work_ = "'Dune'") => readSql(table('work', 't', [work_]) + table('audit_run', 'id', runs), LOOKED_AT['d1/library-catalog']);
  assert.equal(lib(['1']).contents, lib(['1', '2']).contents);
  assert.notEqual(lib(['1']).contents, lib(['1'], "'Emma'").contents);
  assert.equal(lib(['1', '2']).counts.audit_run, 2);
});

test('sessions, grants and everything else in estate_auth always count as a change', () => {
  assert.equal(LOOKED_AT['d1/estate_auth'], undefined);
  for (const store of Object.keys(LOOKED_AT)) assert.ok(SERIES.some((s) => s.id === store), store);
});

test('a database that is cut off, empty or not SQL is an error', () => {
  for (const sql of [games(['Azul']).slice(0, -9), '', 'PRAGMA defer_foreign_keys=TRUE;', '<html>502</html>']) assert.throws(() => readSql(sql), Error, sql);
});

test('a bucket dump: the same objects are the same contents, however it was packed', async () => {
  const a = await read('r2/game-covers', dump({ 'a.jpg': 'AAA', 'b.jpg': 'BBB' }));
  assert.equal((await read('r2/game-covers', dump({ 'b.jpg': 'BBB', 'a.jpg': 'AAA' }))).contents, a.contents);
  assert.notEqual((await read('r2/game-covers', dump({ 'a.jpg': 'AAA', 'b.jpg': 'BBC' }))).contents, a.contents);
  const whole = dump({ 'a.jpg': 'AAA', 'b.jpg': 'BBB' });
  assert.equal((await read('r2/game-covers', whole.subarray(0, 100), whole.subarray(100, 200), whole.subarray(200))).contents, a.contents, 'a split archive');
});

test('a bucket dump that lacks a file, is cut off or has no manifest is an error', async () => {
  const good = dump({ 'a.jpg': 'AAA' });
  await assert.rejects(read('r2/game-covers', dump({ 'a.jpg': 'AAA' }, { 'objects/x.jpg': 'X' })), /names 1 objects, the archive holds 2/);
  await assert.rejects(read('r2/game-covers', good.subarray(0, good.length - 20)));
  await assert.rejects(read('r2/game-covers', archive({ 'objects/a.jpg': 'AAA' })));
  await assert.rejects(read('r2/game-covers', dump({})), /names no object/);
  await assert.rejects(read('r2/game-covers', gzipSync('not a tar')));
});

test('a Firestore dump: the time of the dump and the order of keys are no change', async () => {
  const S = 'firestore/audiobook-catalog';
  const a = await read(S, firestore({ clubs: [{ id: '1', data: { x: 1, y: 2 } }], 'clubs/1/messages': [{ id: 'm' }, { id: 'n' }] }, 'monday'));
  assert.deepEqual(a.counts, { clubs: 1, 'clubs/messages': 2 });
  assert.equal((await read(S, firestore({ clubs: [{ id: '1', data: { y: 2, x: 1 } }], 'clubs/1/messages': [{ id: 'm' }, { id: 'n' }] }, 'tuesday'))).contents, a.contents);
  assert.notEqual((await read(S, firestore({ clubs: [{ id: '1', data: { x: 1, y: 3 } }], 'clubs/1/messages': [{ id: 'm' }, { id: 'n' }] }, 'monday'))).contents, a.contents);
  await assert.rejects(read(S, firestore({ clubs: [] }, 'x', { collections: [] })), /names 0 collections, the dump holds 1/);
});

// ── The decision for one store ──────────────────────────────────────────────

const version = (daysAgo, contents, counts = {}, size = 1000) => {
  const stamp = stampOf(daysAgo);
  const path = `${GAMES}/${stamp}.sql`;
  return { id: path, stamp, time: NOW - daysAgo * DAY, size, contents, counts, files: [{ path, size, part: null }] };
};
const days = (list) => list.map((v) => Math.round((NOW - v.time) / DAY));

test('the last version that holds a table, or most of its rows, does not go', () => {
  const nights = (old, now) => [0, 1, 2, 3, 9, 10].map((d) => version(d, `c${d}`, { game: 100, marathon: d < 10 ? now : old }));
  assert.deepEqual(days(planStore(GAMES, nights(50, 50), NOW).drop), [2, 10]);
  for (const [old, now] of [[3, 0], [50, 0], [50, 24]]) {
    const plan = planStore(GAMES, nights(old, now), NOW);
    assert.deepEqual(plan.drop, [], `${old} -> ${now}`);
    assert.equal(plan.keep.length, 6);
    assert.match(plan.blocked, new RegExp(`marathon: ${old} rows in ${stampOf(10)}, at most ${now} in what would stay`));
  }
  // Half of it, or a handful of rows, is ordinary use.
  for (const [old, now] of [[50, 25], [21, 1], [30, 60]]) assert.equal(planStore(GAMES, nights(old, now), NOW).blocked, null, `${old} -> ${now}`);
});

test('a table that is missing now counts as lost too, and one kept version is enough to have it', () => {
  const v = (d, counts) => version(d, `c${d}`, counts);
  assert.equal(lossesOf([v(0, { a: 1 })], [v(1, { a: 1, b: 4 })]).length, 1);
  assert.equal(lossesOf([v(0, { a: 1 }), v(5, { b: 4 })], [v(1, { a: 1, b: 4 })]).length, 0);
});

test('an accepted loss lets go what is old enough for it, and nothing else', () => {
  const list = [0, 1, 2, 3, 9, 10].map((d) => version(d, `c${d}`, { game: 100, marathon: d < 10 ? 0 : 50 }));
  const accept = (what, through, store = GAMES) => readAccepted(JSON.stringify([{ store, what, through, why: 'moved to an archive' }]));
  assert.deepEqual(days(planStore(GAMES, list, NOW, accept('marathon', stampOf(10))).drop), [2, 10]);
  for (const other of [accept('marathon', stampOf(11)), accept('game', stampOf(10)), accept('marathon', stampOf(10), 'd1/estate_auth')]) {
    assert.deepEqual(planStore(GAMES, list, NOW, other).drop, []);
  }
});

test('a store that became much smaller stops until a person accepts the size', () => {
  const list = [0, 1, 2, 3, 9, 10].map((d) => version(d, `c${d}`, {}, d < 3 ? 400 : 1000));
  assert.match(planStore(GAMES, list, NOW).blocked, /under half the size/);
  const accepted = (d) => readAccepted(JSON.stringify([{ store: GAMES, what: 'size', through: stampOf(d), why: 'cleaned up' }]));
  assert.deepEqual(days(planStore(GAMES, list, NOW, accepted(3)).drop), [2, 10]);
  assert.match(planStore(GAMES, list, NOW, accepted(11)).blocked, /under half the size/);
  const tonight = [0, 1, 2, 3, 9, 10].map((d) => version(d, `c${d}`, {}, d < 1 ? 400 : 1000));
  assert.match(planStore(GAMES, tonight, NOW).blocked, /newest version is under half/);
  assert.equal(planStore(GAMES, tonight, NOW, accepted(1)).blocked, null);
});

test('an accepted loss without its store, stamp or reason is refused', () => {
  const good = { store: GAMES, what: 'size', through: stampOf(1), why: 'x' };
  assert.equal(readAccepted(JSON.stringify([good])).length, 1);
  for (const key of Object.keys(good)) assert.throws(() => readAccepted(JSON.stringify([{ ...good, [key]: undefined }])), /needs store/);
  assert.throws(() => readAccepted(JSON.stringify([{ ...good, through: '2027-01-01' }])), /needs store/);
  assert.throws(() => readAccepted('{}'), /not a list/);
  assert.ok(Array.isArray(readAccepted(readFileSync(new URL('../backup-accepted-losses.json', import.meta.url), 'utf8'))), 'the real file');
});

test('an upload that broke off stays a week and then goes; a broken newest one stops the store', () => {
  const broken = (d) => {
    const path = `r2/audiobook-covers/${stampOf(d)}.tar.gz`;
    return { ...version(d, null), id: path, files: [{ path: `${path}.part-aa`, size: PART_BYTES, part: 'aa' }], size: PART_BYTES };
  };
  const S = 'r2/audiobook-covers';
  const sound = [0, 1, 9].map((d) => ({ ...version(d, `c${d}`, {}, 3e8), files: [{ path: `${S}/${stampOf(d)}.tar.gz`, size: 3e8, part: null }] }));
  assert.deepEqual(days(planStore(S, [...sound, broken(3)], NOW).drop), []);
  assert.deepEqual(days(planStore(S, [...sound, broken(8)], NOW).drop), [8]);
  const newest = planStore(S, [broken(-0.1), ...sound, broken(8)], NOW);
  assert.match(newest.blocked, /newest version is damaged/);
  assert.deepEqual(newest.drop, []);
});

test('unknown contents stop the store', () => {
  const plan = planStore(GAMES, [version(0, 'a'), { ...version(1, null), unknown: 'cannot be read: x' }, version(2, 'a')], NOW);
  assert.match(plan.blocked, /cannot be read: x/);
  assert.deepEqual(plan.drop, []);
});

// ── The command, against a stand-in bucket ──────────────────────────────────

/** A bucket in memory behind the same REST calls. `trouble(method, key)` may answer for it. */
async function bucket(objects, { page = 3, trouble = () => null } = {}) {
  const store = new Map(Object.entries(objects).map(([k, v]) => [k, Buffer.from(v)]));
  const calls = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const key = decodeURIComponent(url.pathname.split('/objects')[1].slice(1));
    calls.push(`${req.method} ${key || url.searchParams.get('prefix')}`);
    if (req.headers.authorization !== 'Bearer T') return res.writeHead(403).end('no');
    const answer = trouble(req.method, key, store);
    if (answer) return res.writeHead(answer).end('trouble');
    if (req.method === 'DELETE') return res.writeHead(store.delete(key) ? 200 : 404).end('{}');
    if (key) return store.has(key) ? res.writeHead(200).end(store.get(key)) : res.writeHead(404).end('gone');
    const names = [...store.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix'))).sort();
    const from = Number(url.searchParams.get('cursor') ?? 0);
    const result = names.slice(from, from + page).map((k) => ({ key: k, size: store.get(k).length, etag: createHash('md5').update(store.get(k)).digest('hex') }));
    const more = from + page < names.length;
    return res.writeHead(200).end(JSON.stringify({ success: true, result, result_info: { is_truncated: more, cursor: more ? String(from + page) : '' } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const root = fresh();
  const source = bucketSource({ bucket: 'b', account: 'a', token: 'T', root, api: `http://127.0.0.1:${server.address().port}`, wait: 1 });
  return { store, calls, source, root, close: () => server.close() };
}
const key = (d, store = GAMES) => `${store}/${stampOf(d)}.sql`;
/** Nights by age in days: 0 and 1 are the same, 2 to 4 differ, 9 and 10 are the same. */
const NIGHTS = { 0: 'A', 1: 'A', 2: 'B', 3: 'C', 4: 'D', 9: 'E', 10: 'E' };
const stored = (nights = NIGHTS, store = GAMES) => Object.fromEntries(Object.entries(nights).map(([d, t]) => [key(d, store), games([t], `night ${d}`)]));
const GOES = [1, 3, 10].map((d) => key(d));
async function prune(b, options = {}) {
  const lines = [];
  const code = await pruneAll(options.stores ?? [GAMES], b.source, { now: NOW, accepted: [], dryRun: false, log: (l) => lines.push(l), ...options });
  b.close();
  return { code, log: lines.join('\n'), deletes: b.calls.filter((c) => c.startsWith('DELETE')).map((c) => c.slice(7)) };
}

test('end to end: identical nights go, up to 4 different ones stay, across listing pages', async () => {
  const b = await bucket({ ...stored(), 'docs/old/2026-12-01T10-00-00Z.json.gz': 'history' });
  const { code, deletes, log } = await prune(b);
  assert.equal(code, 0, log);
  assert.deepEqual(deletes.sort(), [...GOES].sort());
  assert.deepEqual([...b.store.keys()].sort(), ['docs/old/2026-12-01T10-00-00Z.json.gz', ...[0, 2, 4, 9].map((d) => key(d))].sort());
  assert.deepEqual(readdirSync(b.root), [], 'no copy is left on the disk');
  const again = await prune(await bucket(Object.fromEntries(b.store)));
  assert.deepEqual(again.deletes, [], 'a second run finds nothing to do');
});

test('a dry run names the same files and deletes nothing', async () => {
  const b = await bucket(stored());
  const { code, deletes, log } = await prune(b, { dryRun: true });
  assert.equal(code, 0);
  assert.deepEqual(deletes, []);
  assert.deepEqual([...log.matchAll(/would-delete: (\S+)/g)].map((m) => m[1]).sort(), [...GOES].sort());
  assert.match(log, /3 file\(s\) would go, nothing was deleted/);
  assert.match(log, /7 file\(s\) read whole, 7 of them checked/);
});

test('one version that cannot be read stops its store and turns the run red; the others go on', async () => {
  const other = 'd1/board-game-catalog-2nd';
  for (const [what, spoil] of Object.entries({
    'not SQL': (b) => b.store.set(key(2), Buffer.from('<html>')),
    'cut off': (b) => b.store.set(key(9), b.store.get(key(9)).subarray(0, 200)),
  })) {
    const b = await bucket({ ...stored(), ...stored(NIGHTS, other) });
    spoil(b);
    const { code, deletes, log } = await prune(b, { stores: [GAMES, other] });
    assert.equal(code, 1, what);
    assert.deepEqual(deletes.sort(), GOES.map((k) => k.replace(GAMES, other)).sort(), what);
    assert.match(log, /::error::Backup retention: d1\/board-game-catalog: contents not known \(cannot be read/, what);
  }
});

test('bytes that differ from the listing are not believed', async () => {
  const b = await bucket(stored());
  const list = b.source.list;
  b.source.list = async (p) => (await list(p)).map((f) => (f.path === key(2) ? { ...f, etag: '0'.repeat(32) } : f));
  const { code, deletes, log } = await prune(b);
  assert.equal(code, 1);
  assert.deepEqual(deletes, []);
  assert.match(log, /do not match the stored checksum/);
});

test('a download that is short is not believed, also without a checksum', async () => {
  const b = await bucket(stored());
  const list = b.source.list;
  b.source.list = async (p) => (await list(p)).map((f) => ({ ...f, etag: 'abc-2', size: f.path === key(2) ? f.size + 1 : f.size }));
  const { code, deletes, log } = await prune(b);
  assert.deepEqual([code, deletes], [1, []]);
  assert.match(log, /bytes arrived/);
});

test('a failed listing or an empty store is red and deletes nothing', async () => {
  const down = await prune(await bucket(stored(), { trouble: (m, k) => (k ? null : 500) }));
  assert.deepEqual([down.code, down.deletes], [1, []]);
  const empty = await prune(await bucket({}));
  assert.deepEqual([empty.code, empty.deletes], [1, []]);
  assert.match(empty.log, /no version is stored at all/);
  const refused = await bucket(stored());
  refused.source.list = async () => { throw new Error('the listing is not complete'); };
  assert.deepEqual((await prune(refused)).deletes, []);
});

test('a hiccup is tried again; a delete that keeps failing ends the whole run', async () => {
  let first = true;
  const hiccup = await prune(await bucket(stored(), { trouble: () => (first ? ((first = false), 503) : null) }));
  assert.equal(hiccup.code, 0);
  assert.equal(hiccup.deletes.length, 3);

  const other = 'd1/board-game-catalog-2nd';
  const b = await bucket({ ...stored(), ...stored(NIGHTS, other) }, { trouble: (m) => (m === 'DELETE' ? 403 : null) });
  const { code, deletes, log } = await prune(b, { stores: [GAMES, other] });
  assert.equal(code, 1);
  assert.deepEqual([...new Set(deletes)].length, 1, 'only the first name was tried');
  assert.equal(b.store.size, 14);
  assert.match(log, /could not be deleted: HTTP 403/);
});

test('a kept version that vanished meanwhile is reported', async () => {
  const b = await bucket(stored(), { trouble: (m, k, all) => { if (m === 'DELETE') all.delete(key(9)); return null; } });
  const { code, log } = await prune(b);
  assert.equal(code, 1);
  assert.match(log, new RegExp(`a version that had to stay is not there: ${key(9)}`));
});

test('a store the rule does not know is refused, the retired docs stores included', async () => {
  for (const store of ['docs/catalog-platform', 'd1/new-store', 'r2/estate-audio']) {
    const { code, deletes, log } = await prune(await bucket({ [`${store}/${stampOf(1)}.sql`]: 'x' }), { stores: [store] });
    assert.deepEqual([code, deletes], [1, []]);
    assert.match(log, /is not a store the rule knows/);
  }
});

test('local copies give the same plan and cannot be deleted', async () => {
  const folder = fresh();
  for (const [name, text] of Object.entries(stored())) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
  const lines = [];
  const run = (dryRun) => pruneAll([GAMES], folderSource({ folder, root: fresh() }), { now: NOW, accepted: [], dryRun, log: (l) => lines.push(l) });
  assert.equal(await run(true), 0);
  assert.equal(lines.filter((l) => l.includes('would-delete')).length, 3);
  assert.equal(await run(false), 1);
  assert.equal(readdirSync(join(folder, GAMES)).length, 7);
});

test('60 nights on what the night before left: never more than 4, always one aged 7 days', async () => {
  let left = {};
  for (let night = 60; night >= 0; night -= 1) {
    const now = NOW - night * DAY;
    left[key(night)] = games([`week ${Math.floor(night / 2)}`], `night ${night}`);
    const b = await bucket(left, { page: 1000 });
    const code = await pruneAll([GAMES], b.source, { now: now + 3_600_000, accepted: [], dryRun: false, log: quiet });
    b.close();
    assert.equal(code, 0);
    left = Object.fromEntries(b.store);
    const names = Object.keys(left);
    assert.ok(names.includes(key(night)), 'the newest stays');
    assert.ok(names.length <= 4 , `${names.length} left`);
    if (night < 50) assert.ok(names.some((n) => n <= key(night + 7)), `night ${night}: nothing aged`);
  }
});

test('the workflow gives the prune only stores, and at most the word --delete', () => {
  const yml = readFileSync(new URL('../../.github/workflows/backup.yml', import.meta.url), 'utf8');
  const { prefixes } = readWorkflowPrefixes(yml);
  assert.deepEqual([...prefixes].sort(), SERIES.filter((s) => s.places.cloudflare).map((s) => s.id).sort());
  const words = yml.match(/node scripts\/prune-r2-backups\.mjs((?:.*\\\r?\n)*.*)/)[1].split(/[\s\\]+/).filter((w) => w && !prefixes.includes(w));
  assert.ok(['estate-backups', 'estate-backups --delete'].includes(words.join(' ')), words.join(' '));
});

test('the store list reads the same with and without --delete, and stops at the end of the command', () => {
  const yml = (last) => `run: |\n  node scripts/prune-r2-backups.mjs b \\\n    d1/a \\\n    r2/b${last}\n\n  # see docs/x\n`;
  for (const last of ['', ' --delete', ' \\\n    --delete']) {
    for (const text of [yml(last), yml(last).replaceAll('\n', '\r\n')]) assert.deepEqual(readWorkflowPrefixes(text).prefixes, ['d1/a', 'r2/b']);
  }
});
