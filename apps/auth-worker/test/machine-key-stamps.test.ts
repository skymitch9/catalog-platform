/**
 * machine-key-stamps.test.ts — "last used" and the record that decides.
 *
 * The flaw these were written for (2026-12-01): recording a use read the key
 * record, changed it and wrote the WHOLE record back. A revoke or a mint that
 * landed between that read and that write was undone, so a revoked key worked
 * again and nothing said so.
 *
 * ⚠️ DRIVEN THROUGH THE REAL WORKER. `after` runs the real revoke or mint route
 * at an exact point inside a real report, so what is measured is the order of
 * the store's own reads and writes and not a model of it.
 */

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import worker from '../src/index.js';
import { KEY_REGISTRY, checkRegistryAuth, keyById, verifyRegistryKey } from '../src/machine-keys.js';
import { fingerprint, mintToken, sha256Hex, stampUsed, type TokenRecord, type TokenSide } from '../src/shelf-token.js';

const HOUR = 3_600_000;

class FakeKV {
  store = new Map<string, string>();
  reads: string[] = [];
  writes: string[] = [];
  /** Run once: after the read of `key` has its answer, or after its write landed. */
  after: { op: 'get' | 'put'; key: string; skip: number; run: () => Promise<unknown> } | null = null;
  getFails: RegExp | null = null;
  putFails: RegExp | null = null;

  private async hook(op: 'get' | 'put', key: string) {
    if (this.after?.op !== op || this.after.key !== key || this.after.skip-- > 0) return;
    const { run } = this.after;
    this.after = null;
    await run();
  }
  get = async (k: string) => {
    this.reads.push(k);
    if (this.getFails?.test(k)) throw new Error('KV GET failed');
    const was = this.store.get(k) ?? null;
    await this.hook('get', k);
    return was;
  };
  put = async (k: string, v: string) => {
    this.writes.push(`put ${k}`);
    if (this.putFails?.test(k)) throw new Error('KV PUT failed: 429');
    this.store.set(k, v);
    await this.hook('put', k);
  };
  delete = async (k: string) => {
    this.writes.push(`delete ${k}`);
    this.store.delete(k);
  };
}

let kv: FakeKV;
beforeEach(() => {
  kv = new FakeKV();
});

const asKV = () => kv as unknown as KVNamespace;
const devops = { id: 1, email: 'devops@example.com', status: 'approved', is_devops: 1, is_approver: 0 };
const stmt = {
  bind: () => stmt,
  first: async () => devops,
  run: async () => ({ success: true }),
  all: async () => ({ success: true, results: [devops] }),
};
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

async function call(method: string, path: string, body?: object, bearer?: string, env: object = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (bearer !== undefined) headers.authorization = `Bearer ${bearer}`;
  const res = await worker.fetch(
    new Request(`https://auth.example${path}`, { method, headers, body: body && JSON.stringify(body) }) as never,
    {
      DB: { prepare: () => stmt, batch: async () => [] },
      estate_docs: kv,
      RATE_LIMITER: { limit: async () => ({ success: true }) },
      ADMIN_ORIGINS: 'https://heygabi.ai',
      ENVIRONMENT: 'development',
      DEV_EMAIL: 'devops@example.com',
      ...env,
    } as never,
    ctx,
  );
  return { status: res.status, body: (await res.json()) as any };
}

/** The two routes that record a use. `skip` is how many reads of the record come
 *  before the one whose answer the stamp is made from. */
const DOORS = [
  {
    id: 'shelf-parity',
    path: '/api/estate/shelf/parity',
    report: { total: 2, matched: 2, missing: 0, extra: 0, differing: 0, free_kb: 1, used_kb: 1, rc: 0 },
    skip: 0,
    stored: 'shelf:parity:current',
  },
  {
    id: 'claude-usage',
    path: '/api/estate/claude/usage',
    report: { session_pct: 1, weekly_pct: 2, fable_pct: 3, credits_pct: 4 },
    skip: 1,
    stored: 'claude:usage:current',
  },
].map((d) => ({ ...d, def: keyById(d.id)!, kvKey: keyById(d.id)!.kvKey! }));
type Door = (typeof DOORS)[number];
const [SHELF, USAGE] = DOORS as [Door, Door];

