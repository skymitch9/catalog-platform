/**
 * The book-summary job: what it may spend, when it must stop, and that no crash
 * or repeated tick can pay for the same work twice.
 *
 * Driven tick by tick against an in-memory store, a fake shelf and a fake
 * Batches API that keeps what it was sent. ⚠️ Nothing here reaches the real API,
 * so the request SHAPE is checked against the docs' rules, not by the API.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import app0, { app } from '../src/index.js';
import type { Env } from '../src/env.js';
import {
  BACKLOG_IDLE_MS,
  maxUsd,
  planSections,
  PUBLIC_STATUS_FIELDS,
  RECONCILE_AFTER_MS,
  sampleLimit,
  SECTION_MAX_BYTES,
  sectionText,
  summariesPosture,
  summaryStatus,
  summaryTick,
  usageUsd,
  DECLINED_REASON,
  BOTH_DECLINED_REASON,
  SUMMARY_FALLBACK_MODEL,
  SUMMARY_MODEL,
  type BatchApi,
  type BatchRequest,
  type BatchResult,
  type BookSource,
  type SourceChapter,
  type SummariesVars,
  type SummaryLibrary,
  type SummaryStore,
} from '../src/summaries.js';
import { makeBatchApi, makeSummaryLibrary, parseResultLine } from '../src/summaries-exec.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const src = (f: string) =>
  readFileSync(resolve(HERE, '..', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

// ── a small world ───────────────────────────────────────────────────────────

const chapter = (index: number, first: number, texts: string[]): SourceChapter => ({
  index,
  title: `Chapter ${index}`,
  first_ord: first,
  last_ord: first + texts.length - 1,
  chunks: texts.map((text, i) => ({ ord: first + i, text })),
});

function book(id: string, bytes = 1000): BookSource {
  return {
    book_id: id,
    title: `The ${id} book`,
    ingester_version: 1,
    text_sha256: `sha${id}`,
    text_bytes: bytes,
    pack_etag: `etag-${id}`,
    summary_current: false,
    chapters: [chapter(1, 0, ['SECRET-PROSE '.repeat(20)]), chapter(2, 1, ['and '.repeat(Math.floor(bytes / 4))])],
  };
}

type Outcome = Partial<BatchResult> | 'missing';

function world(ids: string[], vars: SummariesVars = {}) {
  const t = { now: Date.parse('2027-01-02T00:00:00Z') };
  const data = new Map<string, unknown>();
  let commits = 0;
  const store: SummaryStore = {
    get: async <T,>(k: string) => structuredClone(data.get(k)) as T | undefined,
    list: async <T,>(prefix: string) =>
      new Map([...data].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v) as T])),
    commit: async (puts, deletes = []) => {
      commits += 1;
      for (const [k, v] of Object.entries(puts)) data.set(k, structuredClone(v));
      for (const k of deletes) data.delete(k);
    },
  };

  const books = new Map(ids.map((id) => [id, book(id)]));
  const stored = new Map<string, Record<string, unknown>>();
  const shelf = { backlogs: 0, sources: 0, storeStatus: 200 as number };
  const library: SummaryLibrary = {
    backlog: async () => {
      shelf.backlogs += 1;
      const pending = [...books.values()].filter((b) => !stored.has(b.book_id));
      return {
        ok: true,
        backlog: {
          packs: books.size,
          summarised: stored.size,
          total_text_bytes: 1000 * books.size,
          pending: pending.map((b, i) => ({ book_id: b.book_id, size_bytes: 100 + i, pack_etag: b.pack_etag })),
        },
      };
    },
    source: async (id) => {
      shelf.sources += 1;
      const b = books.get(id);
      return b ? { ok: true, source: structuredClone(b) } : { ok: false, status: 404, message: 'no pack' };
    },
    store: async (id, body) => {
      if (shelf.storeStatus !== 200) return { ok: false, status: shelf.storeStatus, message: 'not stored' };
      stored.set(id, body);
      return { ok: true };
    },
  };

  interface Sent { id: string; at: number; requests: BatchRequest[]; ended: boolean }
  const sent: Sent[] = [];
  const api = {
    /** `lost`: the batch is made, but the answer never arrives. */
    mode: 'ok' as 'ok' | 'lost' | 'never' | 'refused',
    finish: true,
    usage: { input_tokens: 10_000, output_tokens: 1000 },
    outcome: (_id: string): Outcome => ({}),
  };
  const make = (requests: BatchRequest[]) => {
    const b = { id: `b${sent.length + 1}`, at: t.now, requests, ended: false };
    sent.push(b);
    return b.id;
  };
  const find = (id: string) => sent.find((b) => b.id === id);
  const batches: BatchApi = {
    create: async (requests) => {
      if (api.mode === 'refused') return { ok: false, status: 400, created: 'no', message: 'Sending a batch was refused (HTTP 400).' };
      if (api.mode === 'never') return { ok: false, status: 0, created: 'unknown', message: 'no answer' };
      const id = make(requests);
      return api.mode === 'lost' ? { ok: false, status: 0, created: 'unknown', message: 'no answer' } : { ok: true, id };
    },
    status: async (id) => {
      const b = find(id);
      if (!b) return { ok: false, status: 404, message: 'gone' };
      if (api.finish) b.ended = true;
      return { ok: true, ended: b.ended };
    },
    results: async (id) => {
      const rows: BatchResult[] = [];
      // Backwards: results come in any order.
      for (const r of [...(find(id)?.requests ?? [])].reverse()) {
        const o = api.outcome(r.custom_id);
        if (o === 'missing') continue;
        rows.push({
          custom_id: r.custom_id, type: 'succeeded', stop_reason: 'end_turn',
          text: `summary of ${r.custom_id}`, usage: api.usage, ...o,
        });
      }
      return { ok: true, results: rows };
    },
    createdBetween: async (from, to) => ({
      ok: true,
      batches: sent.filter((b) => b.at >= from && b.at <= to).map((b) => ({ id: b.id, ended: b.ended })),
    }),
    firstCustomId: async (id) => ({ ok: true, customId: find(id)?.requests[0]?.custom_id ?? null }),
  };

  const logs: Record<string, unknown>[] = [];
  const v: SummariesVars = { GABI_SUMMARIES: 'on', GABI_SUMMARIES_SAMPLE: 'all', ...vars };
  const deps = { store, library, batches, vars: v, now: () => t.now, log: (l: Record<string, unknown>) => void logs.push(l) };
  const tick = async (n = 1, step = 120_000) => {
    for (let i = 0; i < n; i++) {
      await summaryTick(deps);
      t.now += step;
    }
  };
  const sentFor = (id: string) => sent.flatMap((b) => b.requests).filter((r) => JSON.stringify(r.params).includes(`The ${id} book`));
  return { t, data, store, books, stored, shelf, sent, api, logs, vars: v, deps, tick, sentFor, status: () => summaryStatus(store, v, t.now), commits: () => commits };
}

