/**
 * The book-summary routes: who may call which, what each one may say, and the
 * rule that a summary is never used against a pack it was not written from.
 *
 * Driven through the REAL exported app over an in-memory bucket. ⚠️ These prove
 * decisions, not that a real R2 bucket behaves like this one.
 */

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import app from '../src/index.js';
import { resetEstateCache } from '../src/estate-status.js';
import { resetPackCaches } from '../src/book-packs.js';
import type { Env } from '../src/env.js';
import type { BookPack } from '../src/book-retrieval.js';
import { sourceChapters } from '../src/summary-store.js';

// The Workers-only `timingSafeEqual`, restored for Node exactly as
// `book-routes.test.ts` does and for the reason it gives.
const webcrypto = (globalThis as unknown as { crypto: Crypto }).crypto;
if (typeof (webcrypto.subtle as { timingSafeEqual?: unknown }).timingSafeEqual !== 'function') {
  (webcrypto.subtle as unknown as Record<string, unknown>).timingSafeEqual = (
    a: ArrayBufferView,
    b: ArrayBufferView,
  ): boolean => {
    const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    return x.length === y.length && x.every((byte, i) => byte === y[i]);
  };
}

const JOB = { authorization: 'Bearer job-token' };
const READER = { authorization: 'Bearer books-token', 'x-estate-on-behalf-of': 'member@example.com' };

const PACK: BookPack = {
  book_id: 'a-test-book',
  title: 'A Test Book',
  source: 'transcript',
  ingester_version: 1,
  text_bytes: 400,
  text_sha256: 'sha-one',
  chapters: [
    { index: 1, title: 'One', first_chunk: 0, last_chunk: 1 },
    { index: 2, title: 'Two', first_chunk: 2, last_chunk: 3 },
    { index: 3, title: 'Three', first_chunk: 4, last_chunk: 4 },
  ],
  chunks: [
    { ord: 0, chapter_index: 1, text: 'A stranger walks into the early chapter and sits down.' },
    { ord: 1, chapter_index: 1, text: 'early chapter and sits down. Nothing else happens.' },
    { ord: 2, chapter_index: 2, text: 'The second chapter begins on a cold morning.' },
    { ord: 3, chapter_index: 2, text: 'on a cold morning. She leaves at noon.' },
    { ord: 4, chapter_index: 3, text: 'The ending arrives.' },
  ],
};

interface Obj {
  bytes: Buffer;
  meta: Record<string, string>;
  etag: string;
}

function memoryBucket(seed: Record<string, unknown>) {
  const store = new Map<string, Obj>();
  let n = 0;
  const set = (key: string, bytes: Buffer, meta: Record<string, string> = {}) =>
    store.set(key, { bytes, meta, etag: `etag-${++n}` });
  for (const [k, v] of Object.entries(seed)) set(k, gzipSync(Buffer.from(JSON.stringify(v))));
  const calls: string[] = [];
  const bucket = {
    async get(key: string) {
      calls.push(`get ${key}`);
      const o = store.get(key);
      return o ? { body: new Response(new Uint8Array(o.bytes)).body, etag: o.etag } : null;
    },
    async put(key: string, value: ArrayBuffer, opts: { customMetadata?: Record<string, string> }) {
      calls.push(`put ${key}`);
      set(key, Buffer.from(value), opts.customMetadata ?? {});
    },
    // ⚠️ One object a page, so a reader that ignored the cursor would fail here.
    async list({ prefix, cursor, include }: { prefix: string; cursor?: string; include?: string[] }) {
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const at = Number(cursor ?? 0);
      const key = keys[at];
      const o = key ? store.get(key) : undefined;
      return {
        objects:
          key && o
            ? [
                {
                  key,
                  size: o.bytes.length,
                  etag: o.etag,
                  uploaded: new Date(0),
                  ...(include?.includes('customMetadata') ? { customMetadata: o.meta } : {}),
                },
              ]
            : [],
        truncated: at + 1 < keys.length,
        cursor: String(at + 1),
      };
    },
  };
  return { bucket: bucket as unknown as R2Bucket, store, calls, set };
}

function envWith(bucket: R2Bucket, over: Partial<Env> = {}): Env {
  return {
    ENVIRONMENT: 'production',
    FIREBASE_PROJECT_ID: 'audiobook-catalog',
    ESTATE_AUTH_URL: 'https://auth.example',
    ESTATE_APP_TOKEN_AUDIOBOOK: 'ab-token',
    ESTATE_APP_TOKEN_BOOKS: 'books-token',
    ESTATE_APP_TOKEN_SUMMARIES: 'job-token',
    ESTATE_CHECK: 'shadow',
    EBOOKS_GATED: bucket,
    ...over,
  };
}