const use = (d: Door, bearer: string, env?: object) => call('POST', d.path, d.report, bearer, env);
const mint = async (d: Door, body: object = {}) =>
  (await call('POST', `/api/estate/keys/${d.id}`, body)).body.token as string;
/** The fingerprint the page would show for a slot right now, read off the store
 *  directly so a race hook's read log is not disturbed. */
const fpIn = (d: Door, slot: string): string | undefined => {
  const text = kv.store.get(d.kvKey);
  const rec = text ? (JSON.parse(text) as TokenRecord) : null;
  return slot === 'current' ? rec?.current.fp : slot === 'previous' ? rec?.previous?.fp : undefined;
};
/** A revoke as the page sends it: `current`/`previous` name the key it showed. */
const revoke = (d: Door, slot: string, fingerprint: string | undefined = fpIn(d, slot)) =>
  call('POST', `/api/estate/keys/${d.id}/revoke`, fingerprint === undefined ? { slot } : { slot, fingerprint });
const verdict = async (d: Door, bearer: string) => {
  const r = await checkRegistryAuth(asKV(), d.def, `Bearer ${bearer}`, undefined);
  return r.ok ? r.via : r.cause;
};
const view = async (d: Door) =>
  (await call('GET', '/api/estate/keys')).body.keys.find((k: any) => k.id === d.id);
const raw = (d: Door) => kv.store.get(d.kvKey);

async function side(value: string, prefix: string, extra: Partial<TokenSide> = {}): Promise<TokenSide> {
  return {
    hash: await sha256Hex(value),
    fp: fingerprint(value, prefix),
    created_at: '2026-11-01T00:00:00.000Z',
    created_by: 'minter@example.com',
    last_used_at: null,
    use_count: 0,
    ...extra,
  };
}

/** Pinned here and not imported: renaming it would lose every stamp. */
const entry = async (d: Door, value: string) => `${d.kvKey}:used:${(await sha256Hex(value)).slice(0, 16)}`;

// ── a revoke or a mint between a use's read and its write ───────────────────

type Race = { name: string; by: 'old' | 'new'; act: (d: Door) => Promise<unknown>; old: string; new: string };
const RACES: Race[] = [
  { name: 'revoke all, used with the current key', by: 'new', act: (d) => revoke(d, 'all'), old: 'secret_unset', new: 'secret_unset' },
  { name: 'revoke all, used with the previous key', by: 'old', act: (d) => revoke(d, 'all'), old: 'secret_unset', new: 'secret_unset' },
  { name: 'revoke previous, used with the previous key', by: 'old', act: (d) => revoke(d, 'previous'), old: 'bad_token', new: 'current' },
  { name: 'revoke previous, used with the current key', by: 'new', act: (d) => revoke(d, 'previous'), old: 'bad_token', new: 'current' },
  { name: 'revoke current, used with the current key', by: 'new', act: (d) => revoke(d, 'current'), old: 'current', new: 'bad_token' },
  { name: 'revoke current, used with the previous key', by: 'old', act: (d) => revoke(d, 'current'), old: 'current', new: 'bad_token' },
  { name: 'mint, used with the current key', by: 'new', act: (d) => mint(d), old: 'bad_token', new: 'previous' },
  { name: 'mint, used with the previous key', by: 'old', act: (d) => mint(d), old: 'bad_token', new: 'previous' },
  { name: 'mint with revoke_now, used with the current key', by: 'new', act: (d) => mint(d, { revoke_now: true }), old: 'bad_token', new: 'bad_token' },
];

