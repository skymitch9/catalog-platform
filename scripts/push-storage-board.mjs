#!/usr/bin/env node
/**
 * push-storage-board.mjs — measure every R2 bucket and merge a `storage`
 * section into the shared agent-board draft.
 *
 * Owner ask, 2026-08-18: a blob-storage panel on /status — objects, size, last
 * write and a monthly cost estimate, per bucket.
 *
 * ⚠️ IT FOLLOWS CONTRACT §9 AND YOU MUST NOT SHORTCUT IT. The board is ONE
 * last-write-wins row holding ONE JSON object, so a push carrying only this
 * section would DELETE `agents`, `events`, `usage` and `processing`. This
 * read-modify-writes `.local/agent-board.json` and then execs
 * `push-agent-board.mjs`, which is the one implementation of the POST and the
 * only code in the estate that opens the token custody file. Two scripts that
 * both knew the bearer ritual would be two places for the BOM incident to
 * happen again (docs/access/agent-board.md §3).
 *
 * ⚠️ IT DECLARES ITS SECTION. `X-Estate-Sections: storage` tells the Worker to
 * restamp `storage` and nothing else, so a run that measures identical sizes
 * still says "measured just now" — which is the honest reading for a
 * measurement, as opposed to a content diff. Every other section keeps its own
 * age. See agent-board-contract.md §9.
 *
 * ⚠️ WHY `wrangler r2 bucket info` AND NOT A LISTING. It is ONE call per bucket
 * against Cloudflare's own accounting, needs no API token (it uses this
 * machine's wrangler login), and costs nothing that scales with object count. A
 * listing would be O(objects) and would have to page. The price is that
 * `bucket_size` arrives as a rounded human string — parsed, approximated and
 * LABELLED as such in scripts/lib/storage-board.mjs.
 *
 * Usage:
 *   node scripts/push-storage-board.mjs --by "storage@home-pc"
 *   node scripts/push-storage-board.mjs --dry-run --print
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildStorageSection } from './lib/storage-board.mjs';
import { buildArchiveBlock } from './lib/archive-board.mjs';
import { tailFile } from './lib/logs-board.mjs';
import { mergeAndPush } from './lib/board-draft.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRAFT = path.join(ROOT, '.local', 'agent-board.json');
const WRANGLER_BIN = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const valueOf = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };

/**
 * One bucket's info, via wrangler.
 *
 * ⚠️ `wrangler` on Windows sometimes prints success and exits non-zero
 * (docs/access/agent-board.md §6), so the JSON is what is trusted, not the exit
 * code: if a JSON object can be found in stdout it is used regardless. A run
 * that both fails AND prints nothing parseable throws, and the caller turns
 * that into one row's error rather than a dead panel.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * `bucket info`, with a zero treated as a reason to ask again.
 *
 * ⚠️ MEASURED 2026-08-18: Cloudflare's bucket-metrics endpoint intermittently
 * returns a well-formed SUCCESS carrying 0 objects / 0 B for a bucket that
 * holds gigabytes. Six of eight buckets came back empty in one run — including
 * estate-backups — while three serial calls by hand at the same moment returned
 * the right figures every time. So the reading is what fails, not the data, and
 * a retry is the cheapest thing that distinguishes them.
 *
 * A zero that survives every attempt is handed on as a zero and the projection
 * turns it into "unknown" — this layer retries, it does not interpret.
 */
async function bucketInfoVerified(name, attempts = 3) {
  let last = null;
  for (let i = 0; i < attempts; i++) {
    last = await bucketInfo(name);
    const zero = String(last?.object_count ?? '') === '0' && /^0\s*B$/i.test(String(last?.bucket_size ?? ''));
    if (!zero) return last;
    if (i < attempts - 1) await sleep(400 * (i + 1));
  }
  return last;
}

async function bucketInfo(name) {
  let stdout = '';
  let stderr = '';
  try {
    // ⚠️ NODE'S OWN BINARY RUNNING WRANGLER'S JS ENTRY, never `npx`. Node 20
    // refuses to execFile a Windows `.cmd` without `shell: true` (it answers
    // `spawn EINVAL`, measured 2026-08-18), and turning the shell on to work
    // around that would put a bucket name through cmd's quoting rules for no
    // benefit. Resolving the module skips both problems and pins the version
    // this repo installed rather than whatever npx decides to fetch.
    ({ stdout } = await execFileAsync(
      process.execPath,
      [WRANGLER_BIN, 'r2', 'bucket', 'info', name, '--json'],
      { cwd: path.join(ROOT, 'apps', 'auth-worker'), timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
    ));
  } catch (err) {
    stdout = err?.stdout || '';
    // ⚠️ KEEP STDERR. With no Cloudflare login wrangler prints only a newline
    // on stdout and says why on stderr (measured 2026-12-03); dropping stderr
    // left "no JSON object in wrangler output" and the board a bare "unknown".
    stderr = String(err?.stderr || '').replace(/\x1b\[[0-9;]*m/g, '').trim();
    if (!stdout.trim()) throw new Error(stderr.slice(-500) || err?.shortMessage || err?.message || 'wrangler produced no output');
  }
  // wrangler prints a banner and warnings before the JSON; take the last object.
  const start = stdout.lastIndexOf('{');
  const end = stdout.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`no JSON object in wrangler output${stderr ? `: ${stderr.slice(-500)}` : ''}`);
  }
  return JSON.parse(stdout.slice(start, end + 1));
}