// ── the levers ──────────────────────────────────────────────────────────────

describe('the levers fail toward not spending', () => {
  it('only "on" is on, and only "shadow" is shadow', () => {
    for (const v of [undefined, '', 'off', 'true', '1', 'yes', 'onn']) assert.equal(summariesPosture({ GABI_SUMMARIES: v }), 'off');
    assert.equal(summariesPosture({ GABI_SUMMARIES: ' ON ' }), 'on');
    assert.equal(summariesPosture({ GABI_SUMMARIES: 'shadow' }), 'shadow');
  });

  it('⚠️ an unreadable ceiling is zero, never "no ceiling"', () => {
    assert.equal(maxUsd({}), 18);
    assert.equal(maxUsd({ GABI_SUMMARIES_MAX_USD: '2.5' }), 2.5);
    for (const v of ['$18', 'eighteen', '-1', 'NaN', 'Infinity']) assert.equal(maxUsd({ GABI_SUMMARIES_MAX_USD: v }), 0);
  });

  it('only the word "all" lifts the sample', () => {
    assert.equal(sampleLimit({}), 5);
    assert.equal(sampleLimit({ GABI_SUMMARIES_SAMPLE: '0' }), 0);
    assert.equal(sampleLimit({ GABI_SUMMARIES_SAMPLE: 'al' }), 5);
    assert.equal(sampleLimit({ GABI_SUMMARIES_SAMPLE: 'All' }), 'all');
  });

  // ⚠️ Shipped off, then turned ON by the owner 2026-12-25 ("Just run it", estate chat):
  // the whole backlog, under a monthly ceiling: $18, raised to $21 on 2026-12-26 ("Yes raise cap"),
  // removed on 2026-12-29 ("remove this limit, we dont need it").
  // Changing either line again is his call.
  it('⚠️ wrangler.toml states the owner-chosen posture, the ceiling and the sample, and no secret', () => {
    const toml = readFileSync(resolve(HERE, '../wrangler.toml'), 'utf8');
    assert.match(toml, /^GABI_SUMMARIES = "on"\r?$/m);
    assert.match(toml, /^GABI_SUMMARIES_MAX_USD = "none"\r?$/m);
    assert.match(toml, /^GABI_SUMMARIES_SAMPLE = "all"\r?$/m);
    assert.doesNotMatch(toml, /^ESTATE_APP_TOKEN_SUMMARIES\s*=/m);
  });
});

describe('the price', () => {
  it('is the batch price, and five times that over 100,000 tokens', () => {
    assert.equal(usageUsd({ input_tokens: 100_000, output_tokens: 1000 }).toFixed(6), '0.005250');
    assert.equal(usageUsd({ input_tokens: 100_001, output_tokens: 0 }).toFixed(4), '0.0250');
    assert.equal(usageUsd({ input_tokens: 60_000, cache_read_input_tokens: 60_000 }).toFixed(4), '0.0300');
    assert.equal(usageUsd({}), 0);
  });
});

// ── sections ────────────────────────────────────────────────────────────────

describe('cutting a book into sections', () => {
  const sized = (sizes: number[]) => {
    let ord = 0;
    return sizes.map((n, i) => {
      const texts = Array.from({ length: n }, () => 'x'.repeat(100));
      const c = chapter(i + 1, ord, texts);
      ord += n;
      return c;
    });
  };
  const covers = (plan: ReturnType<typeof planSections>, last: number) => {
    let next = 0;
    for (const s of plan) {
      assert.equal(s.first_ord, next, 'no gap and no overlap');
      next = s.last_ord + 1;
    }
    assert.equal(next, last + 1, 'the whole book');
  };

  it('keeps chapters whole and stays under the limit', () => {
    const chapters = sized([4, 4, 4, 4, 4]);
    const plan = planSections(chapters, 1000);
    covers(plan, 19);
    assert.deepEqual(plan.map((s) => [s.first_chapter, s.last_chapter]), [[1, 2], [3, 4], [5, 5]]);
    for (const s of plan) assert.ok(s.bytes <= 1000);
  });

  it('a book just over the limit becomes two halves, not a whole and a scrap', () => {
    const plan = planSections(sized([2, 2, 2, 2, 2, 1]), 1000);
    assert.deepEqual(plan.map((s) => s.bytes), [600, 500]);
  });

  it('a chapter too long on its own is cut by chunk, and the next one starts fresh', () => {
    const chapters = sized([2, 25, 2]);
    const plan = planSections(chapters, 1000);
    covers(plan, 28);
    assert.deepEqual(plan.map((s) => [s.first_chapter, s.last_chapter]), [[1, 1], [2, 2], [2, 2], [2, 2], [3, 3]]);
    assert.equal(plan.map((s) => sectionText(chapters, s).replace(/\[.*?\]|\s/g, '')).join('').length, 2900);
  });

  it('⚠️ a full section leaves room below the 100,000-token line at the new tokenizer’s rate', () => {
    assert.ok(SECTION_MAX_BYTES / 2.6 + 600 < 100_000);
  });
});