for (const d of DOORS) {
  for (const race of RACES) {
    test(`⚠️ race, ${d.id}: ${race.name}`, async () => {
      const tokens = { old: await mint(d), new: await mint(d) };
      let decided: string | undefined;
      let acted = false;
      kv.after = {
        op: 'get',
        key: d.kvKey,
        skip: d.skip,
        run: async () => {
          await race.act(d);
          acted = true;
          decided = raw(d);
        },
      };
      const r = await use(d, tokens[race.by]);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.ok(acted, 'the race was never run');
      assert.equal(raw(d), decided, 'the record that decides was written by a use');
      assert.equal(await verdict(d, tokens.old), race.old);
      assert.equal(await verdict(d, tokens.new), race.new);
    });
  }

  test(`⚠️ race, ${d.id}: the ONLY key is revoked (slot current) and stays dead`, async () => {
    const only = await mint(d);
    kv.after = { op: 'get', key: d.kvKey, skip: d.skip, run: () => revoke(d, 'current') };
    assert.equal((await use(d, only)).status, 200);
    assert.equal(raw(d), undefined);
    assert.equal(await verdict(d, only), 'secret_unset');
  });

  test(`⚠️ race, ${d.id}: a place still reading its old copy accepts a revoked key, but puts nothing back`, async () => {
    const only = await mint(d);
    const copy = raw(d)!;
    await revoke(d, 'all');
    const real = kv.get;
    kv.get = async (k: string) => (k === d.kvKey ? copy : real(k));
    assert.equal((await use(d, only)).status, 200); // eventual consistency, honestly
    kv.get = real;
    assert.equal(raw(d), undefined);
    assert.equal(await verdict(d, only), 'secret_unset');
  });
}

test('⚠️ race, stampUsed itself: a record read before a revoke is never written back, whichever slot', async () => {
  for (const slot of ['current', 'previous'] as const) {
    const prev = { ...(await side('b', 'x')), grace_until: new Date(Date.now() + HOUR).toISOString() };
    const rec: TokenRecord = { current: await side('a', 'x'), previous: prev };
    const before = JSON.stringify(rec);
    kv.writes.length = 0;
    await stampUsed(asKV(), rec, new Date().toISOString(), SHELF.kvKey, slot);
    assert.equal(kv.store.has(SHELF.kvKey), false);
    assert.deepEqual(kv.writes, [`put ${await entry(SHELF, slot === 'current' ? 'a' : 'b')}`]);
    assert.equal(JSON.stringify(rec), before, 'the record the caller holds was changed in place');
  }
});

test('a "previous" stamp for a record that has no previous writes nothing', async () => {
  const rec: TokenRecord = { current: await side('a', 'x'), previous: null };
  await stampUsed(asKV(), rec, new Date().toISOString(), SHELF.kvKey, 'previous');
  assert.deepEqual(kv.writes, []);
});

test('⚠️ race, the legacy env secret: accepted, stamps nothing, cannot restore a key revoked mid-request', async () => {
  const minted = await mint(SHELF);
  kv.writes.length = 0;
  kv.after = { op: 'get', key: SHELF.kvKey, skip: 0, run: () => revoke(SHELF, 'all') };
  assert.equal((await use(SHELF, 'legacy-value', { SHELF_PARITY_TOKEN: 'legacy-value' })).status, 200);
  assert.deepEqual(kv.writes, [`delete ${SHELF.kvKey}`, `put ${SHELF.stored}`]);
  assert.equal(await verdict(SHELF, minted), 'secret_unset');
});

// ── nothing but mint and revoke writes a record that decides ────────────────

test('⚠️ no accepted request on any machine door writes any key record', async () => {
  const records = new Set(KEY_REGISTRY.map((k) => k.kvKey).filter(Boolean));
  const doors: [string, string, string, object | undefined][] = [
    ['shelf-parity', 'POST', SHELF.path, SHELF.report],
    ['claude-usage', 'POST', USAGE.path, USAGE.report],
    ['shelf-config', 'GET', '/api/machine/shelf-config', undefined],
    ['drive-directory-read', 'GET', '/api/machine/drive-directory', undefined],
    ['conductor', 'POST', '/api/estate/ops/agent-board', {}],
    ['worker-events', 'POST', '/api/estate/ops/worker-events', { events: [] }],
  ];
  assert.equal(doors.length, records.size);
  for (const [id, method, path, body] of doors) {
    const { token } = (await call('POST', `/api/estate/keys/${id}`, {})).body;
    kv.writes.length = 0;
    const r = await call(method, path, body, token);
    assert.ok(![401, 403, 404].includes(r.status), `${id} was not accepted: ${r.status}`);
    for (const w of kv.writes) assert.ok(!records.has(w.replace(/^\w+ /, '')), `${id} wrote ${w}`);
  }
});

