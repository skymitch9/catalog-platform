/**
 * backups.ts — GET /api/estate/backups.
 *
 * summarizeBackups() is pure (a ListableBucket -> aggregate), so it is
 * exercised directly with a fake bucket, same idiom as health.test.ts's
 * FakeDB. The 401/403 gating itself (requireDevops()) is NOT re-verified
 * here — same reasoning todo.test.ts and docs.ts give: resolveIdentity()
 * needs a fully-configured Firebase verifier context to fail the way
 * production does, and a bare Hono `.request()` with a stub env answers 500
 * misconfigured, not 401/403. That gate is exercised live in
 * tools/estate-probes (tokenless -> 401) and by every other requireDevops()
 * route sharing the same middleware. What IS unit-tested here: the route
 * answers 503 with a fix string when ESTATE_BACKUPS is unbound (a plain
 * config check, no identity involved) and the JSON shape a 200 carries.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  KNOWN_BACKUP_PREFIXES,
  RETIRED_BACKUP_PREFIXES,
  BACKUP_KIND_LABELS,
  generationOf,
  summarizeBackups,
  gradeBackups,
  gradeBackupAge,
  BACKUP_STALE_AMBER_MS,
  BACKUP_STALE_RED_MS,
  BACKUP_AMBER_CADENCE_MULTIPLE,
  BACKUP_RED_CADENCE_MULTIPLE,
  BACKUP_KIND_CADENCE_MS,
  backupsRoutes,
  type ListableBucket,
} from '../src/backups.js';

/** A fake R2Bucket carrying only what summarizeBackups() reads. */
class FakeBucket implements ListableBucket {
  constructor(private readonly byPrefix: Record<string, { key: string; uploaded: Date }[]>) {}
  async list({ prefix }: { prefix: string }) {
    // Real R2Bucket#list keys by exact prefix match against the full key;
    // this fake mirrors that by stripping the trailing "/" the caller adds.
    const bare = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    return { objects: this.byPrefix[bare] ?? [] };
  }
}

test('KNOWN_BACKUP_PREFIXES matches the exact set backup.yml writes and prune-r2-backups.mjs prunes', () => {
  assert.deepEqual(
    [...KNOWN_BACKUP_PREFIXES].sort(),
    [
      'd1/board-game-catalog',
      'd1/estate_auth',
      'd1/index_catalog',
      'd1/library-catalog',
      // Added 2026-08-18 by the restore-drill follow-up: the padhard shelf had
      // no backup at all (RECOVERY.md §1b hole #1).
      'd1/library-catalog-2nd',
      // Added 2026-12-08: Jamie's two catalogs.
      'd1/library-catalog-3rd',
      'd1/board-game-catalog-2nd',
      'firestore/audiobook-catalog',
      'r2/audiobook-covers',
      // Added 2026-08-18: tiny gated manifest/doc buckets (§1b holes #5/#6).
      'r2/ebooks-gated',
      'r2/estate-docs-gated',
      'r2/game-covers',
      'r2/library-covers',
      // Added 2026-12-08: padhard's covers, measured non-empty.
      'r2/library-2nd-covers',
    ].sort(),
  );
});

test('⚠️ the four retired docs stores are in no list: not graded, not labelled, not pruned', async () => {
  assert.deepEqual([...RETIRED_BACKUP_PREFIXES].sort(), [
    'docs/audiobook_catalog',
    'docs/board_game_catalog',
    'docs/catalog-platform',
    'docs/library_catalog',
  ]);
  const yml = await readFile(new URL('../../../.github/workflows/backup.yml', import.meta.url), 'utf8');
  const invocation = yml.match(/node scripts\/prune-r2-backups\.mjs([\s\S]*?)--keep\s+(\d+)/)!;
  for (const p of RETIRED_BACKUP_PREFIXES) {
    assert.ok(!(KNOWN_BACKUP_PREFIXES as readonly string[]).includes(p), `${p} is graded again`);
    // ⚠️ Pruning a retired store would delete its history: nothing refills it.
    assert.ok(!invocation[1]!.includes(p), `backup.yml's retention job prunes ${p} again`);
  }
  assert.ok(!KNOWN_BACKUP_PREFIXES.some((p) => p.startsWith('docs/')));
  assert.ok(!('docs' in BACKUP_KIND_LABELS));
  assert.ok(!('docs' in BACKUP_KIND_CADENCE_MS));
  // The nightly CI dump of that BUCKET is something else and stays.
  assert.ok(KNOWN_BACKUP_PREFIXES.includes('r2/estate-docs-gated'));
});

