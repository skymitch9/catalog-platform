/**
 * The "up to four versions" planner (`lib/backup-retention.mjs`) and its dry run.
 *
 * The simulations run the rule night by night on what the night before left
 * over, because that is where a retention rule goes wrong: "2 newest + 1 aged"
 * looks right on one listing and never holds an aged copy in real life.
 *
 * Unless a test says otherwise every version here has contents of its own.
 *
 * All names and sizes here are made up. The real listings are private.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readWorkflowPrefixes } from '../lib/backup-keys.mjs';
import {
  MIRROR_ROOT,
  OLD_ROOT,
  OUT_OF_SCOPE,
  PART_BYTES,
  Refusal,
  SERIES,
  checkPlaces,
  classify,
  flawOf,
  parseFingerprints,
  parseListing,
  parseStamp,
  parseTimedListing,
  planPlaces,
  planSeries,
  sortFiles,
} from '../lib/backup-retention.mjs';
import { buildReport } from '../plan-backup-retention.mjs';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const START = Date.parse('2027-01-01T09:12:00Z');

const compact = (ms) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
const phoenix = (ms) => new Date(ms - 7 * HOUR).toISOString().slice(0, 19).replace(/:/g, '');
const d1Key = (ms) => `d1/library-catalog/${compact(ms)}.sql`;
/** One whole-file version. */
const ver = (time, size = 1000, id = d1Key(time)) => ({ id, stamp: compact(time), time, size, contents: id, files: [{ path: id, size, part: null }] });
const holding = (contents, v) => ({ ...v, contents });
/** One split version from its part sizes. */
const split = (time, sizes, names) => {
  const id = `r2/audiobook-covers/${compact(time)}.tar.gz`;
  const files = sizes.map((size, i) => {
    const part = names?.[i] ?? `a${String.fromCharCode(97 + i)}`;
    return { path: `${id}.part-${part}`, size, part };
  });
  return { id, stamp: compact(time), time, contents: id, size: files.reduce((n, f) => n + f.size, 0), files };
};
const ids = (list) => list.map((v) => v.id);
const strip = ({ reason, ...v }) => v;
const reasonOf = (plan, v) => plan.keep.find((k) => k.id === v.id)?.reason;

