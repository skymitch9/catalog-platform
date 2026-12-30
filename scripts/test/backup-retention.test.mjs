/**
 * The "keep two" planner (`lib/backup-retention.mjs`) and its dry run.
 *
 * The simulations run the rule night by night on what the night before left
 * over, because that is where a retention rule goes wrong: "2 newest + 1 aged"
 * looks right on one listing and never holds an aged copy in real life.
 *
 * All names and sizes here are made up. The real listings are private.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readWorkflowPrefixes } from '../lib/backup-keys.mjs';
import {
  MIRROR_ROOT,
  OUT_OF_SCOPE,
  PART_BYTES,
  Refusal,
  SERIES,
  checkPlaces,
  classify,
  flawOf,
  parseListing,
  parseStamp,
  planPlaces,
  planSeries,
  ruleFor,
  sortFiles,
} from '../lib/backup-retention.mjs';
import { buildReport } from '../plan-backup-retention.mjs';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const START = Date.parse('2027-01-01T09:12:00Z');
const daily = ruleFor('daily');
const rare = ruleFor('rare');

const compact = (ms) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
const phoenix = (ms) => new Date(ms - 7 * HOUR).toISOString().slice(0, 19).replace(/:/g, '');
const d1Key = (ms) => `d1/library-catalog/${compact(ms)}.sql`;
/** One whole-file version. */
const ver = (time, size = 1000, id = d1Key(time)) => ({ id, time, size, files: [{ path: id, size, part: null }] });
/** One split version from its part sizes. */
const split = (time, sizes, names) => {
  const id = `r2/audiobook-covers/${compact(time)}.tar.gz`;
  const files = sizes.map((size, i) => {
    const part = names?.[i] ?? `a${String.fromCharCode(97 + i)}`;
    return { path: `${id}.part-${part}`, size, part };
  });
  return { id, time, size: files.reduce((n, f) => n + f.size, 0), files };
};
const ids = (list) => list.map((v) => v.id);
const strip = ({ reason, ...v }) => v;
const reasonOf = (plan, v) => plan.keep.find((k) => k.id === v.id)?.reason;

/** Run the rule after every night in `nights` (day numbers with a backup). */
function simulate(days, { rule = daily, made = (d) => [START + d * DAY], each }) {
  let left = [];
  for (let d = 0; d < days; d += 1) {
    left = [...left, ...made(d).map((t) => ver(t))];
    const now = START + d * DAY + 2 * HOUR;
    const plan = planSeries(left, rule, now);
    assert.equal(plan.blocked, null);
    assert.equal(plan.keep.length + plan.drop.length, left.length, 'every version is accounted for');
    left = plan.keep.map(strip);
    each({ d, now, left, plan, oldestAge: Math.max(0, ...left.map((v) => (now - v.time) / DAY)) });
  }
  return left;
}

// ── Stamps and the allowlist ────────────────────────────────────────────────

test('all five stamp shapes parse, and a name without Z is Phoenix time', () => {
  assert.equal(parseStamp('20260815T191234Z', 'utc-compact'), Date.parse('2026-08-15T19:12:34Z'));
  assert.equal(parseStamp('2026-12-01T10-00-00Z', 'utc-dashed'), Date.parse('2026-12-01T10:00:00Z'));
  assert.equal(parseStamp('2026-12-29T021500', 'local-seconds'), Date.parse('2026-12-29T09:15:00Z'));
  assert.equal(parseStamp('2026-12-16T040013', 'local-seconds'), Date.parse('2026-12-16T11:00:13Z'));
  assert.equal(parseStamp('2026-12-08T1924', 'local-minutes'), Date.parse('2026-12-09T02:24:00Z'));
  // No daylight saving: the same offset in July.
  assert.equal(parseStamp('2026-07-08T1924', 'local-minutes'), Date.parse('2026-07-09T02:24:00Z'));
});

test('an impossible date or another shape is no stamp', () => {
  for (const bad of ['20261301T000000Z', '20260230T000000Z', '20260815T240000Z', '20260815T191234', 'latest', '']) {
    assert.equal(parseStamp(bad, 'utc-compact'), null, bad);
  }
  assert.equal(parseStamp('2026-12-29T0215', 'local-seconds'), null);
});