const originalFetch = globalThis.fetch;
function estateSays(visibility: string[]) {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes('/api/estate/seen')) return Response.json({ status: 'approved', visibility });
    throw new Error(`unexpected fetch: ${String(input)}`);
  }) as typeof fetch;
}

beforeEach(() => {
  resetEstateCache();
  resetPackCaches();
  globalThis.fetch = originalFetch;
  estateSays(['ebooks']);
});

type Json = Record<string, any>;
async function call(path: string, env: Env, headers: Record<string, string> = {}, init: RequestInit = {}) {
  const res = await app.request(path, { ...init, headers }, env);
  return { res, body: (await res.json().catch(() => null)) as Json | null };
}

const BODY = {
  ingester_version: 1,
  text_sha256: 'sha-one',
  model: 'claude-haiku-5-5',
  whole_book: 'WHOLE: she arrives, leaves, and it ends.',
  sections: [
    { first_ord: 0, last_ord: 1, summary: 'S1: a stranger arrives.' },
    { first_ord: 2, last_ord: 2, summary: 'S2a: a cold morning.' },
    { first_ord: 3, last_ord: 4, summary: 'S2b: she leaves and it ends.' },
  ],
};
const put = (env: Env, body: unknown = BODY, headers = JOB) =>
  call('/api/book/a-test-book/summary', env, headers, { method: 'PUT', body: JSON.stringify(body) });

const seeded = () =>
  memoryBucket({
    'text/a-test-book.json.gz': PACK,
    'text/_index.json.gz': { books: { 'a-test-book': { text_bytes: 400 } } },
  });

const JOB_ROUTES: [string, string][] = [
  ['GET', '/api/books/summary-pending'],
  ['GET', '/api/books/summary-source/a-test-book'],
  ['PUT', '/api/book/a-test-book/summary'],
];

test('⚠️ the job routes open for their own token and nothing else, before touching the bucket', async () => {
  for (const [method, path] of JOB_ROUTES) {
    const m = seeded();
    const init = { method, ...(method === 'PUT' ? { body: '{}' } : {}) };
    for (const [what, headers, over] of [
      ['no bearer', {}, {}],
      ['a wrong bearer', { authorization: 'Bearer job-tokem' }, {}],
      ['the books token with a proven email', READER, {}],
      // The dev bypass signs a person in; it must not sign in a service.
      ['the development bypass', {}, { ENVIRONMENT: 'development', DEV_EMAIL: 'owner@example.com' }],
    ] as [string, Record<string, string>, Partial<Env>][]) {
      const { res, body } = await call(path, envWith(m.bucket, over), headers, init);
      assert.equal(res.status, 401, `${method} ${path} with ${what}`);
      assert.equal(body?.error, 'unrecognised_app_token');
      assert.match(body?.detail ?? '', /summary job/);
    }
    const unset = await call(path, envWith(m.bucket, { ESTATE_APP_TOKEN_SUMMARIES: undefined }), JOB, init);
    assert.equal(unset.res.status, 503);
    assert.equal(unset.body?.error, 'summaries_token_unset');
    assert.match(unset.body?.detail ?? '', /our configuration/);
    assert.deepEqual(m.calls, []);
  }
});

test('⚠️ the job token does not open the reader’s route', async () => {
  const { res } = await call('/api/book/a-test-book/summary', envWith(seeded().bucket), JOB);
  assert.equal(res.status, 401);
});

test('the source is grouped by chapter with the overlap gone, and only the allowed fields', async () => {
  const { res, body } = await call('/api/books/summary-source/a-test-book', envWith(seeded().bucket), JOB);
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(body!).sort(), [
    'book_id', 'chapters', 'ingester_version', 'ok', 'pack_etag', 'source', 'summary_current',
    'text_bytes', 'text_sha256', 'title',
  ]);
  assert.deepEqual(Object.keys(body!.chapters[0]).sort(), ['chunks', 'first_ord', 'index', 'last_ord', 'title']);
  assert.equal(
    body!.chapters[0].chunks.map((k: Json) => k.text).join(''),
    'A stranger walks into the early chapter and sits down. Nothing else happens.',
  );
  assert.deepEqual(body!.chapters[1].chunks.map((k: Json) => k.ord), [2, 3]);
  assert.equal(body!.summary_current, false);
});

/** The ingester's `split_text` (book_chunker.py, 800/100), ported for this test. */
function splitText(text: string, size = 800, overlap = 100): string[] {
  const out: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const at = text.slice(start, end).search(/\s\S*$/);
      if (at > overlap) end = start + at;
    }
    const piece = text.slice(start, end).trim();
    if (piece) out.push(piece);
    if (end >= text.length) break;
    start = end - overlap > start ? end - overlap : start + 1;
  }
  return out;
}