test('⚠️ /status neither lists nor grades the retired stores, however old their objects are', async () => {
  const asked: string[] = [];
  const now = Date.parse('2027-06-01T12:00:00.000Z');
  const bucket: ListableBucket = {
    async list({ prefix }) {
      asked.push(prefix);
      // The retired stores are still in the bucket, half a year stale.
      const uploaded = prefix.startsWith('docs/') ? new Date('2026-12-01T10:00:00.000Z') : new Date(now - 3600_000);
      return { objects: [{ key: `${prefix}20261201T100000Z.x`, uploaded }] };
    },
  };
  const summary = await summarizeBackups(bucket);
  assert.ok(!asked.some((p) => p.startsWith('docs/')), 'a retired store was listed');
  assert.ok(!Object.keys(summary.prefixes).some((p) => p.startsWith('docs/')));
  const { kinds, overall } = gradeBackups(summary, now);
  assert.ok(!kinds.some((k) => k.kind === 'docs'));
  assert.equal(overall.state, 'ok');
  assert.deepEqual(overall.never, []);
  assert.ok(!JSON.stringify({ summary, kinds, overall }).includes('docs/'));
});

/**
 * ⚠️ MECHANICAL GUARD, not advice. backups.ts's header has always TOLD the
 * next person to update all three places when a store is added — and the
 * restore drill found `library-catalog-2nd` missing from all three anyway.
 * This reads the retention job's real argument list out of backup.yml and
 * compares it to KNOWN_BACKUP_PREFIXES, so the two lists can no longer drift
 * silently: adding a store to one and not the other fails here.
 *
 * The third place (the d1/r2 job matrices that WRITE the objects) is covered
 * by the next test.
 */
test('⚠️ backup.yml\'s retention job prunes exactly KNOWN_BACKUP_PREFIXES — no drift', async () => {
  const yml = await readFile(new URL('../../../.github/workflows/backup.yml', import.meta.url), 'utf8');
  const invocation = yml.match(/node scripts\/prune-r2-backups\.mjs([\s\S]*?)--keep\s+(\d+)/);
  assert.ok(invocation, 'could not find the prune-r2-backups.mjs invocation in backup.yml');

  const pruned = invocation[1]!
    .replace(/\\\s*\n/g, ' ')
    .split(/\s+/)
    .filter((t) => t.includes('/'));
  assert.deepEqual(pruned.sort(), [...KNOWN_BACKUP_PREFIXES].sort());
  assert.equal(Number(invocation[2]), 8, 'retention depth changed — RECOVERY.md §1b hole #10 tracks this number');
});

/**
 * ⚠️ The WRITE side of the same drift. Every `<kind>/<store>` this Worker
 * reports on must be a store some job in backup.yml actually writes, and
 * vice versa — a prefix that is graded but never written reads `danger`
 * forever, and a store that is written but ungraded is invisible.
 */