test('the mirrored series are exactly the stores backup.yml prunes', () => {
  const yml = readFileSync(new URL('../../.github/workflows/backup.yml', import.meta.url), 'utf8');
  const mirrored = SERIES.filter((s) => s.places.cloudflare).map((s) => s.id);
  assert.deepEqual([...mirrored].sort(), [...readWorkflowPrefixes(yml).prefixes].sort());
});

test('series are matched by path, never by folder', () => {
  const kind = (path) => {
    const c = classify('drive', path);
    return c.series?.id ?? c.group?.id ?? c.type;
  };
  assert.equal(kind('vgc/vgc-meta-2027-01-01T021500.tar.gz'), 'vgc-meta');
  assert.equal(kind('vgc/vgc-eliza-2027-01-01T0905.tar.gz'), 'vgc-eliza');
  assert.equal(kind('vgc/vgc-oracle-2027-01-01T0905.tar.gz'), 'vgc-oracle');
  assert.equal(kind('vgc/something-2027-01-01T021500.tar.gz'), 'not-in-list');
  assert.equal(kind(`${MIRROR_ROOT}docs/library_catalog/2026-12-01T10-00-00Z.json.gz`), 'docs/*');
  assert.equal(kind(`old/${MIRROR_ROOT}${d1Key(START)}`), 'not-in-list');
  assert.equal(kind(`${MIRROR_ROOT}${d1Key(START)}.bad`), 'not-in-list');
  // Two series of the same store name must not swallow each other.
  assert.equal(kind(`${MIRROR_ROOT}d1/library-catalog-2nd/${compact(START)}.sql`), 'd1/library-catalog-2nd');
});

test('every out-of-scope group is kept, labelled, and never also a series', () => {
  const samples = {
    'docs/*': 'docs/x/2026-12-01T10-00-00Z.json.gz',
    'estate-audio': 'estate-audio/a.m4b',
    'training-data': 'training-data/a.txt',
    'Skyfi-Archives': 'Skyfi-Archives/a.tar',
    'vgc-eliza': 'vgc/vgc-eliza-1.tar.gz',
    'vgc-oracle': 'vgc/vgc-oracle-1.tar.gz',
    wowui: 'wowui/a.zip',
    'homeassistant-latest': 'homeassistant-latest/a.tar',
    homeassistant: 'homeassistant/a.tar',
    unifi: 'unifi/a.unifi',
    proxmox: 'proxmox/a.tar.gz',
    audiobooks: 'audiobooks/a.tar.gz',
    'homelab-docs': 'homelab-docs/a.tar.gz',
  };
  assert.deepEqual(Object.keys(samples).sort(), OUT_OF_SCOPE.map((g) => g.id).sort());
  for (const [id, path] of Object.entries(samples)) {
    for (const place of ['cloudflare', 'drive']) {
      assert.equal(classify(place, path).group?.id, id);
      for (const s of SERIES) assert.ok(!s.places[place]?.test(path), `${path} is also in ${s.id}`);
    }
    assert.ok(OUT_OF_SCOPE.find((g) => g.id === id).why);
  }
});

test('a name in no series and a name without a real stamp are kept and reported', () => {
  const files = [
    { path: `${MIRROR_ROOT}d1/new-store/${compact(START)}.sql`, size: 1 },
    { path: 'shelf/latest.audiobookshelf', size: 1 },
    { path: `${MIRROR_ROOT}d1/library-catalog/20271399T000000Z.sql`, size: 1 },
  ];
  const sorted = sortFiles('drive', files);
  assert.deepEqual(sorted.notInList.map((f) => f.path), [files[0].path]);
  assert.deepEqual(sorted.badStamp.map((f) => [f.series, f.path]), [['shelf', files[1].path], ['d1/library-catalog', files[2].path]]);
  assert.equal(sorted.series.get('d1/library-catalog').length, 0);
});

// ── The rule, night by night ────────────────────────────────────────────────

for (const days of [31, 120]) {
  test(`${days} nights: from day 7 on there is always a version aged 7 days, never more than 4 kept`, () => {
    let seen = 0;
    simulate(days, {
      each: ({ d, left, oldestAge }) => {
        assert.ok(left.length <= 4, `day ${d}: ${left.length} versions`);
        assert.ok(left.length >= Math.min(d + 1, 2));
        assert.ok(ids(left).includes(d1Key(START + d * DAY)), 'last night is always kept');
        if (d >= 7) {
          assert.ok(oldestAge >= 7, `day ${d}: oldest is ${oldestAge.toFixed(1)} days`);
          assert.ok(oldestAge < 14, `day ${d}: oldest is ${oldestAge.toFixed(1)} days`);
          seen += 1;
        }
      },
    });
    assert.equal(seen, days - 7);
  });
}

