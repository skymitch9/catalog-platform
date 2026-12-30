/**
 * What a stored backup CONTAINS, read from the archive itself.
 *
 * The nightly prune keeps versions that differ. A file name cannot say that,
 * and neither can the file's own hash: tar and gzip store times, so two nights
 * with the same contents never give the same bytes. So each kind is opened:
 *
 *   d1         the SQL is loaded into an empty SQLite database, then every row
 *              of every table is compared (this also proves the export loads)
 *   firestore  every JSON file, without the summary's `generatedAt`
 *   r2         `manifest.json`: every object's key, etag and size. The archive
 *              must hold exactly the files its manifest names
 *
 * Read-only: nothing here reaches a bucket. Anything that cannot be read is an
 * error, never an empty answer, and the prune deletes nothing in that store.
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

const run = promisify(execFile);
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** Job logs: rows are only added, so the newest version holds what an older one has. */
const WHOLE_TABLE = '*';

const LIBRARY = {
  app_user: ['estate_checked_at'],
  audiobook_series_holding: ['last_seen_at'],
  audiobook_edition_holding: ['last_seen_at'],
  audiobook_snapshot: ['etag', 'fetched_at', 'updated_at'],
  audiobook_sweep_run: WHOLE_TABLE,
  audit_run: WHOLE_TABLE,
};
const GAMES = { app_user: ['estate_checked_at'], cover_check: ['last_checked_at'] };

/**
 * What only says that a job LOOKED. It changes every night, so four "different"
 * versions could all hold the same real state, and the state before the last
 * real change would be gone.
 *
 * It is left out of the COMPARISON, never out of the backup. An explicit list
 * per store, measured 2026-12-30 on the stored versions; anything not listed
 * counts as a change. The newest version always stays, so a wrong entry can
 * only cost an older one. `estate_auth` has no entry on purpose: its sessions
 * and grant log are data.
 */
export const LOOKED_AT = {
  'd1/library-catalog': LIBRARY,
  'd1/library-catalog-2nd': LIBRARY,
  'd1/library-catalog-3rd': LIBRARY,
  'd1/board-game-catalog': GAMES,
  'd1/board-game-catalog-2nd': GAMES,
};

/** JSON with sorted keys, so the order a service answers in is no change. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** One SQLite value with its type: the text '1' and the number 1 differ. */
function cell(v) {
  if (v === null) return 'null';
  if (typeof v === 'string') return `t${JSON.stringify(v)}`;
  if (typeof v === 'bigint') return `i${v}`;
  if (typeof v === 'number') return `r${v}`;
  return `b${Buffer.from(v).toString('hex')}`;
}

const quoted = (name) => `"${name.replaceAll('"', '""')}"`;

/** @returns {{contents: string, counts: Record<string, number>}} */
export function readSql(sql, lookedAt = {}) {
  // An export lists a table before the one it points at; Node checks that by default, SQLite itself does not.
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
  try {
    db.exec(sql);
    // `sqlite_sequence` and the like are SQLite's own bookkeeping.
    const objects = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name").all();
    const tables = objects.filter((o) => o.type === 'table').map((o) => o.name);
    if (tables.length === 0) throw new Error('the export holds no table');
    const counts = {};
    const parts = objects.map((o) => `${o.type} ${o.name} ${o.sql}`);
    for (const table of tables) {
      const query = db.prepare(`SELECT * FROM ${quoted(table)}`);
      query.setReadBigInts(true);
      const skip = lookedAt[table] === WHOLE_TABLE ? [] : lookedAt[table] ?? [];
      const rows = query.all().map((row) =>
        Object.entries(row).filter(([column]) => !skip.includes(column)).map(([, v]) => cell(v)).join('\u0000'));
      counts[table] = rows.length;
      if (lookedAt[table] !== WHOLE_TABLE) parts.push(`${table} ${sha256(rows.sort().join('\n'))}`);
    }
    return { contents: sha256(parts.join('\n')), counts };
  } finally {
    db.close();
  }
}

/** One archive from its parts, in order. `cat` in Node, so it runs anywhere. */
async function joined(files) {
  if (files.length === 1) return files[0];
  const whole = `${files[0]}.whole`;
  const out = createWriteStream(whole);
  for (const f of files) await pipeline(createReadStream(f), out, { end: false });
  await new Promise((done, failed) => out.on('error', failed).end(done));
  return whole;
}

// Relative names from the file's own folder: GNU tar takes "C:\…" for a host.
async function tar(args, file, options = {}) {
  const { stdout } = await run('tar', [...args, basename(file)], { cwd: dirname(file), maxBuffer: 1 << 29, ...options });
  return stdout;
}

const memberName = (line) => line.replace(/\r$/, '').replace(/^\.\//, '');

async function readBucketDump(file) {
  const names = (await tar(['-tzf'], file)).split('\n').map(memberName).filter((n) => n && !n.endsWith('/'));
  const raw = await run('tar', ['-xzOf', basename(file), './manifest.json'], { cwd: dirname(file), maxBuffer: 1 << 29 });
  const { objects } = JSON.parse(raw.stdout);
  if (!Array.isArray(objects) || objects.length === 0) throw new Error('its manifest names no object');
  // `manifest.json` itself is the one member that is not an object.
  if (names.length !== objects.length + 1) throw new Error(`its manifest names ${objects.length} objects, the archive holds ${names.length - 1}`);
  const list = objects.map((o) => JSON.stringify([o.key, o.etag, o.size])).sort();
  return { contents: sha256(list.join('\n')), counts: {} };
}

async function readFirestoreDump(file) {
  const dir = `${file}.files`;
  await mkdir(dir);
  await run('tar', ['-xzf', basename(file), '-C', basename(dir)], { cwd: dirname(file) });
  const names = (await readdir(dir)).sort();
  if (!names.includes('_summary.json')) throw new Error('the dump has no _summary.json');
  const parts = [];
  const counts = {};
  let summary;
  for (const name of names) {
    const value = JSON.parse(await readFile(join(dir, name), 'utf8'));
    if (name === '_summary.json') {
      delete value.generatedAt;
      summary = value;
    }
    parts.push(`${name} ${sha256(canonical(value))}`);
  }
  if (summary.collections.length !== names.length - 1) throw new Error(`the summary names ${summary.collections.length} collections, the dump holds ${names.length - 1}`);
  for (const { path, docs } of summary.collections) {
    // clubs/<id>/messages counts as clubs/messages: one deleted club is not a lost collection.
    const collection = path.split('/').filter((_, i) => i % 2 === 0).join('/');
    counts[collection] = (counts[collection] ?? 0) + docs;
  }
  return { contents: sha256(parts.join('\n')), counts };
}

/**
 * Read one stored version of a store.
 *
 * @param {string} store `<kind>/<store>`
 * @param {string[]} files its parts on disk, in order, in a folder of their own
 * @returns {Promise<{contents: string, counts: Record<string, number>}>} the
 *   fingerprint, and rows per table or documents per collection where there are any
 */
export async function readArchive(store, files) {
  const kind = store.split('/')[0];
  const file = await joined(files);
  if (kind === 'd1') return readSql(await readFile(file, 'utf8'), LOOKED_AT[store]);
  if (kind === 'firestore') return readFirestoreDump(file);
  if (kind === 'r2') return readBucketDump(file);
  throw new Error(`no reader for ${store}`);
}