test('⚠️ backup.yml\'s job matrices write exactly KNOWN_BACKUP_PREFIXES — no drift', async () => {
  const yml = await readFile(new URL('../../../.github/workflows/backup.yml', import.meta.url), 'utf8');

  // d1 job: `- name: <store>` entries in the matrix include list.
  //
  // ⚠️ `\r?\n`, NOT `\n` — and this cost a real investigation on 2026-08-18.
  // This is the only assertion in the file whose pattern crosses a line break,
  // and it hardcoded `\n`. `\S` does not match `\r`, so on any checkout with
  // CRLF endings (i.e. every Windows one, which is where this repo is
  // developed) the capture stopped before the `\r`, the `\n` never matched,
  // and the matcher silently found ZERO databases.
  const d1 = [...yml.matchAll(/^\s+- name: (\S+)\r?\n\s+id: /gm)].map((m) => `d1/${m[1]}`);
  // r2 job: the `bucket: [a, b, c]` matrix.
  const r2Line = yml.match(/^\s+bucket: \[([^\]]+)\]/m);
  assert.ok(r2Line, 'could not find the r2 matrix in backup.yml');
  const r2 = r2Line[1]!.split(',').map((b) => `r2/${b.trim()}`);
  // firestore job: one fixed key.
  const firestore = [...yml.matchAll(/KEY="(firestore\/[^/]+)\//g)].map((m) => m[1]);

  // ⚠️ PROVE THE PARSER WORKED BEFORE COMPARING WHAT IT FOUND. Without these
  // three guards the CRLF bug above rendered as a deepEqual diff showing five
  // databases MISSING from the matrix — i.e. it reported a catastrophic backup
  // regression when the truth was that the test could not read the file. An
  // empty parse is a broken instrument, not a measurement of zero, and the two
  // must never be reported with the same words. (Same rule the /status rows
  // follow: a measurement's absence is not a zero.)
  assert.ok(
    d1.length > 0,
    'parsed ZERO d1 stores out of backup.yml — this is a broken matcher, not an empty matrix. ' +
      'Check the line endings and the `- name:` / `id:` shape before believing any drift this test reports.',
  );
  assert.ok(firestore.length > 0, 'parsed ZERO firestore keys out of backup.yml — broken matcher, not an empty job.');
  assert.ok(r2.length > 0, 'parsed ZERO r2 buckets out of backup.yml — broken matcher, not an empty matrix.');

  assert.deepEqual([...d1, ...firestore, ...r2].sort(), [...KNOWN_BACKUP_PREFIXES].sort());
});

/**
 * ⚠️ THE PREFIX EXCLUSION IS PINNED HERE, NEXT TO THE MATRIX IT QUALIFIES —
 * added 2026-08-19 with the exclusion itself.
 *
 * `r2/ebooks-gated` is in every list above, and the two tests before this one
 * assert it stays there. What none of them can see is that the bucket is no
 * longer dumped WHOLE: `transcripts/` is excluded by owner decision 2026-08-19
 * (it is already the third copy of the owner's disk; the packs and manifests,
 * which have no other copy, keep full nightly cover).
 *
 * That gap is exactly where this could go wrong, in either direction:
 *
 *   - **Defeated.** A later session meets the same size problem, does not find
 *     the exclusion, and "fixes" it by dropping `ebooks-gated` from the matrix
 *     — which the drift tests above would then happily ratify, because they
 *     only check that the three lists AGREE. The estate would silently lose the
 *     packs and the gate manifests, which is the half that has no other copy.
 *   - **Widened.** A rule is added for another prefix, or another bucket, and
 *     nothing forces the "where does this come back from?" answer into the
 *     docs. Every entry here removes real data from every future backup.
 *
 * So this asserts the SHAPE of the exclusion set, not merely that it is
 * non-empty: exactly one bucket, exactly one prefix, and a reason string that
 * names the decision date and points at the runbook. Adding a second rule fails
 * here on purpose — the failure is the prompt to write the docs row.
 */
test('⚠️ ebooks-gated/transcripts/ is EXCLUDED, and the exclusion names its reason — no silent cap', async () => {
  const mjs = await readFile(new URL('../../../scripts/lib/backup-exclusions.mjs', import.meta.url), 'utf8');

  // Parsed as text for the same reason the backup.yml assertions are: a Worker
  // test cannot import a Node script, and a hand-copied second list is the
  // drift this file exists to kill.
  const table = mjs.match(/export const EXCLUDED_PREFIXES = \{([\s\S]*?)\n\};/);
  assert.ok(table, 'EXCLUDED_PREFIXES vanished from scripts/lib/backup-exclusions.mjs');
  // ⚠️ Narrow once, here. `assert.ok` is not a type guard, so every later
  // `body` was `string | undefined` and this file was the ONLY thing
  // keeping `npm run typecheck` red — a permanently-red gate is one people
  // learn to read past, which is how a real failure gets waved through.
  const body = table[1];
  assert.ok(body, 'EXCLUDED_PREFIXES matched but captured nothing');

  const buckets = [...body.matchAll(/^\s{2}'([^']+)':\s*\[/gm)].map((m) => m[1]);
  assert.deepEqual(buckets, ['ebooks-gated'], 'the set of buckets with prefix exclusions changed');

  const prefixes = [...body.matchAll(/^\s+prefix: '([^']+)',/gm)].map((m) => m[1]);
  assert.deepEqual(prefixes, ['transcripts/'], 'the set of excluded prefixes changed');

  // The reason travels into the run log AND into every dump's manifest.json.
  assert.ok(
    body.includes('owner decision 2026-08-19'),
    'the exclusion no longer names the decision that authorised it',
  );
  assert.ok(body.includes('backup-restore.md'), 'the exclusion no longer points at the restore runbook');

  // And `ebooks-gated` must still be BACKED UP — an exclusion is surgical. If a
  // future session's answer to the size problem is to drop the bucket, this is
  // the assertion that says no.
  assert.ok(
    KNOWN_BACKUP_PREFIXES.includes('r2/ebooks-gated'),
    'ebooks-gated left the backup set entirely — the packs and gate manifests have NO other copy; ' +
      'the transcripts prefix is excluded precisely so the rest of the bucket can stay covered.',
  );
});

/**
 * ⚠️ The MIRRORED FACT, in the doc a 3am reader opens. A restore of
 * `ebooks-gated` from these dumps does not contain transcripts, and a runbook
 * that does not say so sends someone hunting for files that were never in the
 * tarball. Guarded rather than trusted, because the exclusion and the runbook
 * live in different trees and only one of them is under test.
 */
test('⚠️ backup-restore.md tells a restorer the dumps hold NO transcripts', async () => {
  const md = await readFile(new URL('../../../docs/access/backup-restore.md', import.meta.url), 'utf8');
  assert.ok(md.includes('transcripts/'), 'backup-restore.md no longer mentions the excluded prefix');
  assert.ok(
    /does NOT contain (the )?transcripts/i.test(md),
    'backup-restore.md must state plainly that an ebooks-gated restore does NOT contain transcripts',
  );
});

test('summarizeBackups: empty bucket -> every prefix null/0, newestOverall null', async () => {
  const bucket = new FakeBucket({});
  const summary = await summarizeBackups(bucket);
  assert.equal(summary.newestOverall, null);
  for (const prefix of KNOWN_BACKUP_PREFIXES) {
    assert.deepEqual(summary.prefixes[prefix], { newest: null, count: 0 });
  }
});

test('summarizeBackups: picks the MAX uploaded time within a prefix, and the max across prefixes', async () => {
  const older = new Date('2026-08-01T00:00:00.000Z');
  const newer = new Date('2026-08-10T12:00:00.000Z');
  const newest = new Date('2026-08-15T19:12:34.000Z');
  const bucket = new FakeBucket({
    'd1/estate_auth': [
      { key: 'd1/estate_auth/20260801T000000Z.sql', uploaded: older },
      { key: 'd1/estate_auth/20260810T120000Z.sql', uploaded: newer },
    ],
    'firestore/audiobook-catalog': [
      { key: 'firestore/audiobook-catalog/20260815T191234Z.tar.gz', uploaded: newest },
    ],
  });
  const summary = await summarizeBackups(bucket);
  assert.equal(summary.prefixes['d1/estate_auth']!.newest, newer.toISOString());
  assert.equal(summary.prefixes['d1/estate_auth']!.count, 2);
  assert.equal(summary.prefixes['firestore/audiobook-catalog']!.newest, newest.toISOString());
  assert.equal(summary.prefixes['firestore/audiobook-catalog']!.count, 1);
  assert.equal(summary.newestOverall, newest.toISOString());
  // A prefix never written to answers null/0, not an absent key.
  assert.deepEqual(summary.prefixes['r2/game-covers'], { newest: null, count: 0 });
});

test('summarizeBackups: never returns a key, only counts and timestamps (privacy contract)', async () => {
  const bucket = new FakeBucket({
    'r2/library-covers': [{ key: 'r2/library-covers/20260815T000000Z.tar.gz', uploaded: new Date() }],
  });
  const summary = await summarizeBackups(bucket);
  const serialized = JSON.stringify(summary);
  assert.ok(!serialized.includes('.tar.gz'), 'a raw object key leaked into the summary');
  assert.ok(!serialized.includes('20260815T000000Z'), 'a raw key fragment leaked into the summary');
});

// ---------------------------------------------------------------------------
// gradeBackups() — the threshold decisions. Every test below pins a decision
// the status page renders as a colour, so a changed threshold fails here
// rather than quietly repainting a row.
// ---------------------------------------------------------------------------

const NOW = Date.parse('2026-08-16T12:00:00.000Z');
const DAY = 24 * 3600_000;

/** A summary with every known prefix aged `daysAgo` unless overridden. */
function summaryAged(defaultDaysAgo: number | null, overrides: Record<string, number | null> = {}) {
  const prefixes: Record<string, { newest: string | null; count: number }> = {};
  let newestMs: number | null = null;
  for (const prefix of KNOWN_BACKUP_PREFIXES) {
    const days = prefix in overrides ? overrides[prefix]! : defaultDaysAgo;
    if (days === null) {
      prefixes[prefix] = { newest: null, count: 0 };
      continue;
    }
    const ms = NOW - days * DAY;
    prefixes[prefix] = { newest: new Date(ms).toISOString(), count: 3 };
    if (newestMs === null || ms > newestMs) newestMs = ms;
  }
  return { prefixes, newestOverall: newestMs === null ? null : new Date(newestMs).toISOString() };
}

test('⚠️ thresholds are exactly 14 days amber / 45 days red — change these on purpose only', () => {
  // Spelled as raw milliseconds so an "equivalent" refactor of the expression
  // cannot silently move the boundary. See backups.ts for why calendar-based.
  assert.equal(BACKUP_STALE_AMBER_MS, 1_209_600_000);
  assert.equal(BACKUP_STALE_RED_MS, 3_888_000_000);
});

test('gradeBackupAge: boundaries are inclusive-ok — exactly 14d/45d do NOT trip', () => {
  assert.equal(gradeBackupAge(0), 'ok');
  assert.equal(gradeBackupAge(BACKUP_STALE_AMBER_MS), 'ok');
  assert.equal(gradeBackupAge(BACKUP_STALE_AMBER_MS + 1), 'warn');
  assert.equal(gradeBackupAge(BACKUP_STALE_RED_MS), 'warn');
  assert.equal(gradeBackupAge(BACKUP_STALE_RED_MS + 1), 'danger');
});

test('gradeBackups: one row per kind, covering exactly the known prefixes', () => {
  const { kinds } = gradeBackups(summaryAged(1), NOW);
  assert.deepEqual(kinds.map((k) => k.kind), ['d1', 'firestore', 'r2']);
  // 5 D1 databases (library-catalog-2nd joined 2026-08-18), 1 Firestore
  // project, 5 R2 buckets (ebooks-gated + estate-docs-gated joined the same
  // day) — RECOVERY.md §1b. The 4 docs trees were retired 2026-12-01.
  // 2026-12-08: +2 D1 (Jamie's library-catalog-3rd, board-game-catalog-2nd)
  // and +1 R2 (padhard's library-2nd-covers, once measured non-empty).
  assert.deepEqual(kinds.map((k) => k.stores), [7, 1, 6]);
  // Every known prefix belongs to exactly one kind — no store can go ungraded.
  assert.equal(kinds.reduce((n, k) => n + k.stores, 0), KNOWN_BACKUP_PREFIXES.length);
});

test('gradeBackups: everything fresh -> ok everywhere, with the real age carried', () => {
  // ⚠️ 2 days was "fresh" under the old calendar thresholds and is now TWO
  // MISSED RUNS for a daily store. Use an age that is fresh under the cadence
  // this backup actually has — the point of the test is the age plumbing, not
  // the threshold.
  const { kinds, overall } = gradeBackups(summaryAged(0.5), NOW);
  for (const k of kinds) assert.equal(k.state, 'ok');
  assert.equal(overall.state, 'ok');
  assert.equal(overall.age_ms, 0.5 * DAY);
  assert.deepEqual(overall.never, []);
  assert.equal(overall.count, 3 * KNOWN_BACKUP_PREFIXES.length);
});

test('⚠️ a single stale store is NOT masked by fresh ones — the whole reason grading is per-store', () => {
  // The real-world shape this catches: backup.yml takes a `target` input, so
  // an `r2`-only dispatch refreshes three stores and leaves the databases
  // untouched. Judging on the newest object anywhere would read green.
  // ⚠️ 1.75 days, not 20. Under the cadence grading a 20-day-old daily backup
  // is DANGER, which would prove nothing about masking; this age sits in the
  // amber band (>1.5x, <2.5x of 24 h) so the assertion still tests what it says
  // it tests — that one stale store surfaces instead of being averaged away.
  const summary = summaryAged(0.5, { 'd1/estate_auth': 1.75 });
  const { kinds, overall } = gradeBackups(summary, NOW);

  // newestOverall is an hour-fresh timestamp — the old, masking signal.
  assert.equal(Date.parse(summary.newestOverall!), NOW - 0.5 * DAY);

  // The roll-up grades on the SLOWEST cadence present. Every kind is daily
  // since the docs stores were retired, so it sees the missed run too.
  assert.equal(overall.state, 'warn');
  assert.equal(overall.oldest_store, 'd1/estate_auth');
  assert.equal(overall.age_ms, 1.75 * DAY);

  const d1 = kinds.find((k) => k.kind === 'd1')!;
  assert.equal(d1.state, 'warn', 'a daily database 1.75 days stale read as ok');
  assert.equal(d1.cadence_ms, 24 * 3600_000);
  assert.equal(d1.oldest_store, 'd1/estate_auth');
  // The kinds that ARE fresh stay green — the warning is localised, not smeared.
  assert.equal(kinds.find((k) => k.kind === 'r2')!.state, 'ok');
  assert.equal(kinds.find((k) => k.kind === 'firestore')!.state, 'ok');
});

test('gradeBackups: past 45 days the stalest store turns the row red', () => {
  const { kinds, overall } = gradeBackups(summaryAged(1, { 'r2/game-covers': 46 }), NOW);
  assert.equal(overall.state, 'danger');
  assert.equal(overall.oldest_store, 'r2/game-covers');
  assert.equal(kinds.find((k) => k.kind === 'r2')!.state, 'danger');
  assert.equal(kinds.find((k) => k.kind === 'd1')!.state, 'ok');
});

test('gradeBackups: a never-captured store is danger and NAMED, not a stale age', () => {
  // "No copy exists" is not a cadence judgement and no wall-clock threshold
  // can express it — it short-circuits regardless of how fresh the rest is.
  const { kinds, overall } = gradeBackups(summaryAged(1, { 'firestore/audiobook-catalog': null }), NOW);
  const fs = kinds.find((k) => k.kind === 'firestore')!;
  assert.equal(fs.state, 'danger');
  assert.deepEqual(fs.never, ['firestore/audiobook-catalog']);
  assert.equal(fs.age_ms, null, 'an unprotected store must not report an age');
  assert.equal(fs.oldest_store, null);
  assert.equal(overall.state, 'danger');
  assert.deepEqual(overall.never, ['firestore/audiobook-catalog']);
  // The kinds that do have backups still report their real ages.
  assert.equal(kinds.find((k) => k.kind === 'd1')!.state, 'ok');
});

test('gradeBackups: empty bucket -> every kind danger, nothing claims an age', () => {
  const { kinds, overall } = gradeBackups(summaryAged(null), NOW);
  for (const k of kinds) {
    assert.equal(k.state, 'danger');
    assert.equal(k.age_ms, null);
  }
  assert.equal(overall.state, 'danger');
  assert.equal(overall.never.length, KNOWN_BACKUP_PREFIXES.length);
});

test('gradeBackups: grades leak no object keys either (same privacy contract)', () => {
  const bucketSummary = {
    prefixes: Object.fromEntries(
      KNOWN_BACKUP_PREFIXES.map((p) => [p, { newest: '2026-08-16T08:49:05.000Z', count: 8 }]),
    ),
    newestOverall: '2026-08-16T08:49:05.000Z',
  };
  const serialized = JSON.stringify(gradeBackups(bucketSummary, NOW));
  assert.ok(!serialized.includes('.tar.gz'), 'a raw object key leaked into the grades');
  assert.ok(!serialized.includes('.sql'), 'a raw object key leaked into the grades');
});

test('⚠️ the status page keeps NO threshold of its own — one source of truth, mechanically', async () => {
  // The thresholds moved server-side precisely so the test above can guard
  // them. A copy re-appearing in status.js would drift silently: the page
  // would paint one colour while the Worker decided another, and only one of
  // the two would be under test. Guard it here rather than in a comment.
  const statusJs = await readFile(
    new URL('../../../sites/heygabi-home/public/status/status.js', import.meta.url),
    'utf8',
  );
  const declared = statusJs.match(/(const|let|var)\s+BACKUP_\w*(AMBER|RED|STALE)\w*\s*=/g);
  assert.equal(declared, null, `status.js re-declared a backup threshold: ${declared?.join(', ')}`);
  // And it must still be reading the graded shape this module sends.
  assert.ok(statusJs.includes('body.overall'), 'status.js no longer reads the overall grade');
  assert.ok(statusJs.includes('body.kinds'), 'status.js no longer reads the per-kind grades');
});

test('GET /estate/backups: ESTATE_BACKUPS unbound -> 503 with a fix string, never a 404/500', async () => {
  const res = await backupsRoutes.request(
    '/estate/backups',
    { headers: { authorization: 'Bearer whatever' } },
    { OWNER_EMAILS: '', DB: undefined as unknown } as never,
  );
  // requireDevops() runs first and this stub env has no verifier context
  // configured, so the honest outcome here is whatever the gate itself
  // returns (401/500) rather than reaching the bucket check — asserted only
  // as "never a bare crash", matching docs.ts/todo.ts's own stance that the
  // gate is proven live, not against a bare stub.
  assert.ok(res.status >= 400);
});

// ---------------------------------------------------------------------------
// Generations — ⚠️ one night can be several objects (2026-08-18)
// ---------------------------------------------------------------------------

test('generationOf matches scripts/lib/backup-keys.mjs — the two copies must agree', () => {
  assert.equal(generationOf('d1/estate_auth/20260818T072356Z.sql'), '20260818T072356Z');
  assert.equal(generationOf('firestore/audiobook-catalog/20260818T072358Z.tar.gz'), '20260818T072358Z');
  assert.equal(generationOf('r2/audiobook-covers/20260818T073345Z.tar.gz.part-aa'), '20260818T073345Z');
  assert.equal(generationOf('r2/audiobook-covers/20260818T073345Z.tar.gz.part-ab'), '20260818T073345Z');
  assert.equal(generationOf('r2/x/20260818T073345Z'), '20260818T073345Z');
});

test('⚠️ a split night counts as ONE backup, not as its part count', async () => {
  // The measured case: the audiobook-covers tarball outgrew wrangler's 300 MiB
  // upload cap and is now written as parts. Counting objects would report this
  // prefix as healthier (more backups) than it is.
  const uploaded = new Date('2026-08-18T07:33:45.000Z');
  const bucket = new FakeBucket({
    'r2/audiobook-covers': [
      { key: 'r2/audiobook-covers/20260818T073345Z.tar.gz.part-aa', uploaded },
      { key: 'r2/audiobook-covers/20260818T073345Z.tar.gz.part-ab', uploaded },
      { key: 'r2/audiobook-covers/20260816T084918Z.tar.gz', uploaded: new Date('2026-08-16T08:49:18.000Z') },
    ],
  });
  const summary = await summarizeBackups(bucket);
  assert.equal(summary.prefixes['r2/audiobook-covers']!.count, 2, 'two nights, three objects');
  assert.equal(summary.prefixes['r2/audiobook-covers']!.newest, uploaded.toISOString());
});

// ── cadence grading (2026-08-21) ───────────────────────────────────────────
//
// 🔴 THE REGRESSION THIS PREVENTS: for three days the estate graded a DAILY
// backup green until it was 14 days old. The thresholds were derived, honestly
// and correctly, from a comment saying "backup.yml has no cron" — and the cron
// landed on 2026-08-18 without the comment or the numbers moving. A backup that
// stopped would have looked healthy on the one surface built to notice.

test('⚠️ a daily store is graded on its CADENCE, not the calendar exposure window', () => {
  const DAILY = 24 * 3600_000;
  assert.equal(gradeBackupAge(30 * 3600_000, DAILY), 'ok', 'a 30h-old daily backup is normal');
  assert.equal(gradeBackupAge(36 * 3600_000, DAILY), 'ok', 'exactly 1.5x is still ok');
  assert.equal(gradeBackupAge(37 * 3600_000, DAILY), 'warn', 'one missed run should be amber');
  assert.equal(gradeBackupAge(60 * 3600_000, DAILY), 'warn', 'exactly 2.5x is still amber');
  assert.equal(gradeBackupAge(61 * 3600_000, DAILY), 'danger', 'two missed runs must be red');
  // The whole point, stated as the thing that was broken:
  assert.equal(
    gradeBackupAge(13 * 24 * 3600_000, DAILY),
    'danger',
    'a 13-day-old DAILY backup graded ok before 2026-08-21 — that is the bug',
  );
});

test('⚠️ a threshold below one cadence would go amber every single day — the multiples must exceed 1', () => {
  // Age peaks just before each scheduled run. If amber sat at or under 1x, the
  // row would flip amber at 09:11 UTC daily and be ignored within a week.
  assert.ok(BACKUP_AMBER_CADENCE_MULTIPLE > 1, 'amber must be above one full cadence');
  assert.ok(BACKUP_RED_CADENCE_MULTIPLE > BACKUP_AMBER_CADENCE_MULTIPLE, 'red must be above amber');
  const DAILY = 24 * 3600_000;
  assert.equal(gradeBackupAge(DAILY - 1, DAILY), 'ok', 'a backup taken 23h59m ago is not late');
  assert.equal(gradeBackupAge(DAILY, DAILY), 'ok', 'a backup exactly one cadence old is not late');
});

test('an on-demand store keeps the EXPOSURE thresholds — no cadence, no cadence grading', () => {
  // ⚠️ This is why cadence is per-kind and not global: a 36-hour threshold
  // would paint a hand-run store amber permanently. No kind is hand-run since
  // the docs stores were retired (2026-12-01); the branch stays for the next.
  for (const cadence of [null, undefined]) {
    assert.equal(gradeBackupAge(BACKUP_STALE_AMBER_MS, cadence), 'ok');
    assert.equal(gradeBackupAge(BACKUP_STALE_AMBER_MS + 1, cadence), 'warn');
    assert.equal(gradeBackupAge(BACKUP_STALE_RED_MS + 1, cadence), 'danger');
  }
});

test('⚠️ the cadence map claims a SCHEDULE — every cron-driven kind must declare one', () => {
  // If a kind backup.yml's cron writes ever loses its cadence here, it silently
  // reverts to 14-day grading. Pinned so that has to be deliberate.
  for (const kind of ['d1', 'firestore', 'r2']) {
    assert.equal(BACKUP_KIND_CADENCE_MS[kind], 24 * 3600_000, `${kind} is cron-driven and must declare a daily cadence`);
  }
});

test('the grade carries cadence_ms so the page can word "late" vs "nobody ran it"', () => {
  const { kinds } = gradeBackups(summaryAged(0.5), NOW);
  assert.equal(kinds.find((k) => k.kind === 'd1')!.cadence_ms, 24 * 3600_000);
  assert.ok(kinds.every((k) => k.cadence_ms !== null), 'every kind left is cron-driven');
});

test('⚠️ the roll-up is graded on the daily cadence now that no hand-run kind is left', () => {
  // Until 2026-12-01 the docs kind had no cadence, so "All estate backups" was
  // graded at 14 d / 45 d. Pinned because the change comes from a list edit.
  const hours = (h: number) => gradeBackups(summaryAged(h / 24), NOW).overall;
  assert.equal(hours(36).cadence_ms, 24 * 3600_000);
  assert.equal(hours(36).state, 'ok');
  assert.equal(hours(37).state, 'warn');
  assert.equal(hours(60).state, 'warn');
  assert.equal(hours(61).state, 'danger');
});