/**
 * Where the archive's artefacts live. Same resolution as push-logs-board.mjs —
 * the audiobook repo is a SIBLING and its location is not guaranteed.
 */
function resolveArchiveRoot() {
  const explicit = valueOf('--root');
  if (explicit) return path.resolve(explicit);
  for (const g of [
    path.resolve(ROOT, '..', 'bookbuddy', 'audiobook_catalog'),
    path.resolve(ROOT, '..', 'audiobook_catalog'),
  ]) {
    if (fs.existsSync(path.join(g, 'output_files'))) return g;
  }
  return null;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''));
  } catch {
    return null;
  }
}

/**
 * The archive task's next fire, from Task Scheduler itself.
 *
 * ⚠️ READ, NEVER COMPUTED. "It runs hourly so the next one is an hour after
 * the last" is an inference that goes wrong the moment the task is disabled,
 * retried, or missed while the machine slept — and a status row confidently
 * predicting a run that will not happen is worse than one saying nothing. A
 * failure here yields null and the row says the next run is unknown.
 */
async function archiveNextRun(taskName = 'AudiobookArchiveR2') {
  try {
    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-Command',
        `(Get-ScheduledTaskInfo -TaskName '${taskName}' -ErrorAction Stop | Select-Object -ExpandProperty NextRunTime).ToUniversalTime().ToString('o')`],
      { timeout: 30_000 },
    );
    const iso = stdout.trim();
    return Number.isFinite(Date.parse(iso)) ? new Date(Date.parse(iso)).toISOString() : null;
  } catch {
    return null;
  }
}

async function main() {
  const section = await buildStorageSection(bucketInfoVerified);

  // ── The archive block ───────────────────────────────────────────
  //
  // ⚠️ IT RIDES INSIDE `storage` RATHER THAN BEING ITS OWN SECTION, because
  // the owner's correction was that this whole surface is ONE question ("is my
  // library backed up, and is it moving") rather than two. One section is also
  // one per-section timestamp, so the panel cannot show a fresh bucket count
  // beside an archive figure measured an hour earlier.
  const archiveRoot = resolveArchiveRoot();
  if (archiveRoot) {
    const out = path.join(archiveRoot, 'output_files');
    const logPath = path.join(out, 'audio_archive.log');
    let logText = null;
    try {
      // ⚠️ A TAIL, NOT A READ. audio_archive.log was 179 KB mid-seed and grows
      // with every file; the denominator lives in its most recent progress
      // line, so the last window is all this needs.
      logText = tailFile(logPath, 200).lines.join('\n');
    } catch { /* no log yet — buildArchiveBlock reports the percent as unknown */ }

    section.archive = buildArchiveBlock({
      manifest: readJson(path.join(out, 'audio_archive_manifest.json')),
      lock: readJson(path.join(out, 'audio_archive.lock')),
      logText,
      // ⚠️ The retrieval proof is written by whoever RUNS one, not by this
      // pusher — a job cannot certify its own output. It is carried through
      // from a file the prover writes; absent means NOT PROVEN, which the row
      // states in those words rather than leaving the line blank.
      restore: readJson(path.join(out, 'audio_archive_restore_test.json')),
      nowMs: Date.now(),
    });
    section.archive.next_run_at = await archiveNextRun();
  } else {
    section.archive = {
      available: false,
      note: 'The audiobook repo could not be found from this machine, so the archive’s progress is unknown — this is not a measurement of zero.',
    };
  }

  if (has('--print')) console.log(JSON.stringify(section, null, 2));

  const measured = `${section.measured}/${section.of} buckets`;
  const size = Number.isFinite(section.total_bytes) ? `${(section.total_bytes / 1e9).toFixed(1)} GB` : 'size unknown';
  const cost = Number.isFinite(section.total_cost_usd_month) ? `$${section.total_cost_usd_month.toFixed(2)}/mo` : 'cost unknown';
  console.log(`[storage] ${measured} · ${size} · ${cost}`);
  const a = section.archive;
  if (a?.available) {
    const pct = Number.isFinite(a.percent) ? `${a.percent.toFixed(1)}%` : 'percent unknown';
    console.log(`[archive] ${pct} · ${a.files_done}/${a.files_total ?? '?'} files · ${a.transfer} · ${a.failure_count} failure(s)`);
  } else {
    console.log('[archive] not measured — see the note in the pushed section.');
  }
  for (const b of section.buckets.filter((x) => x.error)) console.log(`  [WARN] ${b.name}: ${b.error}`);

  if (has('--dry-run')) {
    console.log('[storage] --dry-run: nothing written, nothing pushed.');
    return 0;
  }

  // ⚠️ THE DRAFT MERGE IS SHARED (scripts/lib/board-draft.mjs), not copied.
  // Contract §9's rule — read the draft, set your key, push it WHOLE — is four
  // lines of discipline, and four lines copied into three pushers is three
  // chances for one to drift into deleting somebody else's section.
  return mergeAndPush({
    root: ROOT,
    sections: { storage: section },
    by: valueOf('--by') || 'storage-board@home-pc',
  });
}

main().then((code) => process.exit(code)).catch((err) => {
  console.error(`[storage] ${err?.stack || err}`);
  process.exit(1);
});
