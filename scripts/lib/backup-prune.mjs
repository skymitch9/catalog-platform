/**
 * The nightly prune of ONE store in `estate-backups`: read what every stored
 * version contains, keep the versions that differ, delete the rest.
 *
 * The rule is `planSeries()` in `backup-retention.mjs`: up to 4 versions, all
 * with different contents. The 2 newest, one aged 7 days or more, and the one
 * that is getting there. This file adds what an unattended run needs:
 *
 *   - every version is downloaded and opened before anything goes. One that
 *     cannot be read stops its store
 *   - a version that is the last one to hold a table, or most of its rows, does
 *     not go before a person has said the loss was meant
 *   - after deleting, the store is listed again: what had to stay must be there
 *
 * A stopped store deletes nothing and turns the run red. How to answer one:
 * docs/access/backup-restore.md §3.1.
 *
 * It never touches a bucket itself: `source` has list(prefix), read(file) and
 * remove(file), so the tests and a dry run on local copies use this same code.
 */

import { readArchive } from './backup-contents.mjs';
import { flawOf, parseStamp, planSeries, sortFiles } from './backup-retention.mjs';

const AGED_MS = 7 * 86_400_000;
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/**
 * Losses a person has accepted, from `scripts/backup-accepted-losses.json`:
 * `{store, what, through, why}`. `what` is a table or collection, or `size`.
 * Versions up to the stamp `through` no longer count for it.
 */
export function readAccepted(text) {
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error('the accepted losses are not a list');
  return list.map((entry, i) => {
    const { store, what, through, why } = entry;
    const time = typeof through === 'string' ? parseStamp(through, 'utc-compact') : null;
    if (!store || !what || !why || time === null) throw new Error(`accepted loss ${i + 1} needs store, what, through (20261230T171439Z) and why`);
    return { store, what, time };
  });
}

/**
 * What would be gone with the versions in `drop`: a table that no kept version
 * has rows in, or one where every kept version has lost more than half of the
 * rows and more than 20.
 */
export function lossesOf(keep, drop, acceptedUntil = () => -Infinity) {
  const lost = new Map();
  for (const version of drop) {
    for (const [name, rows] of Object.entries(version.counts ?? {})) {
      if (version.time <= acceptedUntil(name)) continue;
      const left = Math.max(0, ...keep.map((k) => k.counts?.[name] ?? 0));
      const gone = (left === 0 && rows > 0) || (rows - left > 20 && left * 2 < rows);
      if (gone && rows > (lost.get(name)?.rows ?? 0)) lost.set(name, { rows, left, stamp: version.stamp });
    }
  }
  return [...lost].map(([name, l]) => `${name}: ${l.rows} rows in ${l.stamp}, at most ${l.left} in what would stay`);
}

/** Pure: which versions of one store stay and which go. Versions carry `contents` and `counts`. */
export function planStore(store, versions, now, accepted = []) {
  const acceptedUntil = (what) =>
    Math.max(-Infinity, ...accepted.filter((a) => a.store === store && a.what === what).map((a) => a.time));
  const plan = planSeries(versions, now, { smallerSince: acceptedUntil('size') });
  if (plan.blocked) return plan;
  // An upload that broke off can never be restored. It stays a week, so that
  // somebody can look, and then goes like any other old version.
  const broken = (v) => flawOf(v) && now - v.time >= AGED_MS;
  const keep = plan.keep.filter((v) => !broken(v));
  const drop = [...plan.drop, ...plan.keep.filter(broken)];
  const losses = lossesOf(keep, plan.drop, acceptedUntil);
  if (losses.length === 0) return { keep, drop, blocked: null };
  return {
    keep: [...keep, ...drop].sort((a, b) => b.time - a.time).map((v) => ({ ...v, reason: v.reason ?? 'nothing goes in this store' })),
    drop: [],
    blocked: `the last version with these rows would go (${losses.join('; ')})`,
  };
}

/**
 * Prune one store.
 *
 * @param {string} store `<kind>/<store>`
 * @param {object} source list(prefix) -> [{path, size, etag}], read(file) -> a
 *   path on disk whose bytes were checked, remove(file), forget() after each version
 * @returns {Promise<{store: string, problem: string|null, deleted: string[], planned: string[]}>}
 */
export async function pruneStore(store, source, { now, accepted = [], dryRun = true, log = console.log }) {
  const files = await source.list(`${store}/`);
  const sorted = sortFiles('cloudflare', files);
  const versions = sorted.series.get(store);
  if (!versions) throw new Error(`${store} is not a store the rule knows (SERIES in backup-retention.mjs)`);
  const result = { store, problem: null, deleted: [], planned: [] };
  if (versions.length === 0) return { ...result, problem: 'no version is stored at all' };

  for (const v of versions) {
    v.files.sort(byPath);
    if (flawOf(v)) continue; // the plan says what is wrong with it
    try {
      const parts = [];
      for (const f of v.files) parts.push(await source.read(f));
      Object.assign(v, await readArchive(store, parts));
    } catch (err) {
      v.unknown = `cannot be read: ${err.message.split('\n')[0]}`;
    } finally {
      await source.forget();
    }
  }

  const plan = planStore(store, versions, now, accepted);
  log(`\n=== ${store}: ${versions.length} version(s) stored, ${plan.keep.length} stay, ${plan.drop.length} ${dryRun ? 'would go' : 'go'}`);
  for (const v of plan.keep) log(`  keep    ${v.stamp}  ${(v.contents ?? 'unknown').slice(0, 12)}  ${v.reason}`);
  for (const f of [...sorted.notInList, ...sorted.badStamp]) log(`  keep    ${f.path}  not a name this rule knows`);
  // Newest part first: what is left of a broken-off delete is then a split
  // without its end, which never passes for a whole version.
  const going = plan.drop.flatMap((v) => [...v.files].reverse().map((f) => ({ ...f, version: v })));
  for (const f of going) log(`  ${dryRun ? 'would-delete' : 'delete'}: ${f.path}  ${(f.version.contents ?? 'broken upload').slice(0, 12)}`);
  result.planned = going.map((f) => f.path);
  result.problem = plan.blocked;
  if (plan.blocked) log(`  STOPPED, nothing goes in this store: ${plan.blocked}`);
  if (dryRun || going.length === 0) return result;

  for (const f of going) {
    await source.remove(f);
    result.deleted.push(f.path);
  }
  const after = new Map((await source.list(`${store}/`)).map((f) => [f.path, f]));
  const missing = plan.keep.flatMap((v) => v.files).filter((f) => after.get(f.path)?.size !== f.size);
  const left = going.filter((f) => after.has(f.path));
  if (missing.length) result.problem = `after deleting, a version that had to stay is not there: ${missing.map((f) => f.path).join(', ')}`;
  else if (left.length) result.problem = `still there after deleting: ${left.map((f) => f.path).join(', ')}`;
  return result;
}