/** Run the rule after every night in `nights` (day numbers with a backup). */
function simulate(days, { made = (d) => [START + d * DAY], contents, each }) {
  let left = [];
  for (let d = 0; d < days; d += 1) {
    left = [...left, ...made(d).map((t) => (contents ? holding(contents(d), ver(t)) : ver(t)))];
    const now = START + d * DAY + 2 * HOUR;
    const plan = planSeries(left, now);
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

test('the first week from an empty start: the first version is the one that ages', () => {
  assert.deepEqual(planSeries([], START), { keep: [], drop: [], blocked: null });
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
  for (let d = 20; d < 60; d += 1) after = planSeries(after, START + d * DAY).keep.map(strip);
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
  const first = planSeries(all, now);
  const again = planSeries(first.keep.map(strip), now);
  assert.deepEqual(ids(again.keep), ids(first.keep));
  assert.deepEqual(again.drop, []);
});

test('exactly 7 days counts as aged, a minute less does not', () => {
  const list = [ver(START), ver(START + 5 * DAY), ver(START + 6 * DAY)];
  assert.equal(reasonOf(planSeries(list, START + 7 * DAY), list[0]), 'aged (7 days or more)');
  assert.equal(reasonOf(planSeries(list, START + 7 * DAY - 60_000), list[0]), 'ageing candidate');
});

test('the rule refuses a missing time', () => {
  assert.throws(() => planSeries([], NaN));
});

// ── By contents ─────────────────────────────────────────────────────────────

/** `ver` per day, newest contents last: 'aab' is two nights of a, one of b. */
const nights = (letters) => [...letters].map((c, d) => (c === '?' ? { ...ver(START + d * DAY), contents: null } : holding(c, ver(START + d * DAY))));

test('of identical versions the newest archive stands for the revision', () => {
  const list = nights('abbbccc');
  const plan = planSeries(list, START + 7 * DAY);
  assert.deepEqual(ids(plan.keep), ids([list[6], list[3], list[0]]));
  assert.equal(reasonOf(plan, list[6]), 'newest');
  assert.match(reasonOf(plan, list[3]), /contents before that/);
  // Contents that come back are the same revision, not a third one.
  const back = nights('cabab');
  assert.deepEqual(ids(planSeries(back, START + 5 * DAY).keep), ids([back[4], back[3], back[0]]));
});

test('one content only: the newest and the oldest stay, until a real change comes', () => {
  const list = nights('aaaaaa');
  const plan = planSeries(list, START + 6 * DAY);
  assert.deepEqual(ids(plan.keep), ids([list[5], list[0]]));
  assert.match(reasonOf(plan, list[0]), /oldest/);
  let left = plan.keep.map(strip);
  const changed = holding('b', ver(START + 6 * DAY));
  left = planSeries([...left, changed], START + 7 * DAY).keep;
  assert.deepEqual(ids(left), ids([changed, list[5]]));
});

test('no two places ever hold the same contents, and up to 4 revisions all stay', () => {
  const list = nights('abccccccccccccc');
  const plan = planSeries(list, START + 14 * DAY + HOUR);
  assert.deepEqual(ids(plan.keep), ids([list[14], list[1], list[0]]));
  const four = nights('aabbccddd');
  assert.deepEqual(ids(planSeries(four, START + 60 * DAY).keep), ids([four[8], four[5], four[3], four[1]]));
});

test('more than 4 revisions: the ageing and the aged place go to revisions, dated by their newest archive', () => {
  const list = nights('abcddddddefgh');
  const now = START + 12 * DAY + HOUR;
  const plan = planSeries(list, now);
  // d is 4 days old by its newest archive, although its first one is 9.
  assert.deepEqual(ids(plan.keep), ids([list[12], list[11], list[8], list[2]]));
  assert.equal(reasonOf(plan, list[8]), 'ageing candidate');
  assert.equal(reasonOf(plan, list[2]), 'aged (7 days or more)');
});

test('a place nobody can take goes to the newest revision left: 4 always stay', () => {
  const old = nights('abcdefg');
  assert.deepEqual(ids(planSeries(old, START + 60 * DAY).keep), ids([old[6], old[5], old[4], old[3]]));
  assert.deepEqual(ids(planSeries(old, START + 6 * DAY + HOUR).keep), ids([old[6], old[5], old[4], old[0]]));
  // Cloudflare's choice comes first, so Drive does not keep its own beside it.
  const pinned = new Set(ids([old[2], old[1]]));
  assert.deepEqual(ids(planSeries(old, START + 60 * DAY, { pinned }).keep), ids([old[6], old[5], old[2], old[1]]));
});

/** Is one of these contents what the store held on a day 7 to 14 days back? */
const wasTrueAWeekAgo = (contents, d, kept) =>
  Array.from({ length: 8 }, (_, i) => d - 7 - i).some((day) => day >= 0 && kept.has(contents(day)));

const PATTERNS = {
  'every night': (d) => `c${d}`,
  never: () => 'same',
  'every tenth day': (d) => `c${Math.floor(d / 10)}`,
  'not for 40 days, then every night': (d) => (d < 5 || d >= 45 ? `c${d}` : 'still'),
  'once, on day 20': (d) => String(d < 20),
  'back and forth': (d) => String(d % 2),
  'in bursts': (d) => (d % 13 < 4 ? `c${d}` : `c${d - (d % 13) + 3}`),
};
for (const days of [31, 120]) {
  for (const [name, contents] of Object.entries(PATTERNS)) {
    test(`${days} nights, contents change ${name}: 4 different versions, one of them from a week ago`, () => {
      const last = []; // every content so far, the latest first
      simulate(days, {
        contents,
        each: ({ d, left }) => {
          const c = contents(d);
          if (last.includes(c)) last.splice(last.indexOf(c), 1);
          last.unshift(c);
          assert.ok(ids(left).includes(d1Key(START + d * DAY)), `day ${d}: last night is gone`);
          for (const need of last.slice(0, 2)) assert.ok(left.some((v) => v.contents === need), `day ${d}: ${need} is gone`);
          const kept = new Set(left.map((v) => v.contents));
          assert.equal(kept.size, Math.min(4, last.length), `day ${d}: ${[...kept]}`);
          // Never the same twice, but for the one spare while nothing ever changed.
          assert.equal(left.length, last.length === 1 ? Math.min(2, d + 1) : kept.size, `day ${d}: a copy too many`);
          if (d >= 7) assert.ok(wasTrueAWeekAgo(contents, d, kept), `day ${d}: nothing from 7 to 14 days ago`);
        },
      });
    });
  }
}

test('unknown contents stop the series when the choice depends on them, and only then', () => {
  const now = START + 9 * DAY;
  for (const letters of ['abcde?', 'abcd?e', 'abc?ee', '?aaaaa', 'aa?aaa']) {
    const list = nights(letters);
    const plan = planSeries(list, now);
    const bad = list[letters.indexOf('?')];
    assert.ok(plan.blocked?.includes('contents not known') && plan.blocked.includes(bad.id), letters);
    assert.deepEqual(plan.drop, []);
    assert.equal(plan.keep.length, list.length);
  }
  // Fewer than 4 found so far, so how many there are depends on the unread ones.
  assert.match(planSeries(nights('a??bbc'), now).blocked, /not known/);
  // 4 found, one of them aged behind the 2 newest: nothing depends on the rest.
  const enough = planSeries(nights('??abbcde'), now);
  assert.equal(enough.blocked, null);
  assert.equal(enough.drop.length, 4);
  // 4 found but none aged yet: the unread ones could be the aged version.
  assert.match(planSeries(nights('??abcde'), START + 8 * DAY).blocked, /not known/);
});

// ── Damage ──────────────────────────────────────────────────────────────────

const good = [0, 1, 2, 3, 4].map((d) => split(START + d * DAY, [PART_BYTES, 5000]));

test('a split archive is one version, kept or listed whole', () => {
  const plan = planSeries(good, START + 5 * DAY);
  assert.equal(plan.keep.length, 4);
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
    {
      const plan = planSeries([...good, bad], t + HOUR);
      assert.match(plan.blocked ?? '', why);
      assert.deepEqual(plan.drop, []);
      assert.equal(plan.keep.length, 6);
      assert.ok(plan.keep.every((v) => v.reason));
    }
  }
  assert.equal(planSeries([...good, ver(t, good[0].size * 0.51)], t + HOUR).blocked, null);
});

test('whole and split under one name, and a name stored twice, are damage', () => {
  const v = split(START, [PART_BYTES, 5000]);
  assert.match(flawOf({ ...v, files: [...v.files, { path: v.id, size: 5, part: null }] }), /mixes/);
  const older = ver(START - DAY);
  older.files.push({ ...older.files[0] });
  const plan = planSeries([older, ver(START), ver(START + DAY), ver(START + 2 * DAY)], START + 3 * DAY);
  assert.match(plan.blocked, /stored twice/);
  assert.deepEqual(plan.drop, []);
});

test('a second, third and tenth small night in a row still cannot push the good ones out', () => {
  let left = [0, 1, 2, 3].map((d) => ver(START + d * DAY, 1000));
  for (let d = 4; d < 30; d += 1) {
    left = planSeries([...left, ver(START + d * DAY, 400)], START + d * DAY + HOUR).keep.map(strip);
    assert.ok(left.some((v) => v.size === 1000), `day ${d}: every good version is gone`);
  }
});

test('a damaged version that is not the newest fills no slot', () => {
  const list = [ver(START), ver(START + DAY), ver(START + 2 * DAY, 0), ver(START + 3 * DAY), ver(START - DAY / 2)];
  const plan = planSeries(list, START + 4 * DAY);
  assert.match(reasonOf(plan, list[2]), /damaged/);
  // Beside it stand 4 sound ones.
  assert.equal(plan.keep.length, 5);
  const more = planSeries([...list, ver(START - DAY)], START + 4 * DAY);
  assert.equal(more.keep.length, 5);
  assert.equal(more.drop.length, 1);
});

test('a stamp far in the future is kept but fills no slot', () => {
  const list = [ver(START), ver(START + DAY), ver(START + 2 * DAY), ver(START + 900 * DAY)];
  const plan = planSeries(list, START + 3 * DAY);
  assert.deepEqual(ids(plan.keep), ids([list[3], list[2], list[1], list[0]]));
  assert.match(reasonOf(plan, list[1]), /contents before that/);
  assert.match(reasonOf(plan, list[3]), /future/);
});

test('steady growth never trips the guard', () => {
  const list = Array.from({ length: 20 }, (_, i) => ver(START + i * DAY, 100 * 1.5 ** i));
  assert.equal(planSeries(list, START + 20 * DAY).blocked, null);
});

// ── Two places ──────────────────────────────────────────────────────────────

const asFiles = (versions, root = '') => versions.flatMap((v) => v.files.map((f) => ({ path: root + f.path, size: f.size })));
const dbNights = (from, to) => Array.from({ length: to - from }, (_, i) => ver(START + (from + i) * DAY));
const sha = (text) => createHash('sha256').update(text).digest('hex');
const own = (series, stamp) => `${series} ${stamp}`;
/** Fingerprints for everything on Cloudflare and Drive. */
const printsOf = ({ cloudflare, drive }, contents = own) =>
  Object.entries({ cloudflare, drive }).flatMap(([place, files]) =>
    [...sortFiles(place, files).series].flatMap(([series, versions]) =>
      versions.map(({ stamp }) => ({ series, stamp, place, contents: sha(contents(series, stamp)) }))));
const TIME = '2027-01-01 04:00:00';
const timed = (files) => files.map((f) => ({ ...f, time: TIME }));
const planAll = (listings, now) =>
  planPlaces({ outbox: [], verified: listings.outbox ?? [], fingerprints: printsOf(listings), ...listings }, now);
const seriesPlan = (listings, now, id = 'd1/library-catalog') => planAll(listings, now).series.find((s) => s.id === id);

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
  let fifth = false;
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
      // After a late upload one more may wait, for one night.
      assert.ok(dr.length <= (fifth ? 4 : 5), `day ${d}: ${dr.length} on Drive`);
      fifth = dr.length === 5;
      assert.ok(dr.some((v) => now - v.time >= 7 * DAY), `day ${d}: no aged version on Drive`);
    }
  }
});

