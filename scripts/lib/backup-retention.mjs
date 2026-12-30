/**
 * "Keep two" — the PLANNING half of the backup retention rule. Pure functions:
 * listings in, a plan out. Nothing here can reach a bucket, a drive or a disk,
 * and no caller may act on a plan before the owner has approved its list.
 *
 * NOT interchangeable with `planRetention()` in `backup-keys.mjs`. That one is
 * the live "newest 8 generations" rule and three callers depend on it. This one
 * keeps different counts per kind, looks at age and size, and covers Google
 * Drive as well as Cloudflare.
 *
 * Two rules decide everything:
 *   rare   the 2 newest versions
 *   daily  the 2 newest + the newest one aged 7 days or more + the oldest one
 *          still under 7 days, which is ageing towards that slot
 *
 * Why daily needs the ageing copy: with only "2 newest + 1 aged", a store that
 * changes every night never lets a version reach 7 days. With it the choice is
 * stable: the ageing copy stays the oldest young version until it is aged, and
 * an aged copy only ever gives way to another aged one.
 *
 * When in doubt a name is KEPT and reported. Versions are judged by name, size
 * and count only; nobody has looked inside them.
 */

const DAY_MS = 86_400_000;
const AGED_MS = 7 * DAY_MS;
/** `backup.yml` splits with `split -b 200m`. */
export const PART_BYTES = 209_715_200;
/** Where the uploader puts Cloudflare's `estate-backups` on Drive. */
export const MIRROR_ROOT = 'estate/estate-backups/';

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
 * Every series the rule may touch. Matched by regex on the full path, never by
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
      if (!group.has(id)) group.set(id, { id, time, size: 0, files: [] });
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
 * @param {'rare'|'daily'} kind
 * @param {{ageing?: boolean}} [settings] `ageing: false` turns the two older
 *   slots of a daily series off, which leaves just the 2 newest.
 */
export function ruleFor(kind, { ageing = true } = {}) {
  if (kind !== 'rare' && kind !== 'daily') throw new Error(`ruleFor: unknown kind ${kind}`);
  return { newest: 2, olderSlots: kind === 'daily' && ageing };
}

/**
 * Which versions of ONE series in ONE place stay, and which would go.
 *
 * `pinned` holds ids that must stay (Cloudflare keeps them, so the uploader
 * would copy them back). Pinned versions fill the older slots first, so Drive
 * settles on Cloudflare's choice instead of keeping its own beside it.
 *
 * Damage guard: `blocked` is set and `drop` is empty when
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
  if (rule?.newest !== 2) throw new Error('planSeries: this rule keeps the 2 newest versions, no other number');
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

  ['newest', 'second newest'].forEach((reason, i) => usable[i] && reasons.set(usable[i], reason));
  if (rule.olderSlots) {
    const rest = usable.slice(rule.newest);
    const aged = rest.filter((v) => now - v.time >= AGED_MS);
    const young = rest.filter((v) => now - v.time < AGED_MS).reverse(); // oldest first
    const pick = (list) => list.find((v) => pinned.has(v.id)) ?? list[0];
    if (aged.length) reasons.set(pick(aged), 'aged (7 days or more)');
    if (young.length) reasons.set(pick(young), 'ageing candidate');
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

/**
 * The whole plan for both places.
 *
 * How Drive and Cloudflare stay consistent. The uploader copies every name in
 * Cloudflare to Drive and never the other way, so for the mirrored series:
 *   1. Cloudflare is planned first, on its own versions only.
 *   2. Every name it keeps is pinned on Drive. Drive can hold more than
 *      Cloudflare, never less of what Cloudflare still has.
 *   3. Drive then runs the same rule on what is really THERE. If last night's
 *      copy has not arrived, Drive's own two newest stay; if Cloudflare has no
 *      aged version, Drive keeps its own. An aged version on Drive is replaced
 *      only by another aged one, so once Drive has one it always has one.
 *   4. No plan for Cloudflare (nothing listed, or its guard fired) means no
 *      drops on Drive in that series.
 * A Drive drop that Cloudflare still holds TODAY is marked `cloudflareFirst`:
 * it stays gone only after Cloudflare's copy is gone.
 *
 * `wouldComeBack` marks a Drive drop whose file is still in the outbox: the
 * uploader's daily check stores it again.
 */
