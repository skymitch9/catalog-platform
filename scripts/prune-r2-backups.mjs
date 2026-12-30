#!/usr/bin/env node
/**
 * The nightly prune of the private `estate-backups` bucket: keeps the versions
 * of each store that really DIFFER, up to 4, and deletes the rest. Runs as the
 * `retention` job of `.github/workflows/backup.yml`.
 *
 *   node scripts/prune-r2-backups.mjs estate-backups <kind/store> ...            # dry run
 *   node scripts/prune-r2-backups.mjs estate-backups <kind/store> ... --delete   # for real
 *   node scripts/prune-r2-backups.mjs --from <folder> <kind/store> ...           # dry run on local copies
 *
 * The rule, the order of the checks and what stops a store:
 * `lib/backup-prune.mjs`. What counts as different: `lib/backup-contents.mjs`.
 * Until 2026-12-30 this kept the newest 8, whatever was in them.
 *
 * - Without `--delete` nothing is deleted. `--from` cannot delete at all.
 * - Every stored version is downloaded and opened each night, so an archive
 *   that went bad shows the next day. A dry run does that too.
 * - Exit 1 when a store was stopped or something failed. The workflow then
 *   reports the run as failed on /status. The other stores are still done.
 * - After an error while deleting, nothing more is deleted anywhere.
 *
 * It needs Node 22.13+, `tar`, and for the bucket CLOUDFLARE_API_TOKEN and
 * CLOUDFLARE_ACCOUNT_ID. No Worker is involved, so it also runs when the
 * estate itself is down.
 *
 * ⚠️ The store list is an argument on purpose: the retention step of backup.yml
 * is the list, and tests compare it with `KNOWN_BACKUP_PREFIXES` and `SERIES`.
 */

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { pruneStore, readAccepted } from './lib/backup-prune.mjs';

const ACCEPTED = fileURLToPath(new URL('./backup-accepted-losses.json', import.meta.url));
const TRIES = 4;

class DeleteFailed extends Error {}

/** Checks a file on disk against its listing. A plain R2 etag is the MD5 of the bytes. */
async function checkBytes(path, { path: key, size, etag }) {
  const got = (await stat(path)).size;
  if (got !== size) throw new Error(`${basename(key)}: ${got} of ${size} bytes arrived`);
  if (!/^[0-9a-f]{32}$/.test(etag ?? '')) return false;
  const md5 = createHash('md5');
  for await (const chunk of createReadStream(path)) md5.update(chunk);
  if (md5.digest('hex') !== etag) throw new Error(`${basename(key)}: the bytes do not match the stored checksum`);
  return true;
}

/** Copies go to a scratch folder, one version at a time: the runner's disk is small. */
function scratch(root, fetchTo) {
  const seen = { read: 0, checksum: 0 };
  return {
    seen,
    async read(file) {
      const to = join(root, basename(file.path));
      await fetchTo(file, to);
      if (await checkBytes(to, file)) seen.checksum += 1;
      seen.read += 1;
      return to;
    },
    async forget() {
      await rm(root, { recursive: true, force: true });
      await mkdir(root, { recursive: true });
    },
  };
}