test('without the ageing part it is just the 2 newest, and nothing ever gets old', () => {
  simulate(60, {
    rule: ruleFor('daily', { ageing: false }),
    each: ({ d, left, oldestAge }) => {
      assert.equal(left.length, Math.min(d + 1, 2));
      assert.ok(oldestAge < 2);
    },
  });
});

test('the first week from an empty start: the first version is the one that ages', () => {
  assert.deepEqual(planSeries([], daily, START), { keep: [], drop: [], blocked: null });
  simulate(8, {
    each: ({ d, left, plan }) => {
      assert.ok(ids(left).includes(d1Key(START)));
      if (d >= 2) assert.equal(reasonOf(plan, ver(START)), d === 7 ? 'aged (7 days or more)' : 'ageing candidate');
    },
  });
});

test('missed nights, a 10-day gap, and a start time that wanders', () => {
  const missed = new Set([3, 9, 10, 17, 40, 41, 42, ...Array.from({ length: 10 }, (_, i) => 60 + i)]);
  simulate(120, {
    made: (d) => (missed.has(d) ? [] : [START + d * DAY - ((d * 37) % 90) * 60_000]),
    each: ({ d, left, oldestAge }) => {
      assert.ok(left.length <= 4, `day ${d}: ${left.length} versions`);
      if (d >= 8) assert.ok(oldestAge >= 7, `day ${d}: oldest is ${oldestAge.toFixed(1)} days`);
    },
  });
});

test('when nothing new arrives for weeks, nothing more goes after the first plan', () => {
  const left = simulate(20, { each: () => {} });
  let after = left;
  for (let d = 20; d < 60; d += 1) after = planSeries(after, daily, START + d * DAY).keep.map(strip);
  assert.ok(ids(left).slice(0, 2).every((id) => ids(after).includes(id)), 'the two newest stay');
  assert.ok(after.length >= 3);
});

test('several versions in one day do not push the aged one out', () => {
  simulate(60, {
    made: (d) => [0, 1, 1.5].slice(0, 1 + (d % 3)).map((h) => START + d * DAY + h * HOUR),
    each: ({ d, left, oldestAge }) => {
      assert.ok(left.length <= 4);
      if (d >= 7) assert.ok(oldestAge >= 7);
    },
  });
});

test('planning again on what is left changes nothing', () => {
  const all = Array.from({ length: 40 }, (_, i) => ver(START + i * DAY));
  const now = START + 39 * DAY + 2 * HOUR;
  for (const rule of [daily, rare]) {
    const first = planSeries(all, rule, now);
    const again = planSeries(first.keep.map(strip), rule, now);
    assert.deepEqual(ids(again.keep), ids(first.keep));
    assert.deepEqual(again.drop, []);
  }
});

test('rare: the 2 newest, whatever their age, in any input order', () => {
  const [a, b, c] = [0, 100, 200].map((d) => ver(START + d * DAY));
  const plan = planSeries([b, c, a], rare, START + 900 * DAY);
  assert.deepEqual(ids(plan.keep), ids([c, b]));
  assert.deepEqual(ids(plan.drop), ids([a]));
  assert.deepEqual(planSeries([a], rare, START).drop, []);
});

test('exactly 7 days counts as aged, a minute less does not', () => {
  const list = [ver(START), ver(START + 5 * DAY), ver(START + 6 * DAY)];
  assert.equal(reasonOf(planSeries(list, daily, START + 7 * DAY), list[0]), 'aged (7 days or more)');
  assert.equal(reasonOf(planSeries(list, daily, START + 7 * DAY - 60_000), list[0]), 'ageing candidate');
});

test('the rule refuses another number, an unknown kind and a missing time', () => {
  assert.throws(() => planSeries([], { newest: 0 }, START));
  assert.throws(() => planSeries([], daily, NaN));
  assert.throws(() => ruleFor('weekly'));
});

// ── Damage ──────────────────────────────────────────────────────────────────