// ── the run ─────────────────────────────────────────────────────────────────

describe('a book from pack to stored summary', () => {
  it('sections, then combine, then store, with the sections labelled by their own ords', async () => {
    const w = world(['alpha']);
    await w.tick(4);
    assert.equal(w.sent.length, 2, 'one batch of sections, one combine');
    const body = w.stored.get('alpha') as { sections: { first_ord: number; last_ord: number; summary: string }[]; whole_book: string; text_sha256: string; model: string };
    assert.deepEqual(body.sections.map((s) => [s.first_ord, s.last_ord]), [[0, 1]]);
    assert.match(body.sections[0]!.summary, /_s0$/);
    assert.match(body.whole_book, /_all$/);
    assert.equal(body.text_sha256, 'shaalpha');
    assert.equal(body.model, 'claude-haiku-5-5');
    const s = await w.status();
    assert.equal(s.books_done, 1);
    assert.equal(s.books_in_flight, 0);
    assert.equal(s.spent_usd_total, 0.0015, 'two requests at 10k in, 1k out');
  });

  it('⚠️ the request keeps the API’s rules: pinned model, legal ids, no sampling, no prefill', async () => {
    const long = 'a'.repeat(120);
    const w = world([long, 'beta']);
    await w.tick(6);
    const all = w.sent.flatMap((b) => b.requests);
    assert.equal(new Set(all.map((r) => r.custom_id)).size, all.length);
    for (const r of all) {
      assert.match(r.custom_id, /^[a-zA-Z0-9_-]{1,64}$/);
      const p = r.params as { model: string; max_tokens: number; messages: { role: string }[] };
      assert.equal(p.model, 'claude-haiku-5-5');
      assert.ok(p.max_tokens >= 3000);
      assert.deepEqual(p.messages.map((m) => m.role), ['user']);
      for (const k of ['temperature', 'top_p', 'top_k', 'stream', 'fallbacks', 'speed']) assert.ok(!(k in p), k);
    }
  });

  it('⚠️ ticks that find a batch still running never send the book again', async () => {
    const w = world(['alpha']);
    w.api.finish = false;
    await w.tick(20);
    assert.equal(w.sent.length, 1);
    w.api.finish = true;
    await w.tick(10);
    assert.equal(w.sent.length, 2);
    assert.equal((await w.status()).books_done, 1);
  });

  it('the batch id is in storage before anything asks about the batch', async () => {
    const w = world(['alpha']);
    w.api.finish = false;
    const status = w.deps.batches.status;
    w.deps.batches.status = async (id) => {
      assert.ok(JSON.stringify([...w.data]).includes(`"id":"${id}"`));
      return status(id);
    };
    await w.tick(3);
  });

  it('⚠️ a summary that is already stored is not paid for again, even with the job’s records lost', async () => {
    const w = world(['alpha']);
    w.books.get('alpha')!.summary_current = true;
    await w.tick(3);
    assert.equal(w.sent.length, 0);
    assert.equal(w.shelf.sources, 1, 'and it is not read over and over');
  });

  it('a pack whose text changes midway is started again and never stored under the new text', async () => {
    const w = world(['alpha']);
    w.shelf.storeStatus = 409;
    await w.tick(3);
    assert.equal(w.stored.size, 0);
    assert.equal((await w.status()).books_done, 0);
    w.shelf.storeStatus = 200;
    await w.tick(20);
    assert.equal(w.stored.size, 1);
  });

  it('a finished summary waits out a storage outage without being bought twice', async () => {
    const w = world(['alpha']);
    w.shelf.storeStatus = 502;
    await w.tick(8);
    assert.equal(w.sent.length, 2);
    w.shelf.storeStatus = 200;
    await w.tick(1);
    assert.equal(w.stored.size, 1);
    assert.equal(w.sent.length, 2);
  });

  it('starts at most two books a tick', async () => {
    const w = world(['a', 'b', 'c', 'd', 'e']);
    w.api.finish = false;
    await w.tick(1);
    assert.equal(w.sent.length, 2);
    await w.tick(1);
    assert.equal(w.sent.length, 4);
  });
});

describe('⚠️ a submit whose answer was lost', () => {
  it('is adopted when the batch turns out to exist', async () => {
    const w = world(['alpha']);
    w.api.mode = 'lost';
    await w.tick(1);
    w.api.mode = 'ok';
    assert.equal(w.sent.length, 1);
    await w.tick(3);
    assert.equal(w.sent.length, 1, 'nothing is sent while the question is open');
    w.sent[0]!.ended = true;
    await w.tick(1, RECONCILE_AFTER_MS);
    await w.tick(4);
    assert.equal(w.stored.size, 1);
    assert.equal(w.sent.length, 2, 'the lost batch and the combine');
  });

  it('is not sent again while an unknown batch from that moment is still running', async () => {
    const w = world(['alpha']);
    w.api.mode = 'lost';
    await w.tick(1);
    w.api.mode = 'ok';
    await w.tick(5, RECONCILE_AFTER_MS);
    assert.equal(w.sent.length, 1);
  });

  it('is sent again only once the list shows no such batch', async () => {
    const w = world(['alpha']);
    w.api.mode = 'never';
    await w.tick(1);
    w.api.mode = 'ok';
    await w.tick(1);
    assert.equal(w.sent.length, 0);
    await w.tick(6, RECONCILE_AFTER_MS);
    assert.equal(w.stored.size, 1);
  });

  it('survives the object dying between the POST and the write', async () => {
    const w = world(['alpha']);
    const create = w.deps.batches.create;
    w.deps.batches.create = async (r) => {
      await create(r);
      throw new Error('evicted');
    };
    await assert.rejects(w.tick(1));
    w.t.now += 120_000;
    w.deps.batches.create = create;
    w.sent[0]!.ended = true;
    await w.tick(8, RECONCILE_AFTER_MS);
    assert.equal(w.stored.size, 1);
    assert.equal(w.sent.length, 2);
  });

  it('⚠️ and a crash after the results are read does not charge them twice', async () => {
    const w = world(['alpha']);
    await w.tick(1);
    const commit = w.store.commit;
    w.store.commit = async () => {
      throw new Error('evicted');
    };
    await assert.rejects(w.tick(1));
    w.store.commit = commit;
    await w.tick(4);
    assert.equal((await w.status()).spent_usd_total, 0.0015);
  });
});

