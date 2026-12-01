/**
 * drive-directory.test.ts — GET /api/machine/drive-directory, through the REAL
 * Worker (src/index.ts), so the limiter, the 404 and the absence of CORS are the
 * real wiring and not a sub-router's.
 *
 * ⚠️ THE FAKE D1 IS BUILT TO BE ABLE TO FAIL: it holds full-width rows, returns
 * only the columns the statement names (every column for `*`), and records every
 * statement it is handed. The fake KV records every write.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import worker from '../src/index.js';
import { KEY_REGISTRY, keyById } from '../src/machine-keys.js';
import { fingerprint, mintToken, sha256Hex, type TokenRecord, type TokenSide } from '../src/shelf-token.js';

const def = keyById('drive-directory-read')!;
const PATH = '/api/machine/drive-directory';
/** Written out, not imported: this is the pin. */
const ONLY_STATEMENT = 'SELECT email, status FROM estate_user ORDER BY email';

type Row = Record<string, unknown>;
const person = (email: unknown, status: unknown): Row => ({
  id: 7,
  email,
  firebase_uid: 'uid-secret',
  display_name: 'Display Secret',
  status,
  is_approver: 1,
  is_devops: 1,
  note: 'private note',
  photo_url: 'https://example.com/p.png',
});

class FakeDB {
  sql: string[] = [];
  rows: Row[] = [
    person('ann@example.com', 'approved'),
    person('bob@example.com', 'pending'),
    person('cat@example.com', 'revoked'),
  ];
  mode: 'ok' | 'throws' | 'unsuccessful' | 'wide' = 'ok';
  devops: Row | null = null;

  prepare(sql: string) {
    this.sql.push(sql);
    const stmt = {
      bind: () => stmt,
      first: async () => this.devops,
      run: async () => ({ success: true }),
      all: async () => {
        if (this.mode === 'throws') throw new Error('D1_ERROR near ann@example.com');
        if (this.mode === 'unsuccessful') return { success: false, results: this.rows };
        const cols = /SELECT\s+([\s\S]+?)\s+FROM/i.exec(sql)![1]!.split(',').map((x) => x.trim());
        // `wide` hands back every column whatever was asked for, so that the
        // per-row allowlist is measured and not only the statement.
        const all = this.mode === 'wide' || cols.includes('*');
        return {
          success: true,
          results: all ? this.rows : this.rows.map((r) => Object.fromEntries(cols.map((k) => [k, r[k]]))),
        };
      },
    };
    return stmt;
  }
}

function fakeKV() {
  const store = new Map<string, string>();
  const writes: string[] = [];
  return {
    store,
    writes,
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => void (writes.push(`put ${k}`), store.set(k, v)),
    delete: async (k: string) => void (writes.push(`delete ${k}`), store.delete(k)),
  };
}

let db: FakeDB;
let kv: ReturnType<typeof fakeKV>;
let token: string;
let logged: string[];
const CONSOLE = ['log', 'info', 'warn', 'error', 'debug'] as const;
const real = Object.fromEntries(CONSOLE.map((m) => [m, console[m]]));

async function side(value: string, prefix: string): Promise<TokenSide> {
  return {
    hash: await sha256Hex(value),
    fp: fingerprint(value, prefix),
    created_at: '2026-12-01T00:00:00.000Z',
    created_by: 'minter@example.com',
    last_used_at: null,
    use_count: 0,
  };
}

async function install(key: { kvKey?: string; prefix?: string }, value: string, previous: TokenRecord['previous'] = null) {
  kv.store.set(key.kvKey!, JSON.stringify({ current: await side(value, key.prefix!), previous }));
}

beforeEach(async () => {
  db = new FakeDB();
  kv = fakeKV();
  token = mintToken(def.prefix);
  await install(def, token);
  logged = [];
  for (const m of CONSOLE) console[m] = (...a: unknown[]) => void logged.push(a.map(String).join(' '));
});
afterEach(() => {
  for (const m of CONSOLE) console[m] = real[m]!;
});

const allow = { limit: async () => ({ success: true }) };
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