const good = [0, 1, 2, 3, 4].map((d) => split(START + d * DAY, [PART_BYTES, 5000]));

test('a split archive is one version, kept or listed whole', () => {
  const plan = planSeries(good, rare, START + 5 * DAY);
  assert.equal(plan.keep.length, 2);
  assert.ok([...plan.keep, ...plan.drop].every((v) => v.files.length === 2));
  const files = good.flatMap((v) => v.files.map(({ path, size }) => ({ path, size })));
  assert.equal(sortFiles('cloudflare', files).series.get('r2/audiobook-covers').length, 5);
});

test('a damaged newest version means nothing goes, and the plan says why', () => {
  const t = START + 5 * DAY;
  const cases = [
    [ver(t, 0), /empty/],
    [split(t, [PART_BYTES, 0]), /empty/],
    [split(t, [PART_BYTES, PART_BYTES, 5000], ['aa', 'ab', 'ad']), /part-ac is missing/],
    [split(t, [PART_BYTES, 5000], ['ab', 'ac']), /part-aa is missing/],
    [split(t, [PART_BYTES - 1, 5000]), /part-aa is not 209715200/],
    [split(t, [PART_BYTES, PART_BYTES]), /no part after/],
    [split(t, [PART_BYTES * 0.9]), /1 part/],
    [split(t, [PART_BYTES * 0.4, 5000].slice(0, 1).concat(5000), ['aa', 'ab']), /not 209715200/],
    [ver(t, good[0].size * 0.49), /under half the size of the one before/],
  ];
  for (const [bad, why] of cases) {
    for (const rule of [daily, rare]) {
      const plan = planSeries([...good, bad], rule, t + HOUR);
      assert.match(plan.blocked ?? '', why);
      assert.deepEqual(plan.drop, []);
      assert.equal(plan.keep.length, 6);
      assert.ok(plan.keep.every((v) => v.reason));
    }
  }
  assert.equal(planSeries([...good, ver(t, good[0].size * 0.51)], rare, t + HOUR).blocked, null);
});

test('whole and split under one name, and a name stored twice, are damage', () => {
  const v = split(START, [PART_BYTES, 5000]);
  assert.match(flawOf({ ...v, files: [...v.files, { path: v.id, size: 5, part: null }] }), /mixes/);
  const older = ver(START - DAY);
  older.files.push({ ...older.files[0] });
  const plan = planSeries([older, ver(START), ver(START + DAY), ver(START + 2 * DAY)], rare, START + 3 * DAY);
  assert.match(plan.blocked, /stored twice/);
  assert.deepEqual(plan.drop, []);
});

test('a second, third and tenth small night in a row still cannot push the good ones out', () => {
  for (const rule of [daily, rare]) {
    let left = [0, 1, 2, 3].map((d) => ver(START + d * DAY, 1000));
    for (let d = 4; d < 30; d += 1) {
      left = planSeries([...left, ver(START + d * DAY, 400)], rule, START + d * DAY + HOUR).keep.map(strip);
      assert.ok(left.some((v) => v.size === 1000), `day ${d}: every good version is gone`);
    }
  }
});

test('a damaged version that is not the newest fills no slot', () => {
  const list = [ver(START), ver(START + DAY), ver(START + 2 * DAY, 0), ver(START + 3 * DAY)];
  const plan = planSeries(list, rare, START + 4 * DAY);
  assert.deepEqual(ids(plan.keep), ids([list[3], list[2], list[1]]));
  assert.match(reasonOf(plan, list[2]), /damaged/);
  assert.deepEqual(ids(plan.drop), ids([list[0]]));
});

test('a stamp far in the future is kept but fills no slot', () => {
  const list = [ver(START), ver(START + DAY), ver(START + 2 * DAY), ver(START + 900 * DAY)];
  const plan = planSeries(list, rare, START + 3 * DAY);
  assert.deepEqual(ids(plan.keep), ids([list[3], list[2], list[1]]));
  assert.match(reasonOf(plan, list[3]), /future/);
});

test('steady growth never trips the guard', () => {
  const list = Array.from({ length: 20 }, (_, i) => ver(START + i * DAY, 100 * 1.5 ** i));
  assert.equal(planSeries(list, daily, START + 20 * DAY).blocked, null);
});

// ── Two places ──────────────────────────────────────────────────────────────