describe('answers that are not summaries', () => {
  it('⚠️ a cut-off reply is retried for that section only, and is still paid for', async () => {
    const w = world(['alpha']);
    w.books.get('alpha')!.chapters = [chapter(1, 0, ['a'.repeat(200_000)]), chapter(2, 1, ['b'.repeat(200_000)])];
    w.api.outcome = (id) => (/_r1_s1$/.test(id) ? { stop_reason: 'max_tokens' } : {});
    await w.tick(6);
    assert.deepEqual(w.sent.map((b) => b.requests.length), [2, 1, 1]);
    assert.equal(w.stored.size, 1);
    assert.equal((await w.status()).spent_usd_total, 0.003);
  });

  it('a book that keeps failing is set aside, and tried again a week later', async () => {
    const w = world(['alpha']);
    w.api.outcome = () => ({ type: 'errored', text: '', stop_reason: null, usage: {} });
    await w.tick(30);
    assert.equal(w.sent.length, 3);
    const s = await w.status();
    assert.equal(s.books_set_aside, 1);
    assert.equal(s.spent_usd_total, 0, 'errored requests are not billed');
    w.api.outcome = () => ({});
    w.t.now += 7 * 24 * 3600_000;
    await w.tick(5);
    assert.equal(w.stored.size, 1);
  });

  it('a refusal retries that book once on the fallback; refused there too, it is set aside, and not the others', async () => {
    const w = world(['alpha', 'beta']);
    w.api.outcome = (id) => (w.sentFor('alpha').some((r) => r.custom_id === id) ? { stop_reason: 'refusal', text: 'I can’t' } : {});
    await w.tick(10);
    assert.deepEqual([...w.stored.keys()], ['beta']);
    const alpha = w.sentFor('alpha');
    assert.equal(alpha.length, 2, 'Haiku once, the fallback once');
    assert.equal(alpha[1]!.params.model, SUMMARY_FALLBACK_MODEL);
    assert.equal((await w.status()).books_set_aside, 1);
    assert.match((await w.status()).last_error ?? '', /both models declined/);
  });

  it('🔴 owner 2026-12-26 "i want it fixed": Haiku declines, the fallback writes it, and it is stored', async () => {
    const w = world(['alpha']);
    w.api.outcome = (id) => {
      const r = w.sentFor('alpha').find((x) => x.custom_id === id);
      return r && r.params.model !== SUMMARY_FALLBACK_MODEL ? { stop_reason: 'refusal' } : {};
    };
    await w.tick(10);
    assert.equal(w.stored.size, 1);
    const fallback = w.sentFor('alpha').filter((r) => r.params.model === SUMMARY_FALLBACK_MODEL);
    assert.ok(fallback.length >= 1);
    // Adaptive thinking is always on for the fallback: no `thinking` field, low effort.
    assert.equal('thinking' in fallback[0]!.params, false);
    assert.deepEqual(fallback[0]!.params.output_config, { effort: 'low' });
    assert.equal((w.stored.get('alpha') as { model: string }).model, SUMMARY_FALLBACK_MODEL);
    assert.equal((await w.status()).books_set_aside, 0);
  });

  it('a previously declined book goes to the FRONT of the queue', async () => {
    const w = world(['alpha', 'beta', 'zeta']);
    w.data.set('gsum:skip:zeta', { pack_etag: 'etag-zeta', why: 'failed', reason: DECLINED_REASON, at: 0, retry_at: null });
    await w.tick(1);
    assert.ok(w.sentFor('zeta').length >= 1, 'zeta started on the first tick despite sorting last');
  });

  it('a book declined BEFORE the fallback existed gets one more go, on the fallback', async () => {
    const w = world(['alpha']);
    w.data.set('gsum:skip:alpha', { pack_etag: 'etag-alpha', why: 'failed', reason: DECLINED_REASON, at: 0, retry_at: null });
    await w.tick(10);
    assert.equal(w.stored.size, 1);
    assert.equal(w.sentFor('alpha')[0]!.params.model, SUMMARY_FALLBACK_MODEL);
  });

  it('🔴 owner 2026-12-26 "Retry it with logging": each refusal\'s category is kept, logged and shown', async () => {
    const w = world(['alpha']);
    w.api.outcome = (id) => {
      const r = w.sentFor('alpha').find((x) => x.custom_id === id);
      const cat = r?.params.model === SUMMARY_FALLBACK_MODEL ? 'general_harms' : null;
      return { stop_reason: 'refusal', text: '', refusal: { category: cat, explanation: cat ? 'Flagged as harmful.' : null } };
    };
    await w.tick(10);
    const skip = w.data.get('gsum:skip:alpha') as { reason: string; refusals: { model: string; category: string | null }[] };
    assert.equal(skip.reason, BOTH_DECLINED_REASON);
    assert.deepEqual(skip.refusals.map((r) => [r.model, r.category]), [[SUMMARY_MODEL, null], [SUMMARY_FALLBACK_MODEL, 'general_harms']]);
    assert.equal(w.logs.filter((l) => l.evt === 'gabi_summary_refused').length, 2);
    const err = (await w.status()).last_error ?? '';
    assert.match(err, /no category.*general_harms — Flagged as harmful\./);
    assert.doesNotMatch(err, /alpha/);
  });

  it('a book both models declined before reasons were kept gets ONE more go, from Haiku; then it stays aside', async () => {
    const w = world(['alpha']);
    w.data.set('gsum:skip:alpha', { pack_etag: 'etag-alpha', why: 'failed', reason: BOTH_DECLINED_REASON, at: 0, retry_at: null });
    w.data.set('gsum:meta', { books_failed: 1 });
    w.api.outcome = () => ({ stop_reason: 'refusal', text: '', refusal: { category: 'general_harms', explanation: null } });
    await w.tick(10);
    const models = w.sentFor('alpha').map((r) => r.params.model);
    assert.deepEqual(models, [SUMMARY_MODEL, SUMMARY_FALLBACK_MODEL]);
    assert.equal((await w.status()).books_set_aside, 1, 'counted once, not twice');
    w.t.now += 30 * 24 * 3600_000;
    await w.tick(10);
    assert.equal(w.sentFor('alpha').length, 2, 'recorded now, so not tried again');
  });

  it('the fallback is priced at its own rate, with no long-prompt tier', () => {
    assert.equal(usageUsd({ input_tokens: 200_000, output_tokens: 1_000 }, SUMMARY_FALLBACK_MODEL), (200_000 * 1.0 + 1_000 * 5.0) / 1_000_000);
  });

  it('⚠️ a refused key or spend limit stops the tick and is not held against the books', async () => {
    const w = world(['alpha', 'beta', 'gamma']);
    w.api.mode = 'refused';
    await w.tick(10);
    const s = await w.status();
    assert.equal(s.books_set_aside, 0);
    assert.match(s.last_error ?? '', /HTTP 400/);
    w.api.mode = 'ok';
    await w.tick(10);
    assert.equal(w.stored.size, 3);
  });

  it('one unreadable pack does not block the rest', async () => {
    const w = world(['alpha', 'beta']);
    const source = w.deps.library.source;
    w.deps.library.source = async (id) =>
      id === 'alpha' ? { ok: false, status: 502, error: 'pack_unreadable', message: 'damaged' } : source(id);
    await w.tick(6);
    assert.deepEqual([...w.stored.keys()], ['beta']);
  });
});