/** The bucket, over Cloudflare's REST API. */
export function bucketSource({ bucket, account, token, root, api = 'https://api.cloudflare.com/client/v4', wait = 2000 }) {
  const objects = `${api}/accounts/${account}/r2/buckets/${bucket}/objects`;
  const url = (key) => `${objects}/${key.split('/').map(encodeURIComponent).join('/')}`;
  async function ask(address, use, options = {}) {
    for (let n = 1; ; n += 1) {
      try {
        const res = await fetch(address, { ...options, headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok && !(options.method === 'DELETE' && res.status === 404)) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
        return await use(res);
      } catch (err) {
        if (n === TRIES) throw err;
        await new Promise((r) => setTimeout(r, wait * 2 ** n));
      }
    }
  }
  return {
    async list(prefix) {
      const all = [];
      let cursor;
      do {
        const query = new URLSearchParams({ per_page: '1000', prefix, ...(cursor && { cursor }) });
        const body = await ask(`${objects}?${query}`, (res) => res.json());
        if (!body.success || !Array.isArray(body.result)) throw new Error(`the listing of ${prefix} was refused: ${JSON.stringify(body.errors ?? null)}`);
        all.push(...body.result.map((o) => ({ path: o.key, size: Number(o.size), etag: o.etag })));
        cursor = body.result_info?.is_truncated ? body.result_info.cursor : undefined;
        if (body.result_info?.is_truncated && !cursor) throw new Error(`the listing of ${prefix} is not complete`);
      } while (cursor);
      return all;
    },
    ...scratch(root, (file, to) => ask(url(file.path), (res) => pipeline(Readable.fromWeb(res.body), createWriteStream(to)))),
    remove: (file) =>
      ask(url(file.path), (res) => res.arrayBuffer(), { method: 'DELETE' }).catch((err) => {
        throw new DeleteFailed(`${file.path} could not be deleted: ${err.message}`);
      }),
  };
}

/** Local copies laid out like the bucket. Has no way to delete. */
export function folderSource({ folder, root }) {
  return {
    async list(prefix) {
      const names = await readdir(join(folder, prefix));
      return Promise.all(names.map(async (name) => ({ path: `${prefix}${name}`, size: (await stat(join(folder, prefix, name))).size })));
    },
    ...scratch(root, (file, to) => copyFile(join(folder, file.path), to)),
    remove: () => {
      throw new DeleteFailed('local copies are for a dry run only');
    },
  };
}

/** All stores, one after the other. Returns the exit code. */
export async function pruneAll(stores, source, { now, accepted, dryRun, log = console.log }) {
  if (dryRun) log('DRY RUN: nothing is deleted.');
  const problems = [];
  const deleted = [];
  let planned = 0;
  for (const store of stores) {
    try {
      const r = await pruneStore(store, source, { now, accepted, dryRun, log });
      planned += r.planned.length;
      deleted.push(...r.deleted);
      if (r.problem) problems.push(`${store}: ${r.problem}`);
    } catch (err) {
      problems.push(`${store}: ${err.message}`);
      log(`\n=== ${store}: FAILED: ${err.message}`);
      if (err instanceof DeleteFailed) break;
    }
  }
  log(dryRun ? `\nDRY RUN: ${planned} file(s) would go, nothing was deleted.` : `\n${deleted.length} of ${planned} planned file(s) deleted.`);
  log(`${source.seen.read} file(s) read whole, ${source.seen.checksum} of them checked against the stored checksum.`);
  for (const p of problems) log(`::error::Backup retention: ${p}`);
  if (problems.length) log('How to answer a stopped store: docs/access/backup-restore.md §3.1');
  return problems.length ? 1 : 0;
}

async function main(argv) {
  const args = [...argv];
  const take = (name) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args.splice(i, 2)[1];
  };
  const folder = take('--from');
  const dryRun = !args.includes('--delete');
  const names = args.filter((a) => a !== '--delete');
  const bucket = folder ? null : names.shift();
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } = process.env;
  const wrong =
    names.some((a) => a.startsWith('--')) ? `unknown option ${names.find((a) => a.startsWith('--'))}`
    : names.length === 0 || (!folder && bucket.includes('/')) ? 'usage: prune-r2-backups.mjs <bucket> <kind/store> ... [--delete]  |  --from <folder> <kind/store> ...'
    : folder && !dryRun ? '--from is a dry run on local copies, it cannot be used with --delete'
    : !folder && (!token || !account) ? 'CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set'
    : null;
  if (wrong) {
    console.error(wrong);
    return 1;
  }
  const accepted = readAccepted(await readFile(ACCEPTED, 'utf8'));
  const root = await mkdtemp(join(tmpdir(), 'backup-prune-'));
  try {
    const source = folder ? folderSource({ folder: resolve(folder), root }) : bucketSource({ bucket, account, token, root });
    return await pruneAll(names, source, { now: Date.now(), accepted, dryRun });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