async function call(opts: { bearer?: string; path?: string; method?: string; headers?: Record<string, string>; env?: Row; body?: string } = {}) {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.bearer !== undefined) headers.authorization = `Bearer ${opts.bearer}`;
  const res = await worker.fetch(
    new Request(`https://auth.example${opts.path ?? PATH}`, { method: opts.method ?? 'GET', headers, body: opts.body }) as never,
    { DB: db, estate_docs: kv, RATE_LIMITER: allow, ADMIN_ORIGINS: 'https://heygabi.ai', ...opts.env } as never,
    ctx,
  );
  const text = await res.text();
  return { res, text, body: (text ? JSON.parse(text) : null) as any };
}

/** What every answer of this route owes, whatever its code. */
function assertClosed(r: Awaited<ReturnType<typeof call>>, status: number, rows = 0) {
  assert.equal(r.res.status, status);
  assert.equal(r.res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(logged, [`drive-directory: ${status}, ${rows} rows`]);
  assert.deepEqual(kv.writes, []);
  for (const sql of db.sql) assert.equal(sql, ONLY_STATEMENT);
  if (status === 200) return;
  assert.ok(typeof r.body.error === 'string' && r.body.detail.length > 20, 'a refusal must be in words');
  assert.equal(r.body.users, undefined);
  assert.ok(!r.text.includes('@'), 'a refusal carries no address');
}

// ── the key ─────────────────────────────────────────────────────────────────

test('the registry entry: self-service, its own prefix and record, no legacy env leg', () => {
  assert.equal(def.mode, 'self-service');
  assert.equal(def.prefix, 'drivedir_');
  assert.equal(def.kvKey, 'drive:directory:token');
  assert.equal(def.legacyEnv, undefined);
  assert.match(def.blast, /EVERY member's e-mail address/);
  assert.match(def.blast, /can change nothing/);
  assert.equal(new Set(KEY_REGISTRY.map((k) => k.kvKey).filter(Boolean)).size, KEY_REGISTRY.filter((k) => k.kvKey).length);
});

test('the right key: exactly the list, and nothing else', async () => {
  const r = await call({ bearer: token });
  assertClosed(r, 200, 3);
  assert.deepEqual(Object.keys(r.body).sort(), ['count', 'generated_at', 'users']);
  assert.equal(r.body.count, 3);
  assert.ok(!Number.isNaN(Date.parse(r.body.generated_at)));
  assert.deepEqual(r.body.users, [
    { email: 'ann@example.com', status: 'approved' },
    { email: 'bob@example.com', status: 'pending' },
    { email: 'cat@example.com', status: 'revoked' },
  ]);
  assert.deepEqual(db.sql, [ONLY_STATEMENT]);
});

test('no key: 401, and the directory is never read', async () => {
  for (const sent of ['', token, 'Basic eDp5', 'Bearer ']) {
    logged.length = 0;
    const r = await call({ headers: sent ? { authorization: sent } : {} });
    assertClosed(r, 401);
    assert.equal(r.body.error, 'unauthenticated');
  }
  assert.deepEqual(db.sql, []);
});

test('a wrong key: 401, and the directory is never read', async () => {
  const other = mintToken(def.prefix);
  for (const bearer of [other, token.slice(0, -1), `${token}x`, token.toUpperCase(), await sha256Hex(token)]) {
    logged.length = 0;
    const r = await call({ bearer });
    assertClosed(r, 401);
    assert.equal(r.body.error, 'bad_token');
    assert.ok(!r.text.includes(bearer));
  }
  assert.deepEqual(db.sql, []);
});

test('⚠️ no other key of the estate is accepted: not one of the registry, not one from the environment', async () => {
  const env: Row = {
    ESTATE_CONDUCTOR_TOKEN: 'env-conductor',
    ESTATE_EVENTS_TOKEN: 'env-events',
    SHELF_PARITY_TOKEN: 'env-parity',
    PIPELINE_TRIGGER_TOKEN: 'env-trigger',
    ESTATE_APP_TOKEN_LIBRARY: 'env-library',
    ESTATE_APP_TOKEN_LIBRARY2: 'env-library2',
    ESTATE_APP_TOKEN_AUDIOBOOK: 'env-audiobook',
  };
  const bearers = Object.values(env) as string[];
  for (const k of KEY_REGISTRY.filter((x) => x.mode === 'self-service' && x.id !== def.id)) {
    const value = mintToken(k.prefix);
    await install(k, value);
    bearers.push(value);
  }
  assert.ok(bearers.length >= 12);
  for (const bearer of bearers) {
    logged.length = 0;
    assertClosed(await call({ bearer, env }), 401);
  }
  assert.deepEqual(db.sql, []);
});

test('⚠️ this key opens no other machine door', async () => {
  for (const [method, path] of [
    ['GET', '/api/machine/shelf-config'],
    ['POST', '/api/estate/claude/usage'],
    ['POST', '/api/estate/shelf/parity'],
    ['POST', '/api/estate/ops/worker-events'],
    ['POST', '/api/estate/ops/agent-board'],
  ] as const) {
    for (const k of KEY_REGISTRY.filter((x) => x.mode === 'self-service' && x.id !== def.id)) {
      await install(k, mintToken(k.prefix));
    }
    const r = await call({ bearer: token, path, method, body: method === 'POST' ? '{}' : undefined });
    assert.equal(r.res.status, 401, path);
  }
  assert.deepEqual(kv.writes, []);
});

test('the previous key works inside its grace window and not after it', async () => {
  const old = mintToken(def.prefix);
  const prev = await side(old, def.prefix!);
  await install(def, token, { ...prev, grace_until: new Date(Date.now() + 60_000).toISOString() });
  assertClosed(await call({ bearer: old }), 200, 3);

  logged.length = 0;
  await install(def, token, { ...prev, grace_until: new Date(Date.now() - 1).toISOString() });
  assertClosed(await call({ bearer: old }), 401);
});

test('never minted: a worded 503 with or without a bearer, and nothing is read', async () => {
  kv.store.clear();
  for (const bearer of [token, undefined]) {
    logged.length = 0;
    const r = await call({ bearer });
    assertClosed(r, 503);
    assert.equal(r.body.error, 'drive_directory_key_unminted');
  }
  assert.deepEqual(db.sql, []);
});

test('⚠️ minted, rotated and revoked through the real keys page routes', async () => {
  const env = { ENVIRONMENT: 'development', DEV_EMAIL: 'devops@example.com' };
  db.devops = { ...person('devops@example.com', 'approved'), id: 1, is_devops: 1 };
  kv.store.clear();
  const post = (path: string, body: object) =>
    call({ path, method: 'POST', env, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  /** The route alone, with the admin half's statements and writes set aside. */
  const read = async (bearer: string) => {
    logged.length = 0;
    db.sql.length = 0;
    kv.writes.length = 0;
    const r = await call({ bearer });
    assertClosed(r, r.res.status, r.res.status === 200 ? 3 : 0);
    return r.res.status;
  };

  const listed = await call({ path: '/api/estate/keys', env });
  assert.equal(listed.res.status, 200);
  assert.ok(listed.body.keys.some((k: any) => k.id === def.id && k.token.exists === false && k.kvKey === undefined));

  const first = (await post(`/api/estate/keys/${def.id}`, {})).body.token as string;
  assert.ok(first.startsWith('drivedir_'));
  assert.equal(await read(first), 200);

  const second = (await post(`/api/estate/keys/${def.id}`, {})).body.token as string;
  assert.equal(await read(second), 200);
  assert.equal(await read(first), 200);

  assert.equal((await post(`/api/estate/keys/${def.id}/revoke`, { slot: 'all' })).body.revoked, 'all');
  assert.equal(await read(first), 503);
  assert.equal(await read(second), 503);

  // A call after the revoke has put nothing back.
  assert.equal(kv.store.has(def.kvKey!), false);
});

test('⚠️ a call that is still reading when the key is revoked does not put the key back', async () => {
  const realGet = kv.get;
  kv.get = async (k: string) => {
    const was = await realGet(k);
    kv.store.delete(k); // the revoke lands just after this read
    return was;
  };
  assertClosed(await call({ bearer: token }), 200, 3);
  assert.equal(kv.store.has(def.kvKey!), false);
});

test('a corrupt key record is a worded 500, never "no key" and never an answer', async () => {
  for (const raw of ['not json', '{}', '{"current":null}']) {
    logged.length = 0;
    kv.store.set(def.kvKey!, raw);
    const r = await call({ bearer: token });
    assertClosed(r, 500);
    assert.equal(r.body.error, 'machine_key_corrupt');
  }
  assert.deepEqual(db.sql, []);
});

test('no key store bound: a worded 503', async () => {
  assertClosed(await call({ bearer: token, env: { estate_docs: undefined } }), 503);
});

// ── the request ─────────────────────────────────────────────────────────────

test('any query string is a worded 400, even an empty one and even with the right key', async () => {
  for (const q of ['?', '?status=approved', '?limit=1', `?key=${token}`]) {
    for (const bearer of [token, undefined]) {
      logged.length = 0;
      const r = await call({ bearer, path: PATH + q });
      assertClosed(r, 400);
      assert.ok(!r.text.includes(token));
    }
  }
  assert.deepEqual(db.sql, []);
});

test('only GET exists: every other method is the usual 404', async () => {
  const unknown = await call({ path: '/api/machine/nothing-here', bearer: token });
  assert.equal(unknown.res.status, 404);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']) {
    const r = await call({ bearer: token, method });
    assert.equal(r.res.status, 404, method);
    if (method !== 'HEAD') assert.deepEqual(r.body, { error: 'not_found', path: PATH });
  }
  assert.deepEqual(db.sql, []);
});

test('⚠️ no CORS, not even for the apex', async () => {
  const headers = { origin: 'https://heygabi.ai', 'access-control-request-method': 'GET' };
  for (const r of [await call({ method: 'OPTIONS', headers }), await call({ bearer: token, headers }), await call({ headers })]) {
    assert.deepEqual([...r.res.headers.keys()].filter((h) => h.startsWith('access-control')), []);
  }
});

test('the /api limiter covers it: over the limit nothing is checked and nothing is read', async () => {
  const seen: string[] = [];
  const env = { RATE_LIMITER: { limit: async ({ key }: { key: string }) => (seen.push(key), { success: false }) } };
  const r = await call({ bearer: token, env, headers: { 'CF-Connecting-IP': '192.0.2.1' } });
  assert.equal(r.res.status, 429);
  assert.deepEqual(seen, ['192.0.2.1']);
  assert.deepEqual(db.sql, []);
});

// ── the directory ───────────────────────────────────────────────────────────

test('⚠️ exactly two fields per row, even when the database hands back every column', async () => {
  db.mode = 'wide';
  const r = await call({ bearer: token });
  assertClosed(r, 200, 3);
  for (const u of r.body.users) assert.deepEqual(Object.keys(u).sort(), ['email', 'status']);
  for (const hidden of ['is_approver', 'is_devops', 'uid-secret', 'Display Secret', 'private note', 'photo']) {
    assert.ok(!r.text.includes(hidden), hidden);
  }
});

test('D1 fails: a worded 503, nothing partial, and the error text is not repeated anywhere', async () => {
  for (const mode of ['throws', 'unsuccessful'] as const) {
    logged.length = 0;
    db.mode = mode;
    const r = await call({ bearer: token });
    assertClosed(r, 503);
    assert.equal(r.body.error, 'directory_unreadable');
    assert.ok(!r.text.includes('D1_ERROR'));
  }
  logged.length = 0;
  assertClosed(await call({ bearer: token, env: { DB: undefined } }), 503);
});

test('⚠️ zero members is a 503, never an empty list', async () => {
  db.rows = [];
  const r = await call({ bearer: token });
  assertClosed(r, 503);
  assert.equal(r.body.error, 'directory_unreadable');
});

test('one row that is not two strings makes the whole answer a 503', async () => {
  for (const bad of [person(null, 'approved'), person('x@example.com', null), person(7, 'approved')]) {
    logged.length = 0;
    db.rows = [person('ann@example.com', 'approved'), bad];
    assertClosed(await call({ bearer: token }), 503);
  }
});

test('⚠️ nothing sensitive is ever logged', async () => {
  const bad = mintToken(def.prefix);
  await call({ bearer: token });
  await call({ bearer: bad });
  await call({ bearer: token, path: `${PATH}?key=${token}` });
  db.mode = 'throws';
  await call({ bearer: token });
  const all = logged.join('\n');
  assert.equal(logged.length, 4);
  for (const secret of [token, bad, 'drivedir_', '@', 'example', 'approved', 'D1_ERROR', await sha256Hex(token)]) {
    assert.ok(!all.includes(secret), secret);
  }
});