// ── money ───────────────────────────────────────────────────────────────────

describe('⚠️ the dollar ceiling', () => {
  it('turns work away BEFORE it is sent, counting everything still out', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `b${String(i).padStart(2, '0')}`);
    const w = world(ids, { GABI_SUMMARIES_MAX_USD: '0.01' });
    w.api.finish = false;
    await w.tick(10);
    const s = await w.status();
    assert.ok(w.sent.length > 0 && w.sent.length < 12, `sent ${w.sent.length}`);
    assert.ok(s.spent_usd_this_month + s.reserved_usd <= 0.01);
    assert.match(s.says, /this month’s spending ceiling/);
    // The same test as the estate probe's D6: a setting named ..._USD reads as money there.
    assert.doesNotMatch(s.says, /usd|\$\s*\d/i);

    // And however it plays out, the total never passes it.
    w.api.finish = true;
    await w.tick(200);
    const end = await w.status();
    assert.ok(end.spent_usd_this_month <= 0.01, `spent ${end.spent_usd_this_month}`);
    assert.ok(w.stored.size < 12);

    const before = w.sent.length;
    await w.tick(20);
    assert.equal(w.sent.length, before);
    w.vars.GABI_SUMMARIES_MAX_USD = '1';
    await w.tick(20);
    assert.equal(w.stored.size, 12);
  });

  it('only the word "none" removes it, and a job stopped at a ceiling carries on', async () => {
    assert.equal(maxUsd({ GABI_SUMMARIES_MAX_USD: 'none' }), null);
    assert.equal(maxUsd({ GABI_SUMMARIES_MAX_USD: ' None ' }), null);
    for (const v of ['non', 'no', 'unlimited', 'null']) assert.equal(maxUsd({ GABI_SUMMARIES_MAX_USD: v }), 0);

    const ids = Array.from({ length: 12 }, (_, i) => `b${String(i).padStart(2, '0')}`);
    const w = world(ids, { GABI_SUMMARIES_MAX_USD: '0.01' });
    await w.tick(200);
    assert.ok(w.stored.size < 12);
    assert.match((await w.status()).says, /spending ceiling/);

    w.vars.GABI_SUMMARIES_MAX_USD = 'none';
    await w.tick(200);
    const end = await w.status();
    assert.equal(w.stored.size, 12);
    assert.equal(end.max_usd_per_month, null);
    assert.ok(end.spent_usd_this_month > 0.01, 'what was spent is still recorded');
    assert.doesNotMatch(end.says, /ceiling/);
  });

  it('a ceiling of zero sends nothing', async () => {
    const w = world(['alpha'], { GABI_SUMMARIES_MAX_USD: 'lots' });
    await w.tick(3);
    assert.equal(w.sent.length, 0);
    assert.equal((await w.status()).books_started, 0);
  });
});

