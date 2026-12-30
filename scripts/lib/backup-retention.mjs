/**
 * "Keep two" — the PLANNING half of the backup retention rule. Pure functions:
 * listings in, a plan out. Nothing here can reach a bucket, a drive or a disk,
 * and no caller may act on a plan before the owner has approved its list.
 *
 * NOT interchangeable with `planRetention()` in `backup-keys.mjs`. That one is
 * the live "newest 8 generations" rule and three callers depend on it. This one
 * keeps different counts per kind, looks at contents, age and size, and covers
 * Google Drive as well as Cloudflare.
 *
 * A REVISION is a different content, not a different name. Of versions with the
 * same fingerprint, the newest archive stands for the revision. Two rules:
 *   rare   the 2 newest revisions
 *   daily  the 2 newest revisions + the newest version aged 7 days or more +
 *          the oldest version still under 7 days, which is ageing towards that
 *          slot
 * While a series has only one content, its oldest archive takes the second
 * place, until a real change comes.
 *
 * Why daily needs the ageing copy: with only "2 newest + 1 aged", a store that
 * changes every night never lets a version reach 7 days. With it the choice is
 * stable: the ageing copy stays the oldest young version until it is aged, and
 * an aged copy only ever gives way to another aged one.
 *
 * The two older slots go by STAMP, whatever the contents. So a database that
 * does not change for weeks still has a version 7 to 13 days old, a copy of
 * the same content, and the slot is filled when changes start again.
 *
 * When in doubt a name is KEPT and reported. A version whose contents matter
 * and are not known stops its whole series; names never stand in for contents.
 */

const DAY_MS = 86_400_000;
const AGED_MS = 7 * DAY_MS;
/** `backup.yml` splits with `split -b 200m`. */
export const PART_BYTES = 209_715_200;
/** Where the uploader puts Cloudflare's `estate-backups` on Drive. */
export const MIRROR_ROOT = 'estate/estate-backups/';

/** Words a fingerprint file may hold instead of a fingerprint. */
const NO_CONTENTS = new Set(['unreadable', 'no-manifest']);

/** A listing that must not be planned from. Never answered with an empty plan. */
export class Refusal extends Error {}

// ── Stamps ──────────────────────────────────────────────────────────────────

/** Phoenix is UTC-7 all year, so names without a Z need no time zone table. */
const PHOENIX = '-07:00';
const STAMP_FORMATS = {
  // 20260815T191234Z
  'utc-compact': [/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, 'Z'],
  // 2026-12-01T10-00-00Z
  'utc-dashed': [/^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})Z$/, 'Z'],
  // 2026-12-29T021500
  'local-seconds': [/^(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})(\d{2})$/, PHOENIX],
  // 2026-12-08T1924
  'local-minutes': [/^(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})$/, PHOENIX],
};

/** The moment a stamp names, in ms, or null when it is not a real one. */
export function parseStamp(text, format) {
  const [regex, zone] = STAMP_FORMATS[format];
  const m = text.match(regex);
  if (!m) return null;
  const [, y, mo, d, h, mi, s = '00'] = m;
  const wall = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
  const asUtc = Date.parse(`${wall}Z`);
  // 02-30 or 24:00 would roll over to another moment: compare the round trip.
  if (Number.isNaN(asUtc) || new Date(asUtc).toISOString().slice(0, 19) !== wall) return null;
  return Date.parse(wall + zone);
}

// ── The allowlist ───────────────────────────────────────────────────────────

/** A store `backup.yml` writes to Cloudflare; the uploader mirrors it to Drive. */
function estateStore(store, kind, ext) {
  const tail = `${store}/(?<stamp>[^/]+?)\\.${ext}(?:\\.part-(?<part>[a-z]{2}))?$`;
  return {
    id: store,
    kind,
    format: 'utc-compact',
    places: { cloudflare: new RegExp(`^${tail}`), drive: new RegExp(`^${MIRROR_ROOT}${tail}`) },
  };
}