test('⚠️ a chapter cut the way the ingester cuts it comes back once, word for word', () => {
  const words = ['the', 'tower', 'fell', 'and', 'Fala', 'ran', 'toward', 'the', 'river', 'again,'];
  const text = Array.from({ length: 1200 }, (_, i) => `${words[(i * 7 + (i >> 3)) % 10]}${i % 13 === 0 ? i : ''}`).join(' ');
  const pieces = splitText(text);
  assert.ok(pieces.length > 5);
  const chapters = sourceChapters({
    ...PACK,
    chapters: [{ index: 1, title: 'One', first_chunk: 0, last_chunk: pieces.length - 1 }],
    chunks: pieces.map((t, ord) => ({ ord, chapter_index: 1, text: t })),
  });
  const rebuilt = chapters[0]!.chunks.map((k) => k.text).join('');
  assert.deepEqual(rebuilt.split(/\s+/), text.split(/\s+/));
});

test('storing: explicit gzip under summaries/, chapter tags taken from the PACK', async () => {
  const m = seeded();
  const { res, body } = await put(envWith(m.bucket), {
    ...BODY,
    // A caller's own chapter claim is ignored.
    sections: BODY.sections.map((s) => ({ ...s, first_chapter: 99, last_chapter: 99 })),
  });
  assert.equal(res.status, 200, JSON.stringify(body));
  const stored = JSON.parse(gunzipSync(m.store.get('summaries/a-test-book.json.gz')!.bytes).toString());
  assert.deepEqual(
    stored.sections.map((s: Json) => [s.first_chapter, s.last_chapter, s.last_ord, s.splits_chapter]),
    [[1, 1, 1, false], [2, 2, 2, true], [2, 3, 4, true]],
  );
  assert.equal(stored.ingester_version, 1);
  assert.equal(stored.text_sha256, 'sha-one');
});

test('⚠️ a summary of another version of the text, or one with holes, is not stored', async () => {
  const cases: [string, unknown, number, string][] = [
    ['another chunking', { ...BODY, ingester_version: 2 }, 409, 'summary_version_mismatch'],
    ['another text', { ...BODY, text_sha256: 'sha-two' }, 409, 'summary_version_mismatch'],
    ['a gap', { ...BODY, sections: [BODY.sections[0], BODY.sections[2]] }, 400, 'bad_summary'],
    ['a missing end', { ...BODY, sections: BODY.sections.slice(0, 2) }, 400, 'bad_summary'],
    ['an empty section', { ...BODY, sections: [{ first_ord: 0, last_ord: 4, summary: ' ' }] }, 400, 'bad_summary'],
    ['no combined summary', { ...BODY, whole_book: '' }, 400, 'bad_summary'],
  ];
  for (const [what, body, status, error] of cases) {
    const m = seeded();
    const got = await put(envWith(m.bucket), body);
    assert.equal(got.res.status, status, what);
    assert.equal(got.body?.error, error, what);
    assert.ok(!m.store.has('summaries/a-test-book.json.gz'), what);
  }
  const unversioned = memoryBucket({ 'text/a-test-book.json.gz': { ...PACK, text_sha256: undefined } });
  assert.equal((await put(envWith(unversioned.bucket))).body?.error, 'pack_unversioned');
});

async function withSummary() {
  const m = seeded();
  assert.equal((await put(envWith(m.bucket))).res.status, 200);
  return m;
}
const read = (m: { bucket: R2Bucket }, qs: string) =>
  call(`/api/book/a-test-book/summary?${qs}`, envWith(m.bucket), READER);

test('⚠️ the bound decides what is served', async () => {
  const m = await withSummary();

  const all = await read(m, 'scope=whole_book');
  assert.match(all.body?.whole_book, /^WHOLE/);
  assert.deepEqual(all.body?.sections, []);

  // Chapter 2 ends at ord 3, inside the third section, so that one stays hidden.
  const two = await read(m, 'scope=through_chapter&chapter=2');
  assert.equal(two.body?.whole_book, null);
  assert.deepEqual(two.body?.sections.map((s: Json) => s.summary.slice(0, 3)), ['S1:', 'S2a']);
  assert.equal(two.body?.hidden_by_scope, 1);
  assert.deepEqual(Object.keys(two.body!.sections[0]).sort(), [
    'first_chapter', 'first_chapter_title', 'last_chapter', 'last_chapter_title', 'last_ord',
    'splits_chapter', 'summary',
  ]);

  const none = await read(m, 'scope=through_chapter&chapter=0');
  assert.deepEqual(none.body?.sections, []);
  assert.equal(none.body?.whole_book, null);

  // Reaching the last chapter still gives sections, never the combined one.
  assert.equal((await read(m, 'scope=through_chapter&chapter=3')).body?.whole_book, null);
});