test('120 nights by contents in both places, with a late uploader', () => {
  for (const [name, contents] of Object.entries(PATTERNS)) {
    let cf = [];
    let dr = [];
    const seen = []; // contents Drive ever had, the latest first
    for (let d = 0; d < 120; d += 1) {
      const now = START + d * DAY + 2 * HOUR;
      const where = `${name}, day ${d}`;
      if (d % 11 !== 5) cf.push(holding(contents(d), ver(START + d * DAY)));
      if (d % 7 < 4) for (const v of cf) if (!dr.some((x) => x.id === v.id)) dr.push(v);
      for (const v of [...dr].sort((a, b) => a.time - b.time)) {
        if (seen.includes(v.contents)) seen.splice(seen.indexOf(v.contents), 1);
        seen.unshift(v.contents);
      }
      const listings = { cloudflare: asFiles(cf), drive: asFiles(dr, MIRROR_ROOT) };
      const known = new Map([...cf, ...dr].map((v) => [v.stamp, v.contents]));
      const fingerprints = printsOf(listings, (_, stamp) => known.get(stamp));
      const s = seriesPlan({ ...listings, fingerprints }, now);
      const cfKeep = new Set(ids(s.cloudflare.keep));
      const drDrop = ids(s.drive.drop).map((id) => id.slice(MIRROR_ROOT.length));
      assert.ok(drDrop.every((id) => !cfKeep.has(id)), `${where}: Drive would drop a name Cloudflare keeps`);
      cf = cf.filter((v) => cfKeep.has(v.id));
      dr = dr.filter((v) => !drDrop.includes(v.id));
      assert.ok(cf.length <= 4 && dr.length <= 6, `${where}: ${cf.length} and ${dr.length}`);
      for (const need of seen.slice(0, 2)) assert.ok(dr.some((v) => v.contents === need), `${where}: ${need} is gone from Drive`);
      if (d > 10) assert.ok(wasTrueAWeekAgo(contents, d, new Set(dr.map((v) => v.contents))), `${where}: nothing from a week ago on Drive`);
      const twice = dr.length - new Set(dr.map((v) => v.contents)).size;
      assert.ok(twice <= 2 && (twice === 0 || cf.length <= 2), `${where}: ${twice} needless copies on Drive`);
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
  // And the other way round: a Drive plan that stopped holds Cloudflare back.
  const twice = seriesPlan({ cloudflare: asFiles(dbNights(33, 40)), drive: [...drive, drive[3]] }, START + 40 * DAY);
  assert.match(twice.drive.blocked, /stored twice/);
  assert.match(twice.cloudflare.blocked, /Drive's plan is blocked.*stored twice/);
  assert.deepEqual([twice.cloudflare.drop, twice.cloudflare.keep.length], [[], 7]);
  const damaged = seriesPlan({ cloudflare: asFiles([...dbNights(33, 40), ver(START + 40 * DAY, 0)]), drive }, START + 40 * DAY);
  assert.match(damaged.drive.blocked, /Cloudflare's plan is blocked.*empty/);
  for (const s of [gone, damaged]) {
    assert.deepEqual(s.drive.drop, []);
    assert.equal(s.drive.keep.length, 40);
  }
});

const shelfFiles = (n) =>
  Array.from({ length: n }, (_, i) => ({ path: `shelf/${phoenix(START + i * DAY).slice(0, 15)}.audiobookshelf`, size: 1000 }));

test("Drive keeps its own previous revision, which Cloudflare no longer has", () => {
  const now = START + 40 * DAY;
  const versions = (from, to) => Array.from({ length: to - from }, (_, i) => ver(START + (from + i) * DAY, 1000, `r2/library-covers/${compact(START + (from + i) * DAY)}.tar.gz`));
  const listings = { cloudflare: asFiles(versions(32, 40)), drive: asFiles(versions(0, 39), MIRROR_ROOT) };
  // The one real change was on day 20: long gone from Cloudflare.
  const fingerprints = printsOf(listings, (_, stamp) => String(stamp < compact(START + 20 * DAY)));
  const s = seriesPlan({ ...listings, fingerprints }, now, 'r2/library-covers');
  const day = (d) => `r2/library-covers/${compact(START + d * DAY)}.tar.gz`;
  assert.deepEqual(ids(s.cloudflare.keep), [day(39), day(32)]);
  assert.deepEqual(ids(s.drive.keep), [38, 32, 19].map((d) => MIRROR_ROOT + day(d)));
  assert.deepEqual(s.notOnDriveYet, [MIRROR_ROOT + day(39)]);
});

test('before Drive has an aged version, its oldest one stays whatever Cloudflare chose', () => {
  const s = seriesPlan({ cloudflare: asFiles(dbNights(2, 6)), drive: asFiles(dbNights(0, 6), MIRROR_ROOT) }, START + 5 * DAY + HOUR);
  assert.ok(ids(s.drive.keep).includes(MIRROR_ROOT + d1Key(START)));
});

test('a damaged copy that Cloudflare keeps stays on Drive too, where it is sound', () => {
  const list = dbNights(0, 8);
  const cloudflare = asFiles(list).map((f, i) => (i === 3 ? { ...f, size: 0 } : f));
  const s = seriesPlan({ cloudflare, drive: asFiles(list, MIRROR_ROOT) }, START + 7 * DAY + HOUR);
  assert.match(reasonOf(s.cloudflare, list[3]), /damaged/);
  assert.equal(reasonOf(s.drive, { id: MIRROR_ROOT + list[3].id }), 'Cloudflare keeps it');
});

test('without fingerprints nothing goes anywhere: names never stand in for contents', () => {
  const listings = { cloudflare: asFiles(dbNights(33, 41)), drive: [...asFiles(dbNights(0, 40), MIRROR_ROOT), ...shelfFiles(20)], outbox: timed(shelfFiles(3)) };
  const plan = planAll({ ...listings, fingerprints: [] }, START + 41 * DAY);
  for (const s of plan.series) {
    assert.deepEqual([...(s.cloudflare?.drop ?? []), ...s.drive.drop, ...s.outbox.drop], [], s.id);
  }
  assert.match(plan.series.find((s) => s.id === 'shelf').drive.blocked, /not known \(not read\)/);
});

test('one unknown version in one place stops the series in both', () => {
  const now = START + 40 * DAY;
  const listings = { cloudflare: asFiles(dbNights(33, 40)), drive: asFiles(dbNights(0, 39), MIRROR_ROOT) };
  const all = printsOf(listings);
  const night = (d) => compact(START + d * DAY);
  const cases = [
    [all.filter((f) => f.stamp !== night(39)), /not read/],
    [all.map((f) => (f.stamp === night(39) ? { ...f, contents: 'unreadable' } : f)), /unreadable in cloudflare/],
    [all.map((f) => (f.stamp === night(38) && f.place === 'drive' ? { ...f, contents: 'no-manifest' } : f)), /no-manifest in drive/],
    [all.map((f) => (f.stamp === night(38) && f.place === 'drive' ? { ...f, contents: sha('other') } : f)), /two places hold different contents/],
  ];
  for (const [fingerprints, why] of cases) {
    const s = seriesPlan({ ...listings, fingerprints }, now);
    for (const p of [s.cloudflare, s.drive]) {
      assert.match(p.blocked ?? '', why);
      assert.deepEqual(p.drop, []);
    }
  }
});

test('a fingerprint counts for another place only when the file is proven the same', () => {
  const now = START + 40 * DAY;
  const cloudflare = asFiles(dbNights(33, 40));
  const drive = asFiles(dbNights(33, 40), MIRROR_ROOT);
  const fingerprints = printsOf({ cloudflare, drive: [] });
  assert.equal(seriesPlan({ cloudflare, drive, fingerprints }, now).drive.blocked, null);
  const other = drive.map((f, i) => (i === 6 ? { ...f, size: 1001 } : f));
  assert.match(seriesPlan({ cloudflare, drive: other, fingerprints }, now).drive.blocked, /not proven to be the same/);
  // Read in the outbox: only with its line in the verified list.
  const shelf = shelfFiles(10);
  const outbox = timed(shelf);
  const prints = printsOf({ cloudflare: [], drive: shelf }).map((f) => ({ ...f, place: 'outbox' }));
  const plan = (verified) => seriesPlan({ cloudflare: [], drive: shelf, outbox, verified, fingerprints: prints }, START + 10 * DAY, 'shelf').drive;
  assert.equal(plan(outbox).blocked, null);
  assert.match(plan(outbox.slice(0, 9)).blocked, /not proven to be the same/);
});

test('an outbox copy goes first, and only on its full line in the verified list', () => {
  const drive = shelfFiles(12);
  const outbox = timed(drive.slice(0, 3));
  const run = (verified) => seriesPlan({ cloudflare: [], drive, outbox, verified }, START + 12 * DAY, 'shelf');
  const free = run(outbox);
  assert.deepEqual(free.outbox.drop.map((f) => f.path).sort(), outbox.map((f) => f.path));
  assert.deepEqual(ids(free.drive.drop.filter((v) => v.outboxFirst.length)).sort(), outbox.map((f) => f.path));
  assert.ok(free.drive.drop.length > 3);
  // Each part of the line counts: path, size and time.
  const wrong = [
    [],
    [{ ...outbox[0], size: 999 }],
    [{ ...outbox[0], time: '2027-01-01 04:00:01' }],
    [{ ...outbox[0], path: `${outbox[0].path}x` }],
  ];
  for (const lines of wrong) {
    const s = run([...lines, ...outbox.slice(1)]);
    assert.deepEqual(s.outbox.drop.map((f) => f.path).sort(), outbox.slice(1).map((f) => f.path));
    const kept = s.drive.keep.find((v) => v.id === outbox[0].path);
    assert.match(kept?.reason ?? '', /outbox copy cannot go/);
    assert.match(s.outbox.keep.find((f) => f.path === outbox[0].path).reason, /no such line/);
    assert.equal(s.drive.keep.length + s.drive.drop.length, 12);
  }
});

test('outbox copies of versions Drive keeps, or does not have, are left alone', () => {
  const drive = shelfFiles(12);
  const outbox = timed([...drive.slice(11), ...shelfFiles(13).slice(12)]);
  const s = seriesPlan({ cloudflare: [], drive, outbox }, START + 13 * DAY, 'shelf');
  assert.deepEqual(s.outbox.drop, []);
  assert.deepEqual(s.outbox.keep.map((f) => f.reason), ['Drive keeps this version', 'Drive does not list it']);
});

// ── Listings and the report ─────────────────────────────────────────────────

/** One version of every store the lists below do not have: a listing must name them all. */
const REST = ['library-catalog-2nd', 'library-catalog-3rd', 'board-game-catalog', 'board-game-catalog-2nd', 'index_catalog', 'estate_auth']
  .map((store) => `d1/${store}/${compact(START)}.sql`)
  .concat(['firestore/audiobook-catalog', 'r2/library-covers', 'r2/game-covers', 'r2/library-2nd-covers', 'r2/ebooks-gated', 'r2/estate-docs-gated'].map((store) => `${store}/${compact(START)}.tar.gz`))
  .map((path) => ({ path, size: 50 }));
const REST_DRIVE = ['vgc/vgc-meta-S.tar.gz', 'blackbloc/blackbloc-db-S.sqlite3', 'blackbloc/blackbloc-guides-S.tar', 'git-bundles/audiobook-docs-S.bundle', 'git-bundles/blackbloc-backup-S.bundle', 'git-bundles/homelab-S.bundle']
  .map((name) => ({ path: name.replace('S', phoenix(START)), size: 50 }));
const cloudflare = [...REST, ...asFiles(dbNights(33, 41)), ...asFiles(good), { path: 'docs/x/2026-12-01T10-00-00Z.json.gz', size: 7 }];
const drive = [
  ...REST.map((f) => ({ ...f, path: MIRROR_ROOT + f.path })),
  ...REST_DRIVE,
  ...asFiles(dbNights(0, 40), MIRROR_ROOT),
  ...asFiles(good, MIRROR_ROOT),
  ...shelfFiles(20),
  { path: 'mystery/file.bin', size: 5 },
  { path: 'shelf/latest.audiobookshelf', size: 6 },
];
const outbox = timed(shelfFiles(3));
const verified = outbox;
const fingerprints = printsOf({ cloudflare, drive });
const toText = (files) => files.map((f) => `${f.size}|${f.path}\n`).join('');
const toTimed = (files) => files.map((f) => `${f.path}|${f.size}|${f.time}\n`).join('');
const toPrints = (list) => list.map((f) => `${f.series}|${f.stamp}|${f.place}|${f.contents}\n`).join('');
const taken = '2027-02-10T12:00:00Z';

test('a listing that is empty, cut off or malformed is refused', () => {
  for (const [text, why] of [
    ['', /empty/],
    ['\n', /empty/],
    [undefined, /empty/],
    ['1|a\n2|b', /cut off/],
    ['1|a\nERROR: x\n', /line 2/],
    ['1|a\n\n2|b\n', /line 2/],
  ]) {
    assert.throws(() => parseListing(text, 'drive'), (e) => e instanceof Refusal && why.test(e.message), String(text));
  }
  assert.deepEqual(parseListing('1|a b|c\r\n', 'drive'), [{ size: 1, path: 'a b|c' }]);
  assert.deepEqual(parseTimedListing(`a|b|1|${TIME}\n`, 'outbox'), [{ path: 'a|b', size: 1, time: TIME }]);
  for (const bad of ['1|a\n', 'a|1\n', 'a|x|2027-01-01 04:00:00\n', 'a|1|yesterday\n', '']) {
    assert.throws(() => parseTimedListing(bad, 'outbox'), Refusal, bad);
  }
});

test('a fingerprint file that is empty, malformed or about other listings is refused', () => {
  const listings = { cloudflare, drive, outbox };
  const good = toPrints(fingerprints);
  assert.deepEqual(parseFingerprints(good, listings), fingerprints);
  const [first] = good.split('\n');
  const [series, stamp, place, print] = first.split('|');
  for (const [text, why] of [
    ['', /empty/],
    [undefined, /empty/],
    [first, /cut off/],
    [`${series}|${stamp}|${place}\n`, /line 1 is not/],
    [`${first}|more\n`, /line 1 is not/],
    [`${series}|${stamp}|${place}|${print.slice(1)}\n`, /line 1 is not/],
    [`${series}|${stamp}|${place}|\n`, /line 1 is not/],
    [`${series}|${stamp}|${place}|maybe\n`, /line 1 is not/],
    [`${first}\n\n`, /line 2 is not/],
    [`${first}\n${first}\n`, /given twice/],
    [`${series}|${stamp}|moon|${print}\n`, /unknown place/],
    [`d1/new-store|${stamp}|${place}|${print}\n`, /unknown series/],
    [`${series}|20200101T000000Z|${place}|${print}\n`, /lists no/],
    [`${series}|${stamp}|outbox|${print}\n`, /outbox lists no/],
    [`shelf|${shelfFiles(1)[0].path.slice(6, 21)}|cloudflare|${print}\n`, /cloudflare lists no/],
  ]) {
    assert.throws(() => parseFingerprints(text, listings), (e) => e instanceof Refusal && why.test(e.message), String(text));
  }
  assert.equal(parseFingerprints(`${series}|${stamp}|${place}|unreadable\n`, listings)[0].contents, 'unreadable');
});

test('listings given in the wrong order are refused', () => {
  checkPlaces({ cloudflare, drive, outbox, verified });
  assert.throws(() => checkPlaces({ cloudflare: drive, drive: cloudflare, outbox, verified }), Refusal);
  assert.throws(() => checkPlaces({ cloudflare, drive: outbox, outbox: drive, verified }), Refusal);
  assert.throws(() => checkPlaces({ cloudflare, drive, outbox: cloudflare, verified }), Refusal);
  assert.throws(() => checkPlaces({ cloudflare, drive, outbox, verified: drive }), Refusal);
});

test('a listing without one of the stores, or with only empty files for it, is refused by name', () => {
  for (const id of SERIES.filter((x) => x.places.cloudflare).map((x) => x.id)) {
    const mine = (place) => (f) => classify(place, f.path).series?.id === id;
    const without = (place, files) => files.filter((f) => !mine(place)(f));
    const hollow = (place, files) => files.map((f) => (mine(place)(f) ? { ...f, size: 0 } : f));
    for (const change of [without, hollow]) {
      assert.throws(() => checkPlaces({ cloudflare: change('cloudflare', cloudflare), drive, outbox, verified }), (e) => e instanceof Refusal && e.message.includes(`cloudflare: nothing listed for ${id}`));
      assert.throws(() => checkPlaces({ cloudflare, drive: change('drive', drive), outbox, verified }), (e) => e instanceof Refusal && e.message.includes(`drive: nothing listed for ${id}`));
    }
  }
});

test('the report names every file and says it is a dry run', () => {
  const report = buildReport({ cloudflare, drive, outbox, verified, fingerprints }, { now: Date.parse(taken), taken });
  assert.match(report, /DRY RUN\. Nothing was deleted/);
  assert.ok(report.includes(taken));
  assert.match(report, /counts by what is INSIDE it/);
  for (const f of [...cloudflare, ...drive].filter((x) => !x.path.startsWith('docs/'))) assert.ok(report.includes(f.path), f.path);
  assert.match(report, /## docker1 outbox[\s\S]*WOULD delete, before anything else \(3 files/);
  assert.match(report, /only after the outbox copy is gone \(3 versions/);
  const third = report.split('## docker1 outbox')[1].split('\n## ')[0].split('Kept in the outbox')[0];
  for (const f of outbox) assert.ok(third.includes(f.path), f.path);
  assert.match(report, /## Not in the list[\s\S]*mystery\/file\.bin[\s\S]*## Stamp does not parse[\s\S]*latest\.audiobookshelf/);
  assert.match(report, /only after Cloudflare's copy is gone/);
  // Totals: what stays plus what goes is what was there.
  const row = report.match(/\| Google Drive \| (\d+) files[^|]+\| (\d+) files[^|]+\| (\d+) files/).slice(1).map(Number);
  assert.equal(row[0], drive.length);
  assert.equal(row[1] + row[2], row[0]);
});

test('the report names a series that stopped and why', () => {
  const without = fingerprints.filter((f) => f.series !== 'shelf');
  const report = buildReport({ cloudflare, drive, outbox, verified, fingerprints: without }, { now: Date.parse(taken), taken });
  assert.match(report, /## Stores where nothing goes[\s\S]*- \*\*shelf\*\*: contents not known \(not read\): shelf\/[\s\S]*## Per store/);
  assert.match(report, /before anything else \(0 files/);
});

/** 8 nights in both places plus 2 older ones in estate-old/, on Drive and in the outbox. */
function withOldFolder(contents) {
  const night = (d) => ver(START + d * DAY, 1000, `r2/game-covers/${compact(START + d * DAY)}.tar.gz`);
  const [older, newer] = [[0, 6].map(night), [10, 11, 12, 13, 14, 15, 16, 17].map(night)];
  const old = timed(asFiles(older, OLD_ROOT));
  const listings = { cloudflare: asFiles(newer), drive: [...asFiles(newer, MIRROR_ROOT), ...asFiles(older, OLD_ROOT)], outbox: old, verified: old };
  const day = (stamp) => Math.round((parseStamp(stamp, 'utc-compact') - START) / DAY);
  const input = { ...listings, fingerprints: printsOf(listings, (_, stamp) => contents(day(stamp))) };
  const now = START + 17 * DAY + HOUR;
  return { input, now, oldNames: old.map((f) => f.path), s: seriesPlan(input, now, 'r2/game-covers') };
}

test('estate-old/ is judged with its store: copies with nothing of their own go, and never count as the oldest', () => {
  for (const contents of [() => 'same', String]) {
    const { input, now, oldNames, s } = withOldFolder(contents);
    assert.equal(s.drive.blocked, null);
    assert.deepEqual(ids(s.drive.drop).filter((id) => id.startsWith(OLD_ROOT)).sort(), oldNames);
    assert.deepEqual(s.outbox.drop.map((f) => f.path).sort(), oldNames);
    assert.ok(ids(s.drive.keep).includes(`${MIRROR_ROOT}r2/game-covers/${compact(START + 10 * DAY)}.tar.gz`));
    const report = buildReport(input, { now, taken });
    const [body, own] = report.split(`## The oldest folder: ${OLD_ROOT}`);
    for (const name of oldNames) {
      assert.ok(own.includes(name), name);
      assert.ok(!body.split('## docker1 outbox')[0].includes(name), `${name} is listed twice for Drive`);
    }
    assert.match(body, /WOULD delete from estate-old\/: 2 versions, listed under its own heading/);
    assert.match(own, /WOULD delete on Drive \(2 files/);
  }
});

test('estate-old/ keeps the only copy of the contents before the last change', () => {
  const { input, now, oldNames, s } = withOldFolder((d) => (d < 10 ? 'before' : 'after'));
  assert.deepEqual(ids(s.drive.keep).filter((id) => id.startsWith(OLD_ROOT)), [oldNames[1]]);
  assert.deepEqual(s.outbox.drop.map((f) => f.path), [oldNames[0]]);
  assert.match(buildReport(input, { now, taken }), /Kept \(1 file\), so the project and its status files stay too:/);
});

test('estate-old/ with contents nobody read stops its store when they matter', () => {
  const { input, now } = withOldFolder(() => 'same');
  const read = input.fingerprints.filter((f) => !(f.stamp < compact(START + 10 * DAY)));
  const s = seriesPlan({ ...input, fingerprints: read }, now, 'r2/game-covers');
  assert.match(s.drive.blocked, /contents not known/);
  assert.deepEqual([s.drive.drop, s.cloudflare.drop, s.outbox.drop], [[], [], []]);
});

test('the command writes one new report, and refuses everything doubtful', () => {
  // Left behind on purpose: no file of this feature removes anything, tests included.
  const dir = mkdtempSync(join(tmpdir(), 'retention-'));
  const script = fileURLToPath(new URL('../plan-backup-retention.mjs', import.meta.url));
  const p = (name) => join(dir, name);
  writeFileSync(p('cf.txt'), toText(cloudflare));
  writeFileSync(p('dr.txt'), toText(drive));
  writeFileSync(p('ob.txt'), toTimed(outbox));
  writeFileSync(p('fp.txt'), toPrints(fingerprints));
  writeFileSync(p('empty.txt'), '');
  writeFileSync(p('short.txt'), toText(drive.filter((f) => !f.path.startsWith('shelf/'))));
  const base = {
    cloudflare: p('cf.txt'), drive: p('dr.txt'), outbox: p('ob.txt'), verified: p('ob.txt'), fingerprints: p('fp.txt'), taken: '2026-01-01T00:00:00Z', out: p('report.md'),
  };
  const run = (change = {}, extra = []) => {
    const flags = Object.entries({ ...base, ...change }).filter(([, v]) => v !== null).flatMap(([k, v]) => [`--${k}`, v]);
    return spawnSync(process.execPath, [script, ...flags, ...extra], { encoding: 'utf8' });
  };
  for (const [change, why, extra] of [
    [{ drive: p('nothing.txt') }, /drive: cannot read the file/],
    [{ cloudflare: p('empty.txt') }, /cloudflare: the file is empty/],
    [{ outbox: p('empty.txt') }, /outbox: the file is empty/],
    [{ verified: p('empty.txt') }, /verified: the file is empty/],
    [{ verified: null }, /--verified is missing/],
    [{ fingerprints: null }, /--fingerprints is missing/],
    [{ fingerprints: p('nothing.txt') }, /fingerprints: cannot read the file/],
    [{ fingerprints: p('empty.txt') }, /fingerprints: the file is empty/],
    [{ fingerprints: p('cf.txt') }, /fingerprints: line 1 is not/],
    [{ drive: p('short.txt') }, /drive: nothing listed for shelf/],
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
      "import { OLD_ROOT, OUT_OF_SCOPE, Refusal, checkPlaces, parseFingerprints, parseListing, parseTimedListing, planPlaces } from './lib/backup-retention.mjs';",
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