const asFiles = (versions, root = '') => versions.flatMap((v) => v.files.map((f) => ({ path: root + f.path, size: f.size })));
const dbNights = (from, to) => Array.from({ length: to - from }, (_, i) => ver(START + (from + i) * DAY));
const seriesPlan = (listings, now, id = 'd1/library-catalog') =>
  planPlaces({ outbox: [], ...listings }, now).series.find((s) => s.id === id);

test('the first run on the real shape: 8 on Cloudflare, 40 on Drive, last night not on Drive yet', () => {
  const now = START + 40 * DAY + 9 * HOUR;
  const s = seriesPlan({ cloudflare: asFiles(dbNights(33, 41)), drive: asFiles(dbNights(0, 40), MIRROR_ROOT) }, now);
  assert.equal(s.cloudflare.keep.length, 4);
  assert.equal(s.cloudflare.drop.length, 4);
  assert.deepEqual(s.notOnDriveYet, [MIRROR_ROOT + d1Key(START + 40 * DAY)]);
  // Drive's own two newest stay until the copy has arrived.
  assert.ok(ids(s.drive.keep).includes(MIRROR_ROOT + d1Key(START + 39 * DAY)));
  assert.ok(ids(s.drive.keep).includes(MIRROR_ROOT + d1Key(START + 38 * DAY)));
  assert.ok(s.drive.keep.some((v) => now - v.time >= 7 * DAY));
  assert.equal(s.drive.keep.length, 4);
  assert.equal(s.drive.drop.length, 36);
  // Three of those are still on Cloudflare today, so Cloudflare has to go first.
  const held = s.drive.drop.filter((v) => v.cloudflareFirst).map((v) => v.id.slice(MIRROR_ROOT.length));
  assert.deepEqual(held, ids(s.cloudflare.drop).filter((id) => !ids(s.drive.keep).includes(MIRROR_ROOT + id)));
  assert.ok(held.length > 0);
});

test('120 nights in both places with a late uploader: Drive never drops what Cloudflare keeps', () => {
  let cf = [];
  let dr = [];
  for (let d = 0; d < 120; d += 1) {
    const now = START + d * DAY + 2 * HOUR;
    if (d % 11 !== 5) cf.push(ver(START + d * DAY));
    // The uploader copies everything Cloudflare holds, but not every night, and
    // sometimes only after the plan was made.
    const upload = () => { for (const v of cf) if (!dr.some((x) => x.id === v.id)) dr.push(v); };
    if (d % 7 < 4) upload();
    const s = seriesPlan({ cloudflare: asFiles(cf), drive: asFiles(dr, MIRROR_ROOT) }, now);
    const cfKeep = new Set(ids(s.cloudflare.keep));
    const drDrop = ids(s.drive.drop).map((id) => id.slice(MIRROR_ROOT.length));
    assert.ok(drDrop.every((id) => !cfKeep.has(id)), `day ${d}: Drive would drop a name Cloudflare keeps`);
    cf = cf.filter((v) => cfKeep.has(v.id));
    dr = dr.filter((v) => !drDrop.includes(v.id));
    assert.ok(cf.length <= 4);
    if (d > 10) {
      assert.ok(dr.length <= 4, `day ${d}: ${dr.length} on Drive`);
      assert.ok(dr.some((v) => now - v.time >= 7 * DAY), `day ${d}: no aged version on Drive`);
    }
  }
});

test('Drive keeps its own aged version when Cloudflare has none', () => {
  const now = START + 40 * DAY;
  const s = seriesPlan({ cloudflare: asFiles(dbNights(37, 40)), drive: asFiles(dbNights(0, 40), MIRROR_ROOT) }, now);
  assert.ok(!s.cloudflare.keep.some((v) => now - v.time >= 7 * DAY));
  assert.ok(s.drive.keep.some((v) => now - v.time >= 7 * DAY));
});

