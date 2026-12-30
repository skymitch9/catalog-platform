#!/usr/bin/env node
/**
 * DRY RUN of the "up to four versions" backup retention rule. Reads five text files,
 * writes one Markdown report. It has no network, no credentials and no way to
 * remove anything, and it must stay that way: the report exists so the owner
 * can approve a list before any such code is written.
 *
 *   node scripts/plan-backup-retention.mjs \
 *     --cloudflare cloudflare.txt --drive drive.txt --outbox outbox.txt \
 *     --verified verified.txt --fingerprints fingerprints.txt \
 *     --taken 2026-12-29T18:35:28-07:00 --out report.md
 *
 * Cloudflare and Drive are `size|path` lines (`rclone lsf -R --files-only
 * --format sp --separator "|"`). The outbox and the list of verified files are
 * `path|size|time` lines (`--format pst`), with the project folder in front in
 * both. Fingerprints are `series|stamp|place|fingerprint` lines: what each
 * version CONTAINS, read beforehand by something else.
 *
 * `--taken` is when the listings were taken: ages count from then, not from
 * the clock. `--min-cloudflare`, `--min-drive`, `--min-outbox` and
 * `--min-verified` set the fewest lines each may hold (the defaults fit
 * today's counts and must come down once old versions are really gone).
 *
 * Anything doubtful about the input is a refusal (exit 1, no report). An
 * existing report is never overwritten, and a report inside this repo is
 * refused: the repo is public, the listings are not.
 *
 * The rule itself: `lib/backup-retention.mjs`.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { OLD_ROOT, OUT_OF_SCOPE, Refusal, checkPlaces, parseFingerprints, parseListing, parseTimedListing, planPlaces } from './lib/backup-retention.mjs';

const MINIMUM = { cloudflare: 100, drive: 400, outbox: 50, verified: 50 };
const DAY_MS = 86_400_000;

const sum = (list) => list.reduce((n, x) => n + x.size, 0);
const filesOf = (versions) => versions.flatMap((v) => v.files);
const mb = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(2)} MB`);
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const block = (files) => ['```', ...files.map((f) => `${String(f.size).padStart(12)}  ${f.path}`), '```', ''];

/** The report as Markdown. Pure, so the tests read what the owner reads. */
export function buildReport(input, { now, taken, minimum = MINIMUM } = {}) {
  const plan = planPlaces(input, now);
  const places = [
    { key: 'cloudflare', name: 'Cloudflare (estate-backups)' },
    { key: 'drive', name: 'Google Drive' },
  ];
  const all3 = [{ key: 'outbox', name: 'docker1 outbox' }, ...places];
  const goingFrom = (key) =>
    plan.series.flatMap((s) => (key === 'outbox' ? s.outbox.drop : filesOf(s[key]?.drop ?? [])));
  const print = (v) => (v.contents ? v.contents.slice(0, 8) : v.unknown ?? 'not read');
  const out = [];
  const say = (...lines) => out.push(...lines);

  say('# Backup retention: dry run by contents', '');
  say('**DRY RUN. Nothing was deleted, and the program that wrote this cannot delete.**', '');
  say('| Place | Now | Would delete | After |', '|---|--:|--:|--:|');
  const cell = (n, size) => `${count(n, 'file')}, ${mb(size)}`;
  for (const { key, name } of all3) {
    const drops = goingFrom(key);
    const all = input[key];
    say(`| ${name} | ${cell(all.length, sum(all))} | ${cell(drops.length, sum(drops))} | ${cell(all.length - drops.length, sum(all) - sum(drops))} |`);
  }
  const fromOld = ['outbox', 'drive'].map((key) => goingFrom(key).filter((f) => f.path.startsWith(OLD_ROOT)));
  say('', `The oldest folder, ${OLD_ROOT}, is part of these totals (${cell(fromOld[1].length, sum(fromOld[1]))} would go on Drive) and has a list of its own below.`);
  say('');
  say(`- Listings taken: ${taken}. Ages count from then.`);
  say('- Every night adds versions, so these names go out of date: **make a new list right before any real run.** This one is for reading and approving the rule.');
  say('- A version counts by what is INSIDE it. Two nights with the same contents are one version, and the newest archive stands for it.');
  say('- Kept per store, up to 4: the last two different contents, one copy at least 7 days old, and one that is getting there.');
  say('- A store whose contents never changed keeps its newest and its oldest archive.');
  say("- Drive keeps everything Cloudflare keeps, plus its own last two different contents.");
  say('- If the contents of a version that matters are not known, nothing goes in that store.');
  say('- "not read" beside a kept name: it stays for its age, so its contents did not matter. Names on a list to go are older than the last two contents, or repeat one of them, or are not the one picked by age.');
  say('- Training data is kept and was left out of these listings, so it is in no total here.', '');

  say('## Order', '');
  say('1. docker1 outbox: the copies on its list, each only if its full line (path, size, time) is still in the verified list.');
  say('2. Cloudflare.');
  say('3. Google Drive.', '');
  say('In any other order the uploader copies the names back to Drive.', '');

  const guarded = plan.series.flatMap((s) => {
    const why = [...new Set(places.map(({ key }) => s[key]?.blocked).filter(Boolean))];
    return why.length ? [`- **${s.id}**: ${why.join('; ')}`] : [];
  });
  say('## Stores where nothing goes', '', 'Stopped, because something is not known or looks damaged:', '', ...(guarded.length ? guarded : ['- none']), '');
  const idle = plan.series.filter((s) => places.every(({ key }) => !s[key]?.blocked && !s[key]?.drop.length));
  say('Nothing to remove, every version there is one to keep:', '');
  say(...(idle.length ? idle.map((s) => `- **${s.id}**: ${places.filter(({ key }) => s[key]).map(({ key, name }) => `${count(s[key].keep.length, 'version')} on ${name}`).join(', ')}`) : ['- none']), '');

  say('## Per store', '', '| Store | Place | Versions now | Kept | WOULD delete | Size now | Size after |', '|---|---|--:|--:|--:|--:|--:|');
  for (const s of plan.series) {
    for (const { key } of places) {
      const p = s[key];
      if (!p) continue;
      const kept = sum(p.keep);
      say(`| ${s.id} | ${key} | ${p.keep.length + p.drop.length} | ${p.keep.length} | ${p.blocked ? '0, stopped' : p.drop.length} | ${mb(kept + sum(p.drop))} | ${mb(kept)} |`);
    }
  }
  say('');

  for (const s of plan.series) {
    for (const { key, name } of places) {
      const p = s[key];
      if (!p) continue;
      say(`### ${s.id}, ${name}`, '');
      if (p.blocked) say(`**Nothing goes: ${p.blocked}.**`, '');
      say(`Kept (${count(p.keep.length, 'version')}, ${mb(sum(p.keep))}):`, '');
      say('| Name | Age in days | Size | Contents | Why |', '|---|--:|--:|---|---|');
      for (const v of p.keep) {
        for (const f of v.files) say(`| ${f.path} | ${((now - v.time) / DAY_MS).toFixed(1)} | ${f.size} | ${print(v)} | ${v.reason} |`);
      }
      say('');
      if (key === 'drive' && s.notOnDriveYet.length) {
        say('Kept on Cloudflare and not on Drive yet (the uploader brings it):', '', ...s.notOnDriveYet.map((n) => `- ${n}`), '');
      }
      // What has to be gone before a Drive name can go for good.
      const drops = p.drop.filter((v) => !v.id.startsWith(OLD_ROOT));
      const groups = [
        ['', drops.filter((v) => !v.cloudflareFirst && !v.outboxFirst?.length)],
        [', but only after the outbox copy is gone', drops.filter((v) => v.outboxFirst?.length)],
        [", but only after Cloudflare's copy is gone", drops.filter((v) => v.cloudflareFirst && !v.outboxFirst?.length)],
      ];
      for (const [when, list] of groups) {
        if (list.length) say(`WOULD delete${when} (${count(list.length, 'version')}, ${mb(sum(list))}):`, '', ...block(filesOf(list)));
      }
      const old = p.drop.length - drops.length;
      if (old) say(`WOULD delete from ${OLD_ROOT}: ${count(old, 'version')}, listed under its own heading.`, '');
      if (!p.drop.length && !p.blocked) say('WOULD delete: nothing.', '');
    }
  }

  const fromOutbox = goingFrom('outbox');
  say('## docker1 outbox', '');
  say('Copies that wait on docker1 although Drive has them. Only copies of versions on the Drive list above are here, and each has its exact line in the verified list.', '');
  say(`WOULD delete, before anything else (${count(fromOutbox.length, 'file')}, ${mb(sum(fromOutbox))}):`, '');
  if (fromOutbox.length) say(...block(fromOutbox));
  const left = plan.series.flatMap((s) => s.outbox.keep);
  say(`Kept in the outbox (${count(left.length, 'file')}, ${mb(sum(left))}):`, '');
  if (left.length) say('| Name | Size | Why |', '|---|--:|---|', ...left.map((f) => `| ${f.path} | ${f.size} | ${f.reason} |`), '');

  const oldKept = plan.series.flatMap((x) => filesOf(x.drive.keep)).filter((f) => f.path.startsWith(OLD_ROOT));
  say(`## The oldest folder: ${OLD_ROOT}`, '');
  say('Two nights of stores that go on in the newer folder, judged together with them. Order: the docker1 copies, the Drive copies, then the status files the uploader keeps for this project.', '');
  if (oldKept.length) say(`Kept (${count(oldKept.length, 'file')}), so the project and its status files stay too:`, '', ...block(oldKept));
  say(`WOULD delete on Drive (${count(fromOld[1].length, 'file')}, ${mb(sum(fromOld[1]))}), and the same names in the docker1 outbox first (${count(fromOld[0].length, 'file')}):`, '');
  if (fromOld[1].length) say(...block(fromOld[1]));

  const listed = (title, note, pick) => {
    say(`## ${title}`, '', note, '');
    for (const { key: place, name } of all3) {
      const files = pick(plan[place]);
      say(`${name}: ${files.length ? `${count(files.length, 'file')}, ${mb(sum(files))}` : 'none'}`, '');
      if (files.length) say(...block(files));
    }
  };
  say('## Out of scope: kept', '', '| Group | Why | docker1 outbox | Cloudflare | Drive |', '|---|---|--:|--:|--:|');
  for (const { id, why } of OUT_OF_SCOPE) {
    const cells = all3.map(({ key }) => plan[key].outOfScope.get(id)).map((files) => (files.length ? `${files.length} (${mb(sum(files))})` : 'none listed'));
    say(`| ${id} | ${why} | ${cells.join(' | ')} |`);
  }
  say('');
  listed('Not in the list', 'No store covers these names. They are kept.', (p) => p.notInList);
  listed('Stamp does not parse', 'The name belongs to a store but holds no real date. Kept, and it fills no place.', (p) => p.badStamp);

  say('## Input', '');
  say(`Fewest lines accepted per file: ${Object.keys(MINIMUM).map((key) => `${key} ${minimum[key]} (got ${input[key].length})`).join(', ')}. Fingerprints: ${input.fingerprints.length}.`, '');
  return out.join('\n');
}

