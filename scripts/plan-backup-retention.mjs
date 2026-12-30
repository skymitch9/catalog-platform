#!/usr/bin/env node
/**
 * DRY RUN of the "keep two" backup retention rule. Reads three listing files,
 * writes one Markdown report. It has no network, no credentials and no way to
 * remove anything, and it must stay that way: the report exists so the owner
 * can approve a list before any such code is written.
 *
 *   node scripts/plan-backup-retention.mjs \
 *     --cloudflare cloudflare.txt --drive drive.txt --outbox outbox.txt \
 *     --taken 2026-12-29T18:35:28-07:00 --out report.md
 *
 * Listings are `size|path` lines (`rclone lsf -R --files-only --format sp
 * --separator "|"`). `--taken` is when they were taken: ages count from then,
 * not from the clock. `--min-cloudflare`, `--min-drive` and `--min-outbox` set
 * the fewest files each may hold (the defaults fit today's counts and must
 * come down once old versions are really gone).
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

import { OUT_OF_SCOPE, Refusal, checkPlaces, parseListing, planPlaces } from './lib/backup-retention.mjs';

const MINIMUM = { cloudflare: 100, drive: 400, outbox: 50 };
const DAY_MS = 86_400_000;

const sum = (list) => list.reduce((n, x) => n + x.size, 0);
const filesOf = (versions) => versions.flatMap((v) => v.files);
const mb = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(2)} MB`);
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const block = (files) => ['```', ...files.map((f) => `${String(f.size).padStart(12)}  ${f.path}`), '```', ''];

/** The report as Markdown. Pure, so the tests read what the owner reads. */
export function buildReport(listings, { now, taken, minimum = MINIMUM, settings } = {}) {
  const plan = planPlaces(listings, now, settings);
  const places = [
    { key: 'cloudflare', name: 'Cloudflare (estate-backups)' },
    { key: 'drive', name: 'Google Drive' },
  ];
  const out = [];
  const say = (...lines) => out.push(...lines);

  say('# Backup retention: dry run', '');
  say('**DRY RUN. Nothing was deleted, and the program that wrote this cannot delete.**', '');
  say(`- Listings taken: ${taken}. Ages count from then.`);
  say('- Versions are judged by NAME, size and count only. Nobody looked inside them, so two versions may hold identical contents, most of all in the rarely changing stores. The spec counts a revision by its contents, for the daily databases too: that comparison has not been made, so no list here is final.');
  say('- Order matters: outbox file first, then Cloudflare, then Drive. Otherwise the uploader copies names back.');
  say('- Every night adds versions, so these names go out of date: make a new list right before acting on one.');
  say('- Training data is not in the Drive listing or in any total here.');
  say(`- Fewest files accepted per listing: ${places.concat({ key: 'outbox' }).map((p) => `${p.key} ${minimum[p.key]} (got ${listings[p.key].length})`).join(', ')}.`, '');

  say('## Totals', '');
  say('| Place | Files now | Size now | Files it WOULD delete | Size it WOULD delete | Files after | Size after |', '|---|--:|--:|--:|--:|--:|--:|');
  for (const { key, name } of places) {
    const drops = filesOf(plan.series.flatMap((s) => s[key]?.drop ?? []));
    const all = listings[key];
    say(`| ${name} | ${all.length} | ${mb(sum(all))} | ${drops.length} | ${mb(sum(drops))} | ${all.length - drops.length} | ${mb(sum(all) - sum(drops))} |`);
  }
  say('');

  say('## Per series', '', '| Series | Place | Versions now | Kept | WOULD delete | Size now | Size after |', '|---|---|--:|--:|--:|--:|--:|');
  for (const s of plan.series) {
    for (const { key } of places) {
      const p = s[key];
      if (!p) continue;
      const kept = sum(p.keep);
      say(`| ${s.id} (${s.kind}) | ${key} | ${p.keep.length + p.drop.length} | ${p.keep.length} | ${p.blocked ? '0, guard' : p.drop.length} | ${mb(kept + sum(p.drop))} | ${mb(kept)} |`);
    }
  }
  say('');

  const guarded = plan.series.flatMap((s) => places.filter(({ key }) => s[key]?.blocked).map(({ key }) => `- **${s.id}**, ${key}: ${s[key].blocked}`));
  say('## Damage guard: series where nothing goes', '', ...(guarded.length ? guarded : ['None.']), '');

  const kinds = [
    ['daily', settings?.ageing === false ? 'Databases that change daily: the 2 newest' : 'Databases that change daily: 2 newest, 1 ageing, 1 aged 7 days or more'],
    ['rare', 'Stores that change rarely: the 2 newest'],
  ];
  for (const [kind, title] of kinds) {
    say(`## ${title}`, '');
    for (const s of plan.series.filter((x) => x.kind === kind)) {
      for (const { key, name } of places) {
        const p = s[key];
        if (!p) continue;
        say(`### ${s.id}, ${name}`, '');
        if (p.blocked) say(`**Nothing goes: ${p.blocked}.**`, '');
        say(`Kept (${count(p.keep.length, 'version')}, ${mb(sum(p.keep))}):`, '');
        say('| Name | Age in days | Size | Why |', '|---|--:|--:|---|');
        for (const v of p.keep) {
          for (const f of v.files) say(`| ${f.path} | ${((now - v.time) / DAY_MS).toFixed(1)} | ${f.size} | ${v.reason} |`);
        }
        say('');
        if (key === 'drive' && s.notOnDriveYet.length) {
          say('Kept on Cloudflare and not on Drive yet (the uploader brings it):', '', ...s.notOnDriveYet.map((n) => `- ${n}`), '');
        }
        const later = p.drop.filter((v) => v.cloudflareFirst);
        const free = p.drop.filter((v) => !v.cloudflareFirst);
        if (free.length) say(`WOULD delete (${count(free.length, 'version')}, ${mb(sum(free))}):`, '', ...block(filesOf(free)));
        if (later.length) say(`WOULD delete, but only after Cloudflare's copy is gone (${count(later.length, 'version')}, ${mb(sum(later))}):`, '', ...block(filesOf(later)));
        if (!p.drop.length && !p.blocked) say('WOULD delete: nothing.', '');
      }
    }
  }

  const back = plan.series.flatMap((s) => s.drive.drop.flatMap((v) => v.wouldComeBack));
  say(`## Would come back (${count(back.length, 'file')}, ${mb(sum(back))})`, '');
  say('On the Drive list above, but the same file is still in the outbox. The daily check stores it again unless the outbox copy goes first.', '');
  if (back.length) say(...block(back));

  const listed = (title, key, note) => {
    say(`## ${title}`, '', note, '');
    for (const { key: place, name } of places) {
      const files = plan[place][key];
      say(`${name}: ${files.length ? `${count(files.length, 'file')}, ${mb(sum(files))}` : 'none'}`, '');
      if (files.length) say(...block(files));
    }
  };
  listed('Not in the list', 'notInList', 'No series covers these names. They are kept.');
  listed('Stamp does not parse', 'badStamp', 'The name belongs to a series but holds no real date. Kept, and it fills no slot.');

  say('## Out of scope: kept', '', '| Group | Why | Cloudflare | Drive |', '|---|---|--:|--:|');
  for (const { id, why } of OUT_OF_SCOPE) {
    const cf = plan.cloudflare.outOfScope.get(id);
    const dr = plan.drive.outOfScope.get(id);
    say(`| ${id} | ${why} | ${cf.length} (${mb(sum(cf))}) | ${dr.length} (${mb(sum(dr))}) |`);
  }
  say('');
  return out.join('\n');
}

// ── Command line ────────────────────────────────────────────────────────────

const FLAGS = ['cloudflare', 'drive', 'outbox', 'taken', 'out', 'min-cloudflare', 'min-drive', 'min-outbox'];

function readFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !FLAGS.includes(name)) throw new Refusal(`unknown argument ${argv[i]}`);
    if (name in flags) throw new Refusal(`--${name} is given twice`);
    if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Refusal(`--${name} needs a value`);
    flags[name] = argv[i + 1];
  }
  for (const name of FLAGS.slice(0, 5)) if (!flags[name]) throw new Refusal(`--${name} is missing`);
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

  const listings = {};
  const minimum = {};
  for (const place of ['cloudflare', 'drive', 'outbox']) {
    minimum[place] = Number(flags[`min-${place}`] ?? MINIMUM[place]);
    let text;
    try {
      text = readFileSync(flags[place], 'utf8');
    } catch (e) {
      throw new Refusal(`${place}: cannot read the listing (${e.code})`);
    }
    listings[place] = parseListing(text, place, minimum[place]);
  }
  checkPlaces(listings);

  const report = buildReport(listings, { now, taken: flags.taken, minimum });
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