/** A series that a homelab job puts on Drive only. */
function driveOnly(id, kind, format, regex) {
  return { id, kind, format, places: { drive: regex } };
}

/**
 * Every series the rule may touch. `kind` is the one setting per series:
 * 'daily' instead of 'rare' moves it from 2 versions to 4. Matched by regex on the full path, never by
 * folder: `vgc/` holds one series and two archives that stay as they are.
 * The first fourteen are pinned to `backup.yml`'s store list by a test.
 */
export const SERIES = [
  estateStore('d1/library-catalog', 'daily', 'sql'),
  estateStore('d1/library-catalog-2nd', 'daily', 'sql'),
  estateStore('d1/library-catalog-3rd', 'daily', 'sql'),
  estateStore('d1/board-game-catalog', 'daily', 'sql'),
  estateStore('d1/board-game-catalog-2nd', 'daily', 'sql'),
  estateStore('d1/index_catalog', 'daily', 'sql'),
  estateStore('d1/estate_auth', 'daily', 'sql'),
  estateStore('firestore/audiobook-catalog', 'daily', 'tar\\.gz'),
  estateStore('r2/library-covers', 'rare', 'tar\\.gz'),
  estateStore('r2/audiobook-covers', 'rare', 'tar\\.gz'),
  estateStore('r2/game-covers', 'rare', 'tar\\.gz'),
  estateStore('r2/library-2nd-covers', 'rare', 'tar\\.gz'),
  estateStore('r2/ebooks-gated', 'rare', 'tar\\.gz'),
  estateStore('r2/estate-docs-gated', 'rare', 'tar\\.gz'),
  driveOnly('shelf', 'daily', 'local-minutes', /^shelf\/(?<stamp>[^/]+?)\.audiobookshelf$/),
  driveOnly('vgc-meta', 'daily', 'local-seconds', /^vgc\/vgc-meta-(?<stamp>[^/]+?)\.tar\.gz$/),
  driveOnly('blackbloc-db', 'daily', 'local-seconds', /^blackbloc\/blackbloc-db-(?<stamp>[^/]+?)\.sqlite3$/),
  driveOnly('blackbloc-guides', 'rare', 'local-seconds', /^blackbloc\/blackbloc-guides-(?<stamp>[^/]+?)\.tar$/),
  driveOnly('bundle audiobook-docs', 'rare', 'local-seconds', /^git-bundles\/audiobook-docs-(?<stamp>[^/]+?)\.bundle$/),
  driveOnly('bundle blackbloc-backup', 'rare', 'local-seconds', /^git-bundles\/blackbloc-backup-(?<stamp>[^/]+?)\.bundle$/),
  driveOnly('bundle homelab', 'rare', 'local-seconds', /^git-bundles\/homelab-(?<stamp>[^/]+?)\.bundle$/),
];