test('⚠️ no stated bound returns the question, and not one word of summary', async () => {
  const m = await withSummary();
  for (const qs of ['', 'scope=unknown']) {
    const { body } = await read(m, qs);
    assert.equal(body?.whole_book, null);
    assert.deepEqual(body?.sections, []);
    assert.match(body?.scope.ask, /how far you've got/);
    assert.doesNotMatch(JSON.stringify(body), /WHOLE|S1:|S2/);
  }
});

test('⚠️ after a re-chunk or a text change the stored summary is refused, never served', async () => {
  for (const change of [{ ingester_version: 2 }, { text_sha256: 'sha-two' }, { text_sha256: undefined }]) {
    const m = await withSummary();
    m.set('text/a-test-book.json.gz', gzipSync(Buffer.from(JSON.stringify({ ...PACK, ...change }))));
    resetPackCaches();
    const { res, body } = await read(m, 'scope=whole_book');
    assert.equal(res.status, 409);
    assert.equal(body?.error, 'summary_version_mismatch');
    assert.doesNotMatch(JSON.stringify(body), /WHOLE|S1:/);
  }
});

test('the reader’s route is behind vis_ebooks, and "not summarised" is words at 200', async () => {
  const m = seeded();
  const missing = await read(m, 'scope=whole_book');
  assert.equal(missing.res.status, 200);
  assert.equal(missing.body?.summarised, false);
  assert.match(missing.body?.detail, /nobody has written its summary/);

  const noPack = await call('/api/book/other-book/summary', envWith(m.bucket), READER);
  assert.equal(noPack.body?.ingested, false);

  resetEstateCache();
  estateSays(['audiobook']);
  const refused = await read(m, 'scope=whole_book');
  assert.equal(refused.res.status, 403);
  assert.equal(refused.body?.error, 'no_ebooks_grant');
});

test('the backlog lists what lacks a summary, and a rewritten pack comes back as stale', async () => {
  const m = memoryBucket({
    'text/a-test-book.json.gz': PACK,
    'text/another-book.json.gz': { ...PACK, book_id: 'another-book' },
    'text/_index.json.gz': { books: { 'a-test-book': { text_bytes: 400 } } },
  });
  const env = envWith(m.bucket);
  const before = await call('/api/books/summary-pending', env, JOB);
  assert.deepEqual(before.body?.pending.map((p: Json) => p.book_id), ['a-test-book', 'another-book']);
  assert.equal(before.body?.text_bytes_estimated_for, 1);
  assert.ok(before.body?.total_text_bytes > 400);
  assert.deepEqual(Object.keys(before.body!.pending[0]).sort(), ['book_id', 'pack_etag', 'reason', 'size_bytes']);

  await put(env);
  // ⚠️ Straight after the store, with no lease in between.
  const after = await call('/api/books/summary-pending', env, JOB);
  assert.deepEqual(after.body?.pending.map((p: Json) => p.book_id), ['another-book']);
  assert.equal(after.body?.summarised, 1);
  assert.equal((await call('/api/books/summary-source/a-test-book', env, JOB)).body?.summary_current, true);

  m.set('text/a-test-book.json.gz', gzipSync(Buffer.from(JSON.stringify({ ...PACK, ingester_version: 2 }))));
  const stale = await call('/api/books/summary-pending', env, JOB);
  assert.equal(stale.body?.pending[0].reason, 'stale');
});

test('a pack whose id fails isBookId is listed as unreadable, never offered as pending', async () => {
  // 2026-12-26: one such pack made summary-source answer 400 bad_book_id every tick, forever.
  const m = memoryBucket({
    'text/a-test-book.json.gz': PACK,
    'text/Bad_Book Id.json.gz': { ...PACK, book_id: 'Bad_Book Id' },
  });
  const r = await call('/api/books/summary-pending', envWith(m.bucket), JOB);
  assert.deepEqual(r.body?.pending.map((p: Json) => p.book_id), ['a-test-book']);
  assert.deepEqual(r.body?.unreadable_ids, ['Bad_Book Id']);
  assert.equal(r.body?.summarised, 0);
});

test('a long real title id (133 chars) is a valid book id; the charset still guards the key', async () => {
  // 2026-12-26: "We All Fall Down: An addictive psychological thriller ..." was refused at the old 120 cap.
  const { isBookId } = await import('../src/book-packs.js');
  const long = 'we-all-fall-down-an-addictive-psychological-thriller-with-a-dark-twist-addictive-psychological-thrillers-with-a-dark-twist-collection';
  assert.equal(long.length, 133);
  assert.equal(isBookId(long), true);
  assert.equal(isBookId('a'.repeat(200)), true);
  assert.equal(isBookId('a'.repeat(201)), false);
  assert.equal(isBookId('../text/x'), false);
  assert.equal(isBookId('Upper-Case'), false);
});