test('reading the keys page writes nothing at all', async () => {
  await use(SHELF, await mint(SHELF));
  kv.writes.length = 0;
  await view(SHELF);
  await call('GET', '/api/estate/shelf/parity/token');
  assert.deepEqual(kv.writes, []);
});

test('⚠️ write volume: one write for the report and one for its stamp, as before', async () => {
  for (const d of DOORS) {
    const token = await mint(d);
    for (let i = 0; i < 3; i++) {
      kv.writes.length = 0;
      await use(d, token);
      assert.deepEqual(kv.writes, [`put ${d.stored}`, `put ${await entry(d, token)}`]);
    }
  }
});

// ── what decides never looks at a stamp ─────────────────────────────────────

const ROTTEN = [
  '',
  'not json',
  'null',
  '[]',
  '"x"',
  '7',
  '{}',
  '{"last_used_at":null,"use_count":1}',
  '{"last_used_at":7,"use_count":1}',
  '{"last_used_at":"yesterday","use_count":1}',
  '{"last_used_at":"2026-99-99T00:00:00.000Z","use_count":1}',
  '{"last_used_at":"2026-11-30","use_count":1}',
  '{"last_used_at":"2026-11-30T00:00:00.000Z"}',
  '{"last_used_at":"2026-11-30T00:00:00.000Z","use_count":"9"}',
  '{"last_used_at":"2026-11-30T00:00:00.000Z","use_count":-1}',
  '{"last_used_at":"2026-11-30T00:00:00.000Z","use_count":1.5}',
];

test('⚠️ a corrupt stamp changes neither which keys work nor what the page shows, and the next use repairs it', async () => {
  for (const d of DOORS) {
    for (const bad of ROTTEN) {
      const token = mintToken(d.def.prefix);
      const inline = { last_used_at: '2026-11-20T00:00:00.000Z', use_count: 4 };
      kv.store.set(d.kvKey, JSON.stringify({ current: await side(token, d.def.prefix!, inline), previous: null }));
      kv.store.set(await entry(d, token), bad);

      assert.equal(await verdict(d, token), 'current', bad);
      assert.equal(await verdict(d, mintToken(d.def.prefix)), 'bad_token', bad);
      const v = await view(d);
      assert.equal(v.corrupt, false, bad);
      assert.equal(v.token.active[0].last_used_at, inline.last_used_at, bad);
      assert.equal(v.token.active[0].use_count, 4, bad);

      assert.equal((await use(d, token)).status, 200, bad);
      const after = (await view(d)).token.active[0];
      assert.ok(after.last_used_at > inline.last_used_at, bad);
      assert.equal(after.use_count, 5, bad);
    }
  }
});

test('⚠️ the checks read the one record and nothing else, so no stamp can reach a verdict', async () => {
  for (const d of DOORS) {
    const token = await mint(d);
    await use(d, token);
    kv.reads.length = 0;
    await checkRegistryAuth(asKV(), d.def, `Bearer ${token}`, undefined);
    await verifyRegistryKey(asKV(), d.def, token, undefined, Date.now());
    assert.deepEqual(kv.reads, [d.kvKey, d.kvKey]);
  }
});

test('⚠️ a stamp entry shaped like a key record authenticates nobody', async () => {
  const token = await mint(USAGE);
  const forged = mintToken(USAGE.def.prefix);
  const shaped = { current: await side(forged, USAGE.def.prefix!), previous: null };
  kv.store.set(await entry(USAGE, token), JSON.stringify(shaped));
  assert.equal(await verdict(USAGE, forged), 'bad_token');
  assert.equal(await verdict(USAGE, token), 'current');
});