describe('⚠️ the ceiling is per calendar month', () => {
  const ids = Array.from({ length: 12 }, (_, i) => `b${String(i).padStart(2, '0')}`);
  const lateJanuary = () => {
    const w = world(ids, { GABI_SUMMARIES_MAX_USD: '0.01' });
    w.t.now = Date.parse('2027-01-31T06:00:00Z');
    return w;
  };
  const february = Date.parse('2027-02-01T00:00:00Z');

  it('a new month restores the room, on its first tick and with no var change', async () => {
    const w = lateJanuary();
    await w.tick(200);
    const jan = await w.status();
    assert.equal(jan.month, '2027-01');
    assert.ok(jan.spent_usd_this_month > 0 && jan.spent_usd_this_month <= 0.01);
    assert.match(jan.says, /this month’s spending ceiling/);
    const sent = w.sent.length;

    w.t.now = february - 60_000;
    await w.tick(1, 60_000);
    assert.equal(w.sent.length, sent, 'a minute early is still January');
    await w.tick(1);
    assert.ok(w.sent.length > sent);
    const feb = await w.status();
    assert.equal(feb.month, '2027-02');
    assert.equal(feb.spent_usd_this_month, 0);
    assert.equal(feb.spent_usd_total, jan.spent_usd_total, 'the total never resets');

    await w.tick(200);
    const end = await w.status();
    assert.ok(end.spent_usd_this_month > 0 && end.spent_usd_this_month <= 0.01);
  });

  it('⚠️ work still out from last month goes on counting in the new one', async () => {
    const w = lateJanuary();
    w.api.finish = false;
    await w.tick(10);
    const sent = w.sent.length;
    const { reserved_usd } = await w.status();
    assert.ok(sent > 0 && reserved_usd > 0);

    w.t.now = february;
    await w.tick(20);
    assert.equal(w.sent.length, sent, 'an empty month is not free room while January is unpaid');

    // It is charged to the month it comes back in, and that month keeps its cap.
    w.api.finish = true;
    await w.tick(200);
    const feb = await w.status();
    assert.ok(feb.spent_usd_this_month > 0 && feb.spent_usd_this_month <= 0.01, `spent ${feb.spent_usd_this_month}`);
    assert.equal(feb.spent_usd_total, feb.spent_usd_this_month);
  });

  it('a new month does not lift the sample', async () => {
    const w = world(ids, { GABI_SUMMARIES_SAMPLE: '2' });
    await w.tick(20);
    w.t.now = february;
    await w.tick(20);
    assert.equal(w.stored.size, 2);
  });
});

describe('⚠️ the sample', () => {
  it('stops after its books, shows the projection, and waits for the var', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `b${String(i).padStart(2, '0')}`);
    const w = world(ids, { GABI_SUMMARIES_SAMPLE: '5' });
    await w.tick(40);
    assert.equal(w.stored.size, 5);
    const named = w.logs.filter((l) => l.evt === 'gabi_summary_stored').map((l) => l.book_id);
    assert.deepEqual(named.sort(), [...w.stored.keys()].sort(), 'the log says which books to go and read');
    // Spread over the sizes, not the first five.
    assert.ok(w.stored.has([...w.stored.keys()].sort().at(-1)!) && [...w.stored.keys()].some((k) => k > 'b14'));
    const s = await w.status();
    // 5 books, $0.0015 each for 1,000 bytes; 20,000 bytes in all.
    assert.equal(s.projected_usd_all_books, 0.03);
    assert.match(s.says, /sample is finished.*"all"/s);
    const sent = w.sent.length;
    await w.tick(50);
    assert.equal(w.sent.length, sent);

    w.vars.GABI_SUMMARIES_SAMPLE = 'all';
    await w.tick(40);
    assert.equal(w.stored.size, 20);
  });

  it('counts books started, so failures cannot stretch it', async () => {
    const w = world(['a', 'b', 'c', 'd'], { GABI_SUMMARIES_SAMPLE: '2' });
    w.api.outcome = () => ({ stop_reason: 'refusal' });
    await w.tick(20);
    assert.equal((await w.status()).books_started, 2);
    assert.match((await w.status()).says, /no book succeeded/);
  });
});

describe('afterwards', () => {
  it('picks up a newly packed book, and does not list the shelf every two minutes to do it', async () => {
    const w = world(['alpha']);
    await w.tick(5);
    const listed = w.shelf.backlogs;
    await w.tick(5);
    assert.equal(w.shelf.backlogs, listed);
    w.books.set('newer', book('newer'));
    w.t.now += BACKLOG_IDLE_MS;
    await w.tick(5);
    assert.ok(w.stored.has('newer'));
  });
});

// ── the dark postures ───────────────────────────────────────────────────────

describe('⚠️ off and shadow spend nothing', () => {
  it('off touches nothing at all, not even storage', async () => {
    const w = world(['alpha'], { GABI_SUMMARIES: 'off' });
    await w.tick(3);
    assert.deepEqual([w.shelf.backlogs, w.shelf.sources, w.sent.length, w.commits()], [0, 0, 0, 0]);
  });

  it('shadow logs the plan, calls no batch route, and leaves "on" a clean start', async () => {
    const w = world(['alpha', 'beta', 'gamma'], { GABI_SUMMARIES: 'shadow' });
    const real = w.deps.batches;
    w.deps.batches = new Proxy({} as BatchApi, {
      get: () => () => assert.fail('shadow reached the Batches API'),
    });
    await w.tick(5);
    assert.equal(w.logs.length, 2, 'two books, once per half hour');
    assert.deepEqual(Object.keys(w.logs[0]!).sort(), ['book_id', 'evt', 'sections', 'text_bytes', 'worst_case_usd']);
    const s = await w.status();
    assert.ok((s.shadow_worst_case_usd_all_books ?? -1) >= 0);
    assert.equal(s.books_started, 0);

    w.deps.batches = real;
    w.vars.GABI_SUMMARIES = 'on';
    await w.tick(10);
    assert.equal(w.stored.size, 3);
  });
});

// ── what the world sees ─────────────────────────────────────────────────────