test('no sound plan on Cloudflare means no drops on Drive in that series', () => {
  const drive = asFiles(dbNights(0, 40), MIRROR_ROOT);
  const gone = seriesPlan({ cloudflare: [], drive }, START + 40 * DAY);
  assert.match(gone.drive.blocked, /lists no version/);
  const damaged = seriesPlan({ cloudflare: asFiles([...dbNights(33, 40), ver(START + 40 * DAY, 0)]), drive }, START + 40 * DAY);
  assert.match(damaged.drive.blocked, /Cloudflare's plan is blocked.*empty/);
  for (const s of [gone, damaged]) {
    assert.deepEqual(s.drive.drop, []);
    assert.equal(s.drive.keep.length, 40);
  }
});

const shelfFiles = (n) =>
  Array.from({ length: n }, (_, i) => ({ path: `shelf/${phoenix(START + i * DAY).slice(0, 15)}.audiobookshelf`, size: 1000 }));

test('a Drive name still in the outbox is marked: it would come back', () => {
  const drive = shelfFiles(10);
  const s = seriesPlan({ cloudflare: [], drive, outbox: drive.slice(0, 2) }, START + 10 * DAY, 'shelf');
  const marked = s.drive.drop.filter((v) => v.wouldComeBack.length);
  assert.deepEqual(ids(marked).sort(), drive.slice(0, 2).map((f) => f.path));
  assert.ok(s.drive.drop.length > 2);
});

// ── Listings and the report ─────────────────────────────────────────────────

const cloudflare = [...asFiles(dbNights(33, 41)), ...asFiles(good), { path: 'docs/x/2026-12-01T10-00-00Z.json.gz', size: 7 }];
const drive = [
  ...asFiles(dbNights(0, 40), MIRROR_ROOT),
  ...asFiles(good, MIRROR_ROOT),
  ...shelfFiles(20),
  { path: 'mystery/file.bin', size: 5 },
  { path: 'shelf/latest.audiobookshelf', size: 6 },
];
const outbox = shelfFiles(3);
const toText = (files) => files.map((f) => `${f.size}|${f.path}\n`).join('');
const taken = '2027-02-10T12:00:00Z';

test('a listing that is empty, short, cut off or malformed is refused', () => {
  for (const [text, min, why] of [
    ['', 1, /empty/],
    ['\n', 1, /empty/],
    [undefined, 1, /empty/],
    ['1|a\n', 2, /only 1 files/],
    ['1|a\n2|b', 1, /cut off/],
    ['1|a\nERROR: x\n', 1, /line 2/],
    ['1|a\n\n2|b\n', 1, /line 2/],
    ['1|a\n', 0, /minimum/],
    ['1|a\n', NaN, /minimum/],
  ]) {
    assert.throws(() => parseListing(text, 'drive', min), (e) => e instanceof Refusal && why.test(e.message), String(text));
  }
  assert.deepEqual(parseListing('1|a b|c\r\n', 'drive', 1), [{ size: 1, path: 'a b|c' }]);
});

test('listings given in the wrong order are refused', () => {
  checkPlaces({ cloudflare, drive, outbox });
  assert.throws(() => checkPlaces({ cloudflare: drive, drive: cloudflare, outbox }), Refusal);
  assert.throws(() => checkPlaces({ cloudflare, drive: outbox, outbox: drive }), Refusal);
  assert.throws(() => checkPlaces({ cloudflare, drive, outbox: cloudflare }), Refusal);
});

test('the report names every file and says it is a dry run', () => {
  const report = buildReport({ cloudflare, drive, outbox }, { now: Date.parse(taken), taken });
  assert.match(report, /DRY RUN\. Nothing was deleted/);
  assert.ok(report.includes(taken));
  assert.match(report, /judged by NAME/);
  for (const f of [...cloudflare, ...drive].filter((x) => !x.path.startsWith('docs/'))) assert.ok(report.includes(f.path), f.path);
  assert.match(report, /## Would come back \(3 files/);
  assert.match(report, /## Not in the list[\s\S]*mystery\/file\.bin[\s\S]*## Stamp does not parse[\s\S]*latest\.audiobookshelf/);
  assert.match(report, /only after Cloudflare's copy is gone/);
  // Totals: what stays plus what goes is what was there.
  const row = report.match(/\| Google Drive \| (\d+) \|[^|]+\| (\d+) \|[^|]+\| (\d+) \|/).slice(1).map(Number);
  assert.equal(row[0], drive.length);
  assert.equal(row[1] + row[2], row[0]);
});

test('the command writes one new report, and refuses everything doubtful', () => {
  // Left behind on purpose: no file of this feature removes anything, tests included.
  const dir = mkdtempSync(join(tmpdir(), 'retention-'));
  const script = fileURLToPath(new URL('../plan-backup-retention.mjs', import.meta.url));
  const p = (name) => join(dir, name);
  writeFileSync(p('cf.txt'), toText(cloudflare));
  writeFileSync(p('dr.txt'), toText(drive));
  writeFileSync(p('ob.txt'), toText(outbox));
  writeFileSync(p('empty.txt'), '');
  const base = {
    cloudflare: p('cf.txt'), drive: p('dr.txt'), outbox: p('ob.txt'), taken: '2026-01-01T00:00:00Z', out: p('report.md'),
    'min-cloudflare': '5', 'min-drive': '5', 'min-outbox': '1',
  };
  const run = (change = {}, extra = []) => {
    const flags = Object.entries({ ...base, ...change }).filter(([, v]) => v !== null).flatMap(([k, v]) => [`--${k}`, v]);
    return spawnSync(process.execPath, [script, ...flags, ...extra], { encoding: 'utf8' });
  };
  for (const [change, why, extra] of [
    [{ drive: p('nothing.txt') }, /drive: cannot read the listing/],
    [{ cloudflare: p('empty.txt') }, /cloudflare: the listing is empty/],
    [{ outbox: p('empty.txt') }, /outbox: the listing is empty/],
    [{ 'min-drive': null }, /drive: only \d+ files, expected at least 400/],
    [{ cloudflare: null }, /--cloudflare is missing/],
    [{ cloudflare: p('dr.txt'), drive: p('cf.txt') }, /does not look like/],
    [{ taken: 'yesterday' }, /--taken must be/],
    [{ taken: '2026-01-01T00:00:00' }, /--taken must be/],
    [{ taken: '2999-01-01T00:00:00Z' }, /in the future/],
    [{ out: fileURLToPath(new URL('../../report.md', import.meta.url)) }, /inside this public repo/],
    [{}, /unknown argument --delete/, ['--delete', 'yes']],
  ]) {
    const r = run(change, extra);
    assert.equal(r.status, 1, String(why));
    assert.match(r.stderr, why);
    assert.ok(!existsSync(p('report.md')), 'a refusal must not leave a report');
  }
  const ok = run();
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /DRY RUN: nothing was deleted/);
  const first = readFileSync(p('report.md'), 'utf8');
  const second = run();
  assert.equal(second.status, 1);
  assert.match(second.stderr, /exists already/);
  assert.equal(readFileSync(p('report.md'), 'utf8'), first);
});

// ── It cannot delete ────────────────────────────────────────────────────────

test('neither file holds a call that could remove, overwrite or send anything', () => {
  const allowed = {
    '../lib/backup-retention.mjs': [],
    '../plan-backup-retention.mjs': [
      "import { readFileSync, writeFileSync } from 'node:fs';",
      "import { dirname, isAbsolute, relative, resolve } from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "import { OUT_OF_SCOPE, Refusal, checkPlaces, parseListing, planPlaces } from './lib/backup-retention.mjs';",
    ],
  };
  const forbidden = [
    /\b\w*(?:delete|unlink|remove|purge|prune|trash|truncate|rename|fetch|request|exec|spawn)\w*\s*\(/i,
    /\b(?:rm|rmdir)\w*\s*\(/,
    /\bdelete\s+[\w$]+\s*[.[]/,
    /['"`]DELETE['"`]/,
    /\bimport\s*\(|\brequire\s*\(|\beval\s*\(|\bFunction\s*\(|globalThis|process\.(?:binding|env|getBuiltinModule)/,
    /\brclone (?!lsf)|\bwrangler\b/,
  ];
  for (const [file, imports] of Object.entries(allowed)) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.deepEqual(source.split(/\r?\n/).filter((l) => /^\s*(?:import|export)\b.*\bfrom\b|^\s*import\s+['"]/.test(l)), imports, `${file}: imports`);
    // Prose may say what the plan "WOULD delete (…)"; code may not.
    const code = source.replace(/WOULD delete/g, '');
    for (const pattern of forbidden) assert.ok(!pattern.test(code), `${file} matches ${pattern}: ${code.match(pattern)?.[0]}`);
    const writes = code.match(/writeFileSync\([^\n]*/g) ?? [];
    assert.ok(writes.every((w) => w.includes("flag: 'wx'")), `${file}: a write that could overwrite`);
  }
});