test('⚠️ a stamp carrying extra fields adds nothing to what the page is sent', async () => {
  const token = await mint(USAGE);
  const extra = { last_used_at: '2026-11-30T00:00:00.000Z', use_count: 2, hash: 'h'.repeat(64), created_by: 'x', grace_until: '2099' };
  kv.store.set(await entry(USAGE, token), JSON.stringify(extra));
  const [c] = (await view(USAGE)).token.active;
  assert.deepEqual([c.last_used_at, c.use_count, c.valid_until], [extra.last_used_at, 2, null]);
  assert.equal(c.created_by, 'devops@example.com');
});

// ── a stamp that cannot be written or read ──────────────────────────────────

test('a stamp that fails to write, or whose entry cannot be read, never fails the report', async () => {
  for (const d of DOORS) {
    const token = await mint(d);
    for (const how of ['putFails', 'getFails'] as const) {
      kv[how] = /:used:/;
      const before = raw(d);
      assert.equal((await use(d, token)).status, 200, how);
      assert.equal(raw(d), before, how);
      assert.equal(kv.store.has(await entry(d, token)), false, how);
      kv[how] = null;
    }
    assert.equal(await verdict(d, token), 'current');
  }
});

test('⚠️ a stamp that cannot be read never fails the page, a mint or a revoke', async () => {
  await use(SHELF, await mint(SHELF));
  kv.getFails = /:used:/;
  const v = await view(SHELF);
  assert.equal(v.corrupt, false);
  assert.equal(v.token.active.length, 1);
  assert.equal((await call('GET', '/api/estate/shelf/parity/token')).status, 200);
  assert.equal((await call('POST', `/api/estate/keys/${SHELF.id}`, {})).status, 200);
  assert.equal((await revoke(SHELF, 'previous')).status, 200);
  assert.equal((await call('POST', `/api/estate/keys/${SHELF.id}`, {})).status, 200);
  assert.equal((await revoke(SHELF, 'current')).status, 200);
  assert.equal((await call('POST', '/api/estate/shelf/parity/token', {})).status, 200);
});

test('two uses at once: both land, the record is untouched, and one count may be lost', async () => {
  for (const d of DOORS) {
    const token = await mint(d);
    const before = raw(d);
    const rs = await Promise.all([use(d, token), use(d, token)]);
    assert.deepEqual(rs.map((r) => r.status), [200, 200]);
    assert.equal(raw(d), before);
    const [c] = (await view(d)).token.active;
    assert.ok(c.use_count === 1 || c.use_count === 2, String(c.use_count));
    assert.ok(c.last_used_at);
  }
});

// ── records written before this ─────────────────────────────────────────────

test('⚠️ an old-format record keeps working and keeps showing its own last use until a new one exists', async () => {
  for (const d of DOORS) {
    const cur = mintToken(d.def.prefix);
    const old = mintToken(d.def.prefix);
    const rec: TokenRecord = {
      current: await side(cur, d.def.prefix!, { last_used_at: '2026-11-20T10:00:00.000Z', use_count: 7 }),
      previous: {
        ...(await side(old, d.def.prefix!, { last_used_at: '2026-11-19T10:00:00.000Z' })),
        grace_until: new Date(Date.now() + HOUR).toISOString(),
      },
    };
    delete rec.previous!.use_count; // the oldest records have none
    const stored = JSON.stringify(rec);
    kv.store.set(d.kvKey, stored);

    assert.equal(await verdict(d, cur), 'current');
    assert.equal(await verdict(d, old), 'previous');
    let [c, p] = (await view(d)).token.active;
    assert.deepEqual([c.last_used_at, c.use_count], ['2026-11-20T10:00:00.000Z', 7]);
    assert.deepEqual([p.last_used_at, p.use_count], ['2026-11-19T10:00:00.000Z', 0]);

    await use(d, old);
    [c, p] = (await view(d)).token.active;
    assert.deepEqual([c.last_used_at, c.use_count], ['2026-11-20T10:00:00.000Z', 7], 'credited to the wrong key');
    assert.ok(p.last_used_at > '2026-12-01');
    assert.equal(p.use_count, 1);

    await use(d, cur);
    await use(d, cur);
    const v = (await view(d)).token;
    assert.equal(v.active[0].use_count, 9);
    assert.ok(v.active[0].last_used_at > '2026-12-01');
    assert.equal(v.last_used_at, v.active[0].last_used_at, 'the older field must agree with `active`');
    assert.equal(raw(d), stored, 'an old record is never rewritten by a use');
  }
});