describe('health', () => {
  it('⚠️ carries no book, no prompt and no text', async () => {
    const w = world(['alpha', 'beta']);
    w.api.outcome = () => ({ stop_reason: 'refusal', text: 'SECRET-REPLY' });
    await w.tick(3);
    const out = JSON.stringify(await w.status());
    assert.doesNotMatch(out, /alpha|beta|SECRET|gs1_|summarise this/i);
    assert.match(out, /declined/);
  });

  /** The object, answering with everything it knows. */
  async function withObject(over: Partial<Env> = {}) {
    const w = world(['alpha', 'beta', 'gamma'], { GABI_SUMMARIES_SAMPLE: '2', GABI_SUMMARIES_MAX_USD: '7.77' });
    await w.tick(10);
    const full = await w.status();
    assert.ok(full.spent_usd_total > 0 && (full.projected_usd_all_books ?? 0) >= 0);
    const stub = { fetch: async () => Response.json(full) };
    const env = {
      DISCORD_PUBLIC_KEY: 'x', GABI_SUMMARIES: 'on', GABI_SUMMARY_TOOL: 'on',
      GABI_GATEWAY: { idFromName: () => 'x', get: () => stub }, ...over,
    } as unknown as Env;
    return { full, env };
  }

  it('⚠️ the public row shows the job and not one amount', async () => {
    const { full, env } = await withObject();
    const row = ((await (await app.request('/api/health', {}, env)).json()) as { gabi_summaries: Record<string, unknown> }).gabi_summaries;
    assert.deepEqual(Object.keys(row).sort(), [...PUBLIC_STATUS_FIELDS, 'ready', 'tool_offered'].sort());
    assert.equal(row.books_done, 2);
    assert.equal(row.tool_offered, true);
    assert.doesNotMatch(JSON.stringify(row), /usd|\$|dollar|7\.77|token/i);
    assert.ok(!Object.values(row).includes(full.spent_usd_total));
  });

  it('⚠️ no sentence it can say names an amount', async () => {
    const w = world(['alpha'], { GABI_SUMMARIES_MAX_USD: '0' });
    await w.tick(2);
    assert.match((await w.status()).says, /ceiling/);
    for (const v of [{}, { GABI_SUMMARIES: 'off' }, { GABI_SUMMARIES: 'shadow' }, { GABI_SUMMARIES_SAMPLE: '0' }]) {
      Object.assign(w.vars, v);
      assert.doesNotMatch((await w.status()).says, /\$\s*\d|\d+\.\d\d/);
    }
  });

  it('⚠️ the amounts are the owner’s: nobody else, not even an estate admin', async () => {
    const { full, env } = await withObject({ FIREBASE_PROJECT_ID: 'p', OWNER_EMAILS: 'owner@example.com' });
    const ask = async (over: Partial<Env>) => {
      const original = globalThis.fetch;
      // An admin role read would go out here. The owner check must come first.
      globalThis.fetch = (async () => assert.fail('it went looking for a role')) as typeof fetch;
      try {
        const res = await app.request('/admin/gabi/summaries', {}, { ...env, ...over });
        return { status: res.status, body: (await res.json()) as Record<string, unknown> };
      } finally {
        globalThis.fetch = original;
      }
    };
    const as = (email: string) => ({ ENVIRONMENT: 'development', DEV_EMAIL: email });

    const nobody = await ask({});
    assert.equal(nobody.status, 401);
    const other = await ask(as('admin@example.com'));
    assert.equal(other.status, 403);
    for (const r of [nobody, other]) {
      assert.ok(r.body.message);
      assert.doesNotMatch(JSON.stringify(r.body), /usd/);
    }
    assert.equal((await ask({ ...as('owner@example.com'), OWNER_EMAILS: undefined })).status, 403, 'no owner set is nobody');

    const owner = await ask(as('owner@example.com'));
    assert.equal(owner.status, 200);
    assert.equal(owner.body.spent_usd_total, full.spent_usd_total);
    assert.equal(owner.body.max_usd_per_month, 7.77);
    assert.equal(owner.body.projected_usd_all_books, full.projected_usd_all_books);
  });

  it('the live route answers in words with no object bound, and names the token only as present or not', async () => {
    const res = await app.request('/api/health', {}, { DISCORD_PUBLIC_KEY: 'x', ESTATE_APP_TOKEN_SUMMARIES: 'shh-value' });
    const body = (await res.json()) as { gabi_summaries: { posture: string; ready: boolean; says: string } };
    assert.equal(body.gabi_summaries.posture, 'off');
    assert.equal(body.gabi_summaries.ready, false);
    assert.ok(body.gabi_summaries.says);
    assert.doesNotMatch(JSON.stringify(body), /shh-value/);
  });
});