export function planPlaces({ cloudflare, drive, outbox }, now, settings) {
  const cf = sortFiles('cloudflare', cloudflare);
  const dr = sortFiles('drive', drive);
  const inOutbox = new Set(outbox.map((f) => f.path));
  const series = SERIES.map(({ id, kind, places }) => {
    const rule = ruleFor(kind, settings);
    const driveVersions = dr.series.get(id);
    if (!places.cloudflare) {
      return { id, kind, cloudflare: null, drive: mark(planSeries(driveVersions, rule, now)), notOnDriveYet: [] };
    }
    const cfVersions = cf.series.get(id);
    const cfPlan = planSeries(cfVersions, rule, now);
    const pinned = new Set(cfPlan.keep.map((v) => MIRROR_ROOT + v.id));
    let drivePlan = planSeries(driveVersions, rule, now, { pinned });
    const stop =
      cfVersions.length === 0 ? 'Cloudflare lists no version of it'
      : cfPlan.blocked ? `Cloudflare's plan is blocked: ${cfPlan.blocked}`
      : null;
    if (stop && !drivePlan.blocked) {
      const keep = [...drivePlan.keep, ...drivePlan.drop.map((v) => ({ ...v, reason: 'nothing goes in this series' }))];
      drivePlan = { keep: keep.sort((a, b) => b.time - a.time), drop: [], blocked: stop };
    }
    const held = new Set(cfVersions.map((v) => MIRROR_ROOT + v.id));
    const onDrive = new Set(driveVersions.map((v) => v.id));
    return {
      id,
      kind,
      cloudflare: cfPlan,
      drive: mark(drivePlan, held),
      notOnDriveYet: [...pinned].filter((name) => !onDrive.has(name)),
    };
  });

  function mark(plan, held = new Set()) {
    const drop = plan.drop.map((v) => ({
      ...v,
      wouldComeBack: v.files.filter((f) => inOutbox.has(f.path)),
      cloudflareFirst: held.has(v.id),
    }));
    return { ...plan, drop };
  }
  return { series, cloudflare: cf, drive: dr };
}

// ── Listings ────────────────────────────────────────────────────────────────

/**
 * Read a `size|path` listing. Refuses instead of returning less than was
 * there: a short Cloudflare listing would un-pin names Drive has to keep.
 */
export function parseListing(text, name, minimum) {
  if (!Number.isInteger(minimum) || minimum < 1) throw new Refusal(`${name}: the minimum must be a whole number of 1 or more`);
  if (typeof text !== 'string' || text.trim() === '') throw new Refusal(`${name}: the listing is empty`);
  if (!text.endsWith('\n')) throw new Refusal(`${name}: the last line is cut off`);
  const files = text.slice(0, -1).split('\n').map((raw, i) => {
    const m = raw.match(/^(\d+)\|([^\r]+)\r?$/);
    if (!m) throw new Refusal(`${name}: line ${i + 1} is not "size|path"`);
    return { size: Number(m[1]), path: m[2] };
  });
  if (files.length < minimum) throw new Refusal(`${name}: only ${files.length} files, expected at least ${minimum}`);
  return files;
}

/** Catch listings given in the wrong order: each place has its own shape. */
export function checkPlaces({ cloudflare, drive, outbox }) {
  const mirrored = (f) => f.path.startsWith(MIRROR_ROOT);
  const bare = (f) => f.path.startsWith('d1/');
  if (!cloudflare.some(bare) || cloudflare.some(mirrored)) throw new Refusal('cloudflare: this does not look like a listing of the backup bucket');
  if (!drive.some(mirrored) || drive.some(bare)) throw new Refusal(`drive: this does not look like a listing of Drive (no ${MIRROR_ROOT})`);
  if (outbox.some(mirrored) || outbox.some(bare)) throw new Refusal('outbox: this looks like a listing of another place');
}