test('an entry older than the stamp inside the record does not hide it (a rollback wrote there since)', async () => {
  const token = mintToken(SHELF.def.prefix);
  const inline = { last_used_at: '2026-11-25T00:00:00.000Z', use_count: 3 };
  kv.store.set(SHELF.kvKey, JSON.stringify({ current: await side(token, SHELF.def.prefix!, inline), previous: null }));
  kv.store.set(await entry(SHELF, token), '{"last_used_at":"2026-11-24T00:00:00.000Z","use_count":2}');
  const [c] = (await view(SHELF)).token.active;
  assert.deepEqual([c.last_used_at, c.use_count], ['2026-11-25T00:00:00.000Z', 5]);
});

test('⚠️ the stamp follows its key through a rotation and a promotion, and a new key starts at never', async () => {
  for (const d of DOORS) {
    const first = await mint(d);
    await use(d, first);
    const used = (await view(d)).token.active[0].last_used_at;
    assert.ok(used);
    const rotated = (await call('POST', `/api/estate/keys/${d.id}`, {})).body;
    for (const t of [rotated.token_view, (await view(d)).token]) {
      assert.deepEqual([t.active[0].last_used_at, t.active[0].use_count], [null, 0]);
      assert.deepEqual([t.active[1].last_used_at, t.active[1].use_count], [used, 1]);
    }
    const promoted = (await revoke(d, 'current')).body;
    assert.equal(promoted.promoted_previous, true);
    for (const t of [promoted.token_view, (await view(d)).token]) {
      assert.equal(t.active.length, 1);
      assert.deepEqual([t.active[0].last_used_at, t.active[0].use_count], [used, 1]);
    }
    assert.equal(await verdict(d, first), 'current');
  }
});

test('revoking the previous key leaves the current one its last use in the answer', async () => {
  await mint(SHELF);
  const cur = await mint(SHELF);
  await use(SHELF, cur);
  const { token_view } = (await revoke(SHELF, 'previous')).body;
  assert.equal(token_view.active[0].use_count, 1);
});

test('the shelf’s own two routes show the same last use', async () => {
  const { token } = (await call('POST', '/api/estate/shelf/parity/token', {})).body;
  await use(SHELF, token);
  const used = (await view(SHELF)).token.active[0].last_used_at;
  assert.ok(used);
  assert.equal((await call('GET', '/api/estate/shelf/parity/token')).body.token.last_used_at, used);
  const rotated = (await call('POST', '/api/estate/shelf/parity/token', {})).body;
  assert.equal(rotated.token_view.active[1].last_used_at, used);
});

test('⚠️ a record this version writes can be read by the version before it (a rollback)', async () => {
  for (const d of DOORS) {
    await use(d, await mint(d));
    await mint(d);
    const rec = JSON.parse(raw(d)!) as TokenRecord;
    const fields = ['hash', 'fp', 'created_at', 'created_by', 'last_used_at', 'use_count'];
    assert.deepEqual(Object.keys(rec), ['current', 'previous']);
    assert.deepEqual(Object.keys(rec.current), fields);
    assert.deepEqual(Object.keys(rec.previous!), [...fields, 'grace_until']);
  }
});

// ── what is said about a revoke ─────────────────────────────────────────────

test('⚠️ no answer says a revoke is finished everywhere the moment it returns', async () => {
  for (const slot of ['all', 'current']) {
    await mint(USAGE);
    const { body } = await revoke(USAGE, slot);
    assert.match(body.warning, /about a minute/, slot);
    assert.doesNotMatch(body.warning, /route now/, slot);
  }
});