/** Kept whatever their age. Looked at before SERIES, so these always win. */
export const OUT_OF_SCOPE = [
  { id: 'docs/*', regex: /^(?:estate\/estate-backups\/)?docs\//, why: 'history since 2026-12-01; nothing refills these stores' },
  { id: 'estate-audio', regex: /^estate-audio\//, why: 'the audiobook library, not versions' },
  { id: 'training-data', regex: /^training-data\//, why: 'one file per book, not versions' },
  { id: 'Skyfi-Archives', regex: /^Skyfi-Archives\//, why: 'long-term archives' },
  { id: 'vgc-eliza', regex: /^vgc\/vgc-eliza-/, why: 'single version, left as is' },
  { id: 'vgc-oracle', regex: /^vgc\/vgc-oracle-/, why: 'single version, left as is' },
  { id: 'wowui', regex: /^wowui\//, why: 'its own job keeps one copy' },
  { id: 'homeassistant-latest', regex: /^homeassistant-latest\//, why: 'its own job keeps one copy' },
  { id: 'homeassistant', regex: /^homeassistant\//, why: 'single version, left as is' },
  { id: 'unifi', regex: /^unifi\//, why: 'left as is' },
  { id: 'proxmox', regex: /^proxmox\//, why: 'left as is' },
  { id: 'audiobooks', regex: /^audiobooks\//, why: 'left as is' },
  { id: 'homelab-docs', regex: /^homelab-docs\//, why: 'single version, left as is' },
  { id: 'estate-old', regex: /^estate-old\//, why: 'not decided yet: a question of its own', undecided: true },
];

/** What a path is in one place: a series, out of scope, or not in the list. */
export function classify(place, path) {
  const scope = OUT_OF_SCOPE.find((g) => g.regex.test(path));
  if (scope) return { type: 'out-of-scope', group: scope };
  for (const series of SERIES) {
    const m = series.places[place] && path.match(series.places[place]);
    if (m) return { type: 'series', series, stamp: m.groups.stamp, part: m.groups.part ?? null };
  }
  return { type: 'not-in-list' };
}

// ── Versions ────────────────────────────────────────────────────────────────

/**
 * Group one place's files into versions per series. A split archive
 * (`.part-aa`, `.part-ab`, …) is ONE version.
 */
export function sortFiles(place, files) {
  const versions = new Map(SERIES.filter((s) => s.places[place]).map((s) => [s.id, new Map()]));
  const outOfScope = new Map(OUT_OF_SCOPE.map((g) => [g.id, []]));
  const notInList = [];
  const badStamp = [];
  for (const file of files) {
    const c = classify(place, file.path);
    if (c.type === 'out-of-scope') outOfScope.get(c.group.id).push(file);
    else if (c.type === 'not-in-list') notInList.push(file);
    else {
      const time = parseStamp(c.stamp, c.series.format);
      if (time === null) {
        badStamp.push({ ...file, series: c.series.id });
        continue;
      }
      const id = c.part ? file.path.slice(0, -`.part-${c.part}`.length) : file.path;
      const group = versions.get(c.series.id);
      if (!group.has(id)) group.set(id, { id, stamp: c.stamp, time, size: 0, files: [] });
      const v = group.get(id);
      v.files.push({ ...file, part: c.part });
      v.size += file.size;
    }
  }
  return {
    series: new Map([...versions].map(([id, group]) => [id, [...group.values()]])),
    outOfScope,
    notInList,
    badStamp,
  };
}

/** What is visibly wrong with a version, or null. Same tests as the uploader's `judge()`. */
export function flawOf(version) {
  const files = [...version.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (new Set(files.map((f) => f.path)).size !== files.length) return 'the same name is stored twice';
  if (files.some((f) => f.size === 0)) return 'empty';
  const parts = files.filter((f) => f.part);
  if (parts.length === 0) return null;
  if (parts.length !== files.length) return 'mixes whole and split files';
  if (parts.length < 2) return 'incomplete split (1 part)';
  for (const [i, f] of parts.entries()) {
    const expected = String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26));
    if (f.part !== expected) return `incomplete split (part-${expected} is missing)`;
    const last = i === parts.length - 1;
    if (!last && f.size !== PART_BYTES) return `incomplete split (part-${f.part} is not ${PART_BYTES} bytes)`;
    // The last part is the remainder: a full-sized one means another should follow.
    if (last && f.size >= PART_BYTES) return `incomplete split (no part after the full-sized part-${f.part})`;
  }
  return null;
}

// ── The rule ────────────────────────────────────────────────────────────────

/**
 * The newest archive of each of the last two contents, from a list sorted
 * newest first. Everything down to the second content must be known; what is
 * older may be unread. "Only one content" is a claim about ALL of them.
 */
function lastTwoRevisions(versions) {
  const [first] = versions;
  for (const v of versions) {
    if (!v.contents) return { unknown: v };
    if (v.contents !== first.contents) return { first, second: v };
  }
  return { first, oldest: versions.at(-1) };
}

/**
 * @param {'rare'|'daily'} kind
 * @param {{ageing?: boolean}} [settings] `ageing: false` turns the two older
 *   slots of a daily series off, which leaves just the 2 newest revisions.
 */
export function ruleFor(kind, { ageing = true } = {}) {
  if (kind !== 'rare' && kind !== 'daily') throw new Error(`ruleFor: unknown kind ${kind}`);
  return { newest: 2, olderSlots: kind === 'daily' && ageing };
}

/**
 * Which versions of ONE series in ONE place stay, and which would go. Each
 * version carries `contents`, its fingerprint, or `unknown`, why it has none.
 *
 * `pinned` holds ids that must stay (Cloudflare keeps them, so the uploader
 * would copy them back). Pinned versions fill the older slots first, so Drive
 * settles on Cloudflare's choice instead of keeping its own beside it.
 *
 * Guards: `blocked` is set and `drop` is empty when
 *   - a version the choice depends on has no known contents;
 *   - the newest version is flawed, or a name is stored twice;
 *   - the newest is under half the size of the sound version before it;
 *   - a kept version is under half the size of an OLDER one that would go. The
 *     line above alone is quiet on the second damaged night in a row, which is
 *     when the last good versions would go.
 *
 * A flawed version that is not the newest fills no slot, is kept and reported:
 * counting it would leave one good copy where the rule promises two.
 *
 * @returns {{keep: object[], drop: object[], blocked: string|null}}
 */
export function planSeries(versions, rule, now, { pinned = new Set() } = {}) {
  if (!Number.isFinite(now)) throw new Error('planSeries: now must be a time in ms');
  if (rule?.newest !== 2) throw new Error('planSeries: this rule keeps the 2 newest revisions, no other number');
  const all = [...versions].sort((a, b) => b.time - a.time || (a.id < b.id ? 1 : -1));
  const reasons = new Map();
  const usable = [];
  for (const v of all) {
    const flaw = flawOf(v);
    // One day of slack: a stamp may be in another zone than its format says.
    if (v.time > now + DAY_MS) reasons.set(v, 'stamp is in the future: kept, fills no slot');
    else if (flaw) reasons.set(v, `damaged, ${flaw}: kept, fills no slot`);
    else usable.push(v);
  }

  const blockedBy = (why) => ({
    keep: all.map((v) => ({ ...v, reason: reasons.get(v) ?? 'nothing goes in this series' })),
    drop: [],
    blocked: why,
  });
  const twice = all.find((v) => flawOf(v) === 'the same name is stored twice');
  if (twice) return blockedBy(`${twice.id}: the same name is stored twice`);
  const newest = all.find((v) => v.time <= now + DAY_MS);
  if (newest && flawOf(newest)) return blockedBy(`the newest version is damaged (${flawOf(newest)}): ${newest.id}`);
  if (usable.length > 1 && usable[0].size * 2 < usable[1].size) {
    return blockedBy(`the newest version is under half the size of the one before it: ${usable[0].id}`);
  }

  const { first, second, oldest, unknown } = lastTwoRevisions(usable);
  if (unknown) return blockedBy(`contents not known (${unknown.unknown ?? 'not read'}): ${unknown.id}`);
  if (oldest) reasons.set(oldest, 'oldest: all versions here hold the same contents');
  if (second) reasons.set(second, 'newest copy of the contents before that');
  if (first) reasons.set(first, 'newest');
  if (rule.olderSlots) {
    const rest = usable.filter((v) => !reasons.has(v));
    const aged = rest.filter((v) => now - v.time >= AGED_MS);
    const young = rest.filter((v) => now - v.time < AGED_MS).reverse(); // oldest first
    const pick = (list) => list.find((v) => pinned.has(v.id)) ?? list[0];
    if (aged.length) reasons.set(pick(aged), 'aged (7 days or more)');
    // Without an aged one the oldest has to stay, whatever Cloudflare chose.
    if (young.length) reasons.set(aged.length ? pick(young) : young[0], 'ageing candidate');
  }
  for (const v of usable) if (pinned.has(v.id) && !reasons.has(v)) reasons.set(v, 'Cloudflare keeps it');

  const keep = all.filter((v) => reasons.has(v)).map((v) => ({ ...v, reason: reasons.get(v) }));
  const drop = all.filter((v) => !reasons.has(v));
  for (const k of usable.filter((v) => reasons.has(v))) {
    const bigger = drop.find((d) => d.time < k.time && k.size * 2 < d.size);
    if (bigger) return blockedBy(`${k.id} would stay but is under half the size of ${bigger.id}, which would go`);
  }
  return { keep, drop, blocked: null };
}

/** One line of the outbox listing or the verified list. Only the FULL line counts. */
const lineOf = (f) => `${f.path}|${f.size}|${f.time}`;

/**
 * Give every version of every place its contents. A fingerprint is read in one
 * place. It counts for the same name elsewhere only if all files have the same
 * size there, and from the outbox only if the verified list has them. Anything
 * odd about a name (unreadable once, two places that differ) makes it unknown.
 */
function joinContents(places, fingerprints, verified) {
  const root = { cloudflare: MIRROR_ROOT, drive: '', outbox: '' };
  const shape = (place, v) => v.files.map((f) => `${root[place]}${f.path}|${f.size}`).sort().join('\n');
  const at = (place, series, stamp) => places[place].series.get(series)?.find((v) => v.stamp === stamp);
  const read = new Map();
  for (const f of fingerprints) {
    const key = `${f.series}|${f.stamp}`;
    read.set(key, [...(read.get(key) ?? []), f]);
  }
  for (const place of ['cloudflare', 'drive']) {
    for (const [series, versions] of places[place].series) {
      for (const v of versions) {
        const entries = read.get(`${series}|${v.stamp}`) ?? [];
        const bad = entries.find((e) => NO_CONTENTS.has(e.contents));
        const counts = entries.filter((e) => {
          if (e.place === place) return true;
          const other = at(e.place, series, v.stamp);
          if (!other || shape(e.place, other) !== shape(place, v)) return false;
          return e.place !== 'outbox' || other.files.every((f) => verified.has(lineOf(f)));
        });
        v.contents = null;
        if (entries.length === 0) v.unknown = 'not read';
        else if (bad) v.unknown = `${bad.contents} in ${bad.place}`;
        else if (new Set(entries.map((e) => e.contents)).size > 1) v.unknown = 'two places hold different contents under this name';
        else if (counts.length === 0) v.unknown = `read in ${entries[0].place} only, and that file is not proven to be the same`;
        else v.contents = counts[0].contents;
      }
    }
  }
}

/**
 * The whole plan for the three places.
 *
 * How Drive and Cloudflare stay consistent. The uploader copies every name in
 * Cloudflare to Drive and never the other way, so for the mirrored series:
 *   1. Cloudflare is planned first, on its own versions only.
 *   2. Every name it keeps is pinned on Drive. Drive can hold more than
 *      Cloudflare, never less of what Cloudflare still has.
 *   3. Drive then runs the same rule on what is really THERE. If last night's
 *      copy has not arrived, Drive's own two newest revisions stay; if
 *      Cloudflare has no aged version, Drive keeps its own. An aged version on
 *      Drive is replaced only by another aged one, so once Drive has one it
 *      always has one.
 *   4. No plan for one place (nothing listed on Cloudflare, or a guard fired)
 *      means no drops in the other either.
 * A Drive drop that Cloudflare still holds TODAY is marked `cloudflareFirst`:
 * it stays gone only after Cloudflare's copy is gone.
 *
 * The outbox can undo a Drive drop too: the uploader's daily check stores the
 * file again. So its copy goes first (`outboxFirst`), and only when the
 * verified list has that exact line. If it cannot go, the Drive copy stays.
 * Outbox copies of versions that Drive keeps are left alone.
 */
export function planPlaces({ cloudflare, drive, outbox, verified, fingerprints }, now, settings) {
  const cf = sortFiles('cloudflare', cloudflare);
  const dr = sortFiles('drive', drive);
  const ob = sortFiles('drive', outbox); // same names as on Drive
  const proven = new Set(verified.map(lineOf));
  const inOutbox = new Map(outbox.map((f) => [f.path, f]));
  joinContents({ cloudflare: cf, drive: dr, outbox: ob }, fingerprints, proven);

  const nothingGoes = (plan, why) => {
    if (plan.blocked) return plan;
    const keep = [...plan.keep, ...plan.drop.map((v) => ({ ...v, reason: 'nothing goes in this series' }))];
    return { keep: keep.sort((a, b) => b.time - a.time), drop: [], blocked: why };
  };

  const series = SERIES.map(({ id, kind, places }) => {
    const rule = ruleFor(kind, settings);
    const driveVersions = dr.series.get(id);
    const cfVersions = places.cloudflare ? cf.series.get(id) : [];
    let cfPlan = places.cloudflare ? planSeries(cfVersions, rule, now) : null;
    const pinned = new Set((cfPlan?.keep ?? []).map((v) => MIRROR_ROOT + v.id));
    let drivePlan = planSeries(driveVersions, rule, now, { pinned });
    if (cfPlan) {
      const stop =
        cfVersions.length === 0 ? 'Cloudflare lists no version of it'
        : cfPlan.blocked ? `Cloudflare's plan is blocked: ${cfPlan.blocked}`
        : null;
      if (drivePlan.blocked) cfPlan = nothingGoes(cfPlan, `Drive's plan is blocked: ${drivePlan.blocked}`);
      if (stop) drivePlan = nothingGoes(drivePlan, stop);
    }
    const held = new Set(cfVersions.map((v) => MIRROR_ROOT + v.id));
    const onDrive = new Set(driveVersions.map((v) => v.id));
    const { plan, copies } = withOutbox(drivePlan, ob.series.get(id));
    plan.drop = plan.drop.map((v) => ({ ...v, cloudflareFirst: held.has(v.id) }));
    return {
      id,
      kind,
      cloudflare: cfPlan,
      drive: plan,
      outbox: copies,
      notOnDriveYet: [...pinned].filter((name) => !onDrive.has(name)),
    };
  });

  /** Take the outbox into account: hold back Drive drops, and sort its own copies. */
  function withOutbox(plan, outboxVersions) {
    const keep = [...plan.keep];
    const drop = [];
    for (const v of plan.drop) {
      const copies = v.files.map((f) => inOutbox.get(f.path)).filter(Boolean);
      const sizes = new Map(v.files.map((f) => [f.path, f.size]));
      if (copies.every((f) => proven.has(lineOf(f)) && f.size === sizes.get(f.path))) drop.push({ ...v, outboxFirst: copies });
      else keep.push({ ...v, reason: 'its outbox copy cannot go: no such line in the verified list' });
    }
    keep.sort((a, b) => b.time - a.time);
    const going = new Set(drop.flatMap((v) => v.outboxFirst.map((f) => f.path)));
    const stays = new Set(keep.flatMap((v) => v.files.map((f) => f.path)));
    const files = outboxVersions.flatMap((v) => v.files);
    const why = (f) =>
      !stays.has(f.path) ? 'Drive does not list it'
      : !proven.has(lineOf(f)) ? 'no such line in the verified list'
      : 'Drive keeps this version';
    return {
      plan: { ...plan, keep, drop },
      copies: {
        drop: files.filter((f) => going.has(f.path)),
        keep: files.filter((f) => !going.has(f.path)).map((f) => ({ ...f, reason: why(f) })),
      },
    };
  }
  return { series, cloudflare: cf, drive: dr, outbox: ob };
}

// ── Listings ────────────────────────────────────────────────────────────────

/** The lines of a file, or a refusal: never less than was there. */
function linesOf(text, name, minimum) {
  if (!Number.isInteger(minimum) || minimum < 1) throw new Refusal(`${name}: the minimum must be a whole number of 1 or more`);
  if (typeof text !== 'string' || text.trim() === '') throw new Refusal(`${name}: the file is empty`);
  if (!text.endsWith('\n')) throw new Refusal(`${name}: the last line is cut off`);
  const lines = text.slice(0, -1).split('\n').map((l) => l.replace(/\r$/, ''));
  if (lines.length < minimum) throw new Refusal(`${name}: only ${lines.length} lines, expected at least ${minimum}`);
  return lines;
}

/**
 * Read a `size|path` listing. Refuses instead of returning less than was
 * there: a short Cloudflare listing would un-pin names Drive has to keep.
 */
export function parseListing(text, name, minimum) {
  return linesOf(text, name, minimum).map((line, i) => {
    const m = line.match(/^(\d+)\|([^\r]+)$/);
    if (!m) throw new Refusal(`${name}: line ${i + 1} is not "size|path"`);
    return { size: Number(m[1]), path: m[2] };
  });
}

/** Read a `path|size|time` list: the outbox, and what is verified of it. */
export function parseTimedListing(text, name, minimum) {
  return linesOf(text, name, minimum).map((line, i) => {
    const m = line.match(/^([^\r]+)\|(\d+)\|(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})$/);
    if (!m) throw new Refusal(`${name}: line ${i + 1} is not "path|size|time"`);
    return { path: m[1], size: Number(m[2]), time: m[3] };
  });
}

/**
 * Read the `series|stamp|place|fingerprint` file. A fingerprint is a SHA-256,
 * or a word that says why there is none. Every line must name a version that
 * place really lists: a file made from other listings is refused.
 */
export function parseFingerprints(text, { cloudflare, drive, outbox }) {
  const listed = {
    cloudflare: sortFiles('cloudflare', cloudflare).series,
    drive: sortFiles('drive', drive).series,
    outbox: sortFiles('drive', outbox).series,
  };
  const seen = new Set();
  return linesOf(text, 'fingerprints', 1).map((line, i) => {
    const [series, stamp, place, contents, ...more] = line.split('|');
    const where = `fingerprints: line ${i + 1}`;
    if (more.length || !(/^[0-9a-f]{64}$/.test(contents ?? '') || NO_CONTENTS.has(contents))) {
      throw new Refusal(`${where} is not "series|stamp|place|fingerprint"`);
    }
    if (!Object.hasOwn(listed, place)) throw new Refusal(`${where}: unknown place ${place}`);
    if (!SERIES.some((s) => s.id === series)) throw new Refusal(`${where}: unknown series ${series}`);
    if (!listed[place].get(series)?.some((v) => v.stamp === stamp)) throw new Refusal(`${where}: ${place} lists no ${series} ${stamp}`);
    const key = `${series}|${stamp}|${place}`;
    if (seen.has(key)) throw new Refusal(`${where}: ${key} is given twice`);
    seen.add(key);
    return { series, stamp, place, contents };
  });
}

/** Catch listings given in the wrong order: each place has its own shape. */
export function checkPlaces({ cloudflare, drive, outbox, verified }) {
  const mirrored = (f) => f.path.startsWith(MIRROR_ROOT);
  const bare = (f) => f.path.startsWith('d1/');
  if (!cloudflare.some(bare) || cloudflare.some(mirrored)) throw new Refusal('cloudflare: this does not look like a listing of the backup bucket');
  if (!drive.some(mirrored) || drive.some(bare)) throw new Refusal(`drive: this does not look like a listing of Drive (no ${MIRROR_ROOT})`);
  for (const [name, list] of Object.entries({ outbox, verified })) {
    if (list.some(mirrored) || list.some(bare)) throw new Refusal(`${name}: this looks like a listing of another place`);
  }
}