describe('the cron', () => {
  const run = async (env: Partial<Env>) => {
    const paths: string[] = [];
    const waits: Promise<unknown>[] = [];
    const stub = { fetch: async (u: string) => (paths.push(new URL(u).pathname), Response.json({})) };
    await app0.scheduled(
      {} as ScheduledController,
      { ...env, GABI_GATEWAY: { idFromName: () => 'x', get: () => stub } } as unknown as Env,
      { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as unknown as ExecutionContext,
    );
    await Promise.all(waits);
    return paths;
  };
  it('⚠️ the job and the Discord half are switched separately', async () => {
    assert.deepEqual(await run({}), []);
    assert.deepEqual(await run({ GABI_SUMMARIES: 'on' }), ['/summaries/tick']);
    assert.deepEqual(await run({ GABI_MENTIONS: 'on' }), ['/start', '/conv/sweep']);
    assert.deepEqual(await run({ GABI_MENTIONS: 'on', GABI_SUMMARIES: 'shadow' }), ['/summaries/tick', '/start', '/conv/sweep']);
  });
});

// ── the credential seam ─────────────────────────────────────────────────────

describe('⚠️ the credentials', () => {
  it('live in summaries-exec.ts and nowhere else, and never the books token', () => {
    const CREDENTIALS = [/ESTATE_APP_TOKEN/, /ANTHROPIC_API_KEY/, /FIREBASE_SERVICE_ACCOUNT/, /DISCORD_BOT_TOKEN/, /\bfetch\(/];
    for (const c of CREDENTIALS) assert.doesNotMatch(src('src/summaries.ts'), c);
    const exec = src('src/summaries-exec.ts');
    assert.match(exec, /ESTATE_APP_TOKEN_SUMMARIES/);
    assert.doesNotMatch(exec, /ESTATE_APP_TOKEN_BOOKS|ESTATE_APP_TOKEN_DISCORD/);
    for (const f of ['book-knowledge-exec', 'delegated-exec', 'estate-docs-exec', 'memory-exec', 'shelf-exec', 'tool-exec', 'gateway']) {
      assert.doesNotMatch(src(`src/${f}.ts`), /ESTATE_APP_TOKEN_SUMMARIES/, f);
    }
    assert.doesNotMatch(src('src/summaries.ts'), /GABI_CHAT_MODEL/);
  });

  it('each goes only to its own host, and a missing one is no port at all', async () => {
    const calls: { url: string; headers: Headers; method: string }[] = [];
    const spy = (async (u: string, init: RequestInit = {}) => {
      calls.push({ url: String(u), headers: new Headers(init.headers), method: init.method ?? 'GET' });
      return Response.json({ id: 'msgbatch_1', processing_status: 'in_progress', data: [], has_more: false });
    }) as unknown as typeof fetch;
    const env = { ESTATE_APP_TOKEN_SUMMARIES: 'tok', ANTHROPIC_API_KEY_GABI: 'key' } as Env;
    const lib = makeSummaryLibrary(env, spy)!;
    const api = makeBatchApi(env, spy)!;
    await lib.backlog();
    await lib.source('a-book');
    await lib.store('a-book', {});
    await api.create([]);
    await api.status('msgbatch_1');
    for (const c of calls) {
      const ours = c.url.startsWith('https://audiobook-api.heygabi.ai/');
      assert.equal(c.headers.get('authorization'), ours ? 'Bearer tok' : null);
      assert.equal(c.headers.get('x-api-key'), ours ? null : 'key');
      if (!ours) {
        assert.match(c.url, /^https:\/\/api\.anthropic\.com\/v1\/messages\/batches/);
        assert.equal(c.headers.get('anthropic-version'), '2026-10-21');
      }
    }
    assert.deepEqual(calls.map((c) => c.method), ['GET', 'GET', 'PUT', 'POST', 'GET']);
    assert.equal(makeSummaryLibrary({} as Env), null);
    assert.equal(makeBatchApi({} as Env), null);
  });
});

describe('the wire', () => {
  const api = (respond: (url: string) => Response | Promise<Response>) =>
    makeBatchApi({ ANTHROPIC_API_KEY_GABI: 'key' } as Env, (async (u: string) => respond(String(u))) as unknown as typeof fetch)!;

  it('⚠️ a 4xx was not created; a 5xx, a timeout or a mangled answer might have been', async () => {
    const created = async (respond: () => Response | Promise<Response>) => {
      const r = await api(respond).create([]);
      return r.ok ? 'yes' : r.created;
    };
    assert.equal(await created(() => Response.json({ error: { type: 'rate_limit_error' } }, { status: 429 })), 'no');
    assert.equal(await created(() => new Response('', { status: 529 })), 'unknown');
    assert.equal(await created(() => new Response('', { status: 408 })), 'unknown');
    assert.equal(await created(() => Promise.reject(new Error('timeout'))), 'unknown');
    assert.equal(await created(() => new Response('{')), 'unknown');
  });

  it('⚠️ an error never carries the API’s own message, which can quote the request', async () => {
    const r = await api(() =>
      Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'bad: SECRET-PROSE' } }, { status: 400 }),
    ).create([]);
    assert.ok(!r.ok);
    assert.equal(r.message, 'Sending a batch was refused (HTTP 400, invalid_request_error).');
  });

  it('reads the documented results line, whatever block comes first', () => {
    const row = parseResultLine(
      '{"custom_id":"x","result":{"type":"succeeded","message":{"content":[{"type":"thinking","thinking":""},{"type":"text","text":"Hi"}],"stop_reason":"end_turn","usage":{"input_tokens":11,"output_tokens":36}}}}',
    );
    assert.deepEqual(row, { custom_id: 'x', type: 'succeeded', stop_reason: 'end_turn', refusal: null, text: 'Hi', usage: { input_tokens: 11, output_tokens: 36 } });
    assert.equal(parseResultLine('{"custom_id":"y","result":{"type":"expired"}}')?.type, 'expired');
    // A refusal's stop_details: both null is a final answer, not a gap.
    const refused = parseResultLine(
      '{"custom_id":"z","result":{"type":"succeeded","message":{"content":[],"stop_reason":"refusal","stop_details":{"type":"refusal","category":"general_harms","explanation":"Flagged."},"usage":{}}}}',
    );
    assert.deepEqual(refused?.refusal, { category: 'general_harms', explanation: 'Flagged.' });
    const bare = parseResultLine('{"custom_id":"z","result":{"type":"succeeded","message":{"content":[],"stop_reason":"refusal","stop_details":{"category":null,"explanation":null}}}}');
    assert.deepEqual(bare?.refusal, { category: null, explanation: null });
  });

  it('⚠️ a batch list that cannot be read to the window’s edge is a failure, never "none"', async () => {
    const at = (s: string) => Date.parse(s);
    const from = at('2027-01-02T00:00:00Z');
    const pages: Record<string, unknown> = {
      '': { data: [{ id: 'new', created_at: '2027-01-03T00:00:00Z', processing_status: 'ended' }], has_more: true, last_id: 'new' },
      new: {
        data: [
          { id: 'ours', created_at: '2027-01-02T00:05:00Z', processing_status: 'ended' },
          { id: 'old', created_at: '2027-01-01T00:00:00Z', processing_status: 'ended' },
        ],
        has_more: true,
        last_id: 'old',
      },
    };
    const found = await api((u) => Response.json(pages[new URL(u).searchParams.get('after_id') ?? ''])).createdBetween(from, from + 600_000);
    assert.deepEqual(found, { ok: true, batches: [{ id: 'ours', ended: true }] });
    const endless = await api(() => Response.json(pages[''])).createdBetween(from, from + 600_000);
    assert.equal(endless.ok, false);
  });

  it('the first id comes from one line, however long the file', async () => {
    let pulled = 0;
    const stream = new ReadableStream({
      pull(c) {
        pulled += 1;
        c.enqueue(new TextEncoder().encode(`{"custom_id":"id${pulled}","result":{"type":"expired"}}\n`));
      },
    });
    assert.deepEqual(await api(() => new Response(stream)).firstCustomId('b'), { ok: true, customId: 'id1' });
    assert.ok(pulled < 10);
  });
});