// ── Command line ────────────────────────────────────────────────────────────

const NEEDED = ['cloudflare', 'drive', 'outbox', 'verified', 'fingerprints', 'taken', 'out'];
const FLAGS = [...NEEDED, ...Object.keys(MINIMUM).map((name) => `min-${name}`)];

function readFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !FLAGS.includes(name)) throw new Refusal(`unknown argument ${argv[i]}`);
    if (name in flags) throw new Refusal(`--${name} is given twice`);
    if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Refusal(`--${name} needs a value`);
    flags[name] = argv[i + 1];
  }
  for (const name of NEEDED) if (!flags[name]) throw new Refusal(`--${name} is missing`);
  return flags;
}

function main(argv) {
  const flags = readFlags(argv);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(flags.taken) || Number.isNaN(Date.parse(flags.taken))) {
    throw new Refusal('--taken must be a date and time with its zone, like 2026-12-29T18:35:28-07:00');
  }
  const now = Date.parse(flags.taken);
  // A time ahead of the clock would make young versions look aged.
  if (now > Date.now() + 300_000) throw new Refusal('--taken is in the future');

  const target = resolve(flags.out);
  const inRepo = relative(resolve(dirname(fileURLToPath(import.meta.url)), '..'), target);
  if (!inRepo.startsWith('..') && !isAbsolute(inRepo)) throw new Refusal('--out is inside this public repo');

  const read = (name) => {
    try {
      return readFileSync(flags[name], 'utf8');
    } catch (e) {
      throw new Refusal(`${name}: cannot read the file (${e.code})`);
    }
  };
  const input = {};
  const minimum = {};
  for (const name of Object.keys(MINIMUM)) {
    minimum[name] = Number(flags[`min-${name}`] ?? MINIMUM[name]);
    const parse = name === 'cloudflare' || name === 'drive' ? parseListing : parseTimedListing;
    input[name] = parse(read(name), name, minimum[name]);
  }
  checkPlaces(input);
  input.fingerprints = parseFingerprints(read('fingerprints'), input);

  const report = buildReport(input, { now, taken: flags.taken, minimum });
  try {
    writeFileSync(target, report, { flag: 'wx' });
  } catch (e) {
    throw new Refusal(e.code === 'EEXIST' ? 'the report file exists already; give it a new name' : `cannot write the report (${e.code})`);
  }
  console.log(`DRY RUN: nothing was deleted. Report: ${target}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    console.error(`Refused, no report written: ${e.message}`);
    process.exit(1);
  }
}