test('the Drive reader install note no longer claims that a use could undo a revoke', () => {
  const how = keyById('drive-directory-read')!.installHow!;
  assert.doesNotMatch(how, /undo a revoke|write\s+the key record back/);
  assert.match(how, /Last used stays "never"/);
});

// ── a revoke names the key the person saw (A-2, 2026-12-03) ─────────────────
//
// The flaw: revoke was addressed by SLOT. "Revoke current" with a previous key
// in its grace window promotes the previous — and the page has just said that
// key STAYS VALID. A second click, or a page drawn before the first, then
// revoked it. Now the slot must still hold the fingerprint the page showed.

test('⚠️ a matching fingerprint revokes', async () => {
  for (const d of DOORS) {
    kv.store.clear();
    const only = await mint(d);
    const r = await revoke(d, 'current', fingerprint(only, d.def.prefix));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(raw(d), undefined);
    assert.equal(await verdict(d, only), 'secret_unset');

    const old = await mint(d);
    const cur = await mint(d);
    const p = await revoke(d, 'previous', fingerprint(old, d.def.prefix));
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(await verdict(d, old), 'bad_token');
    assert.equal(await verdict(d, cur), 'current');
  }
});

test('⚠️ the second click on "revoke current" is refused, and the promoted key stays valid', async () => {
  for (const d of DOORS) {
    kv.store.clear();
    const old = await mint(d);
    const cur = await mint(d);
    const seen = fingerprint(cur, d.def.prefix);
    const first = await revoke(d, 'current', seen);
    assert.equal(first.body.promoted_previous, true);
    const before = raw(d);
    kv.writes.length = 0;

    const again = await revoke(d, 'current', seen); // the same button, pressed twice
    assert.equal(again.status, 409);
    assert.equal(again.body.error, 'key_changed');
    assert.match(again.body.detail, /nothing was revoked/);
    assert.match(again.body.detail, /Reload the page/);
    assert.doesNotMatch(again.body.detail, /\b409\b/);
    assert.equal(raw(d), before, 'a refused revoke changed the record');
    assert.deepEqual(kv.writes, []);
    assert.equal(await verdict(d, old), 'current');
  }
});

test('⚠️ a mismatched fingerprint refuses and changes nothing, on either slot', async () => {
  for (const d of DOORS) {
    for (const slot of ['current', 'previous']) {
      kv.store.clear();
      const old = await mint(d);
      const cur = await mint(d);
      const before = raw(d);
      kv.writes.length = 0;
      const r = await revoke(d, slot, `${d.def.prefix}nope`);
      assert.equal(r.status, 409, `${d.id} ${slot}`);
      assert.equal(r.body.error, 'key_changed');
      assert.equal(raw(d), before);
      assert.deepEqual(kv.writes, []);
      assert.equal(await verdict(d, old), 'previous');
      assert.equal(await verdict(d, cur), 'current');
    }
  }
});

test('⚠️ a revoke that names no key is refused for current and previous', async () => {
  const old = await mint(SHELF);
  const cur = await mint(SHELF);
  for (const slot of ['current', 'previous']) {
    const r = await call('POST', `/api/estate/keys/${SHELF.id}/revoke`, { slot });
    assert.equal(r.status, 409, slot);
    assert.match(r.body.detail, /did not say which key/);
  }
  assert.equal(await verdict(SHELF, old), 'previous');
  assert.equal(await verdict(SHELF, cur), 'current');
});

test('"Revoke all (leaked)" is unchanged: no fingerprint needed, every key dies', async () => {
  for (const d of DOORS) {
    kv.store.clear();
    const old = await mint(d);
    const cur = await mint(d);
    const r = await call('POST', `/api/estate/keys/${d.id}/revoke`, { slot: 'all' });
    assert.equal(r.status, 200);
    assert.equal(r.body.revoked, 'all');
    assert.equal(raw(d), undefined);
    assert.equal(await verdict(d, old), 'secret_unset');
    assert.equal(await verdict(d, cur), 'secret_unset');
  }
});
