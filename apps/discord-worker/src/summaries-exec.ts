/**
 * **THE SUMMARY JOB'S CREDENTIAL SEAM**: the only module that sends
 * `ESTATE_APP_TOKEN_SUMMARIES`, and the only one that calls the Batches API.
 *
 * | Credential | Sent to | What it can do |
 * |---|---|---|
 * | `ESTATE_APP_TOKEN_SUMMARIES` | the audiobook Worker | read a whole pack with no reader named; write under `summaries/` |
 * | `ANTHROPIC_API_KEY_GABI` | api.anthropic.com | GABI's own key, by the owner's choice (2026-12-25) |
 *
 * ⚠️ It never touches `ESTATE_APP_TOKEN_BOOKS`. That one reads for a person; this
 * one reads for nobody, and either can be pulled without the other.
 *
 * ⚠️ No failure here carries a response body. The API can quote a request back in
 * an error, and the request is a novel.
 */

import type { Env } from './env.js';
import { audiobookApiBase } from './book-knowledge-exec.js';
import type {
  Backlog,
  BatchApi,
  BatchResult,
  BatchUsage,
  BookSource,
  PortFailure,
  SummaryLibrary,
  SummaryStore,
} from './summaries.js';

const API = 'https://api.anthropic.com/v1/messages/batches';
const API_VERSION = '2026-10-21';
const LIBRARY_TIMEOUT_MS = 60_000;
const API_TIMEOUT_MS = 60_000;
/** A few megabytes of upload. A timeout here is a lost answer, so it is long. */
const CREATE_TIMEOUT_MS = 120_000;

type Fetch = typeof fetch;

const errorWord = (v: unknown): string | undefined =>
  typeof v === 'string' && /^[a-z_]{1,60}$/.test(v) ? v : undefined;

async function failure(what: string, res: Response): Promise<PortFailure> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  const inner = body?.error;
  const error = errorWord(typeof inner === 'object' && inner ? (inner as { type?: unknown }).type : inner);
  return {
    ok: false,
    status: res.status,
    ...(error ? { error } : {}),
    message: `${what} was refused (HTTP ${res.status}${error ? `, ${error}` : ''}).`,
  };
}

const unreachable = (what: string): PortFailure => ({
  ok: false,
  status: 0,
  message: `${what} got no answer. That is an outage or a timeout.`,
});

// ---------------------------------------------------------------------------
// The audiobook Worker
// ---------------------------------------------------------------------------

export function makeSummaryLibrary(env: Env, doFetch: Fetch = fetch): SummaryLibrary | null {
  const token = env.ESTATE_APP_TOKEN_SUMMARIES;
  if (!token) return null;
  const base = audiobookApiBase(env);

  async function call(
    what: string,
    path: string,
    init: RequestInit = {},
  ): Promise<{ ok: true; body: Record<string, unknown> } | PortFailure> {
    try {
      const res = await doFetch(`${base}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json' },
        signal: AbortSignal.timeout(LIBRARY_TIMEOUT_MS),
      });
      if (!res.ok) return await failure(what, res);
      return { ok: true, body: (await res.json()) as Record<string, unknown> };
    } catch {
      return unreachable(what);
    }
  }

  return {
    async backlog() {
      const got = await call('Listing the books that need a summary', '/api/books/summary-pending');
      return got.ok ? { ok: true, backlog: got.body as unknown as Backlog } : got;
    },
    async source(bookId) {
      const got = await call(
        'Reading a book’s text',
        `/api/books/summary-source/${encodeURIComponent(bookId)}`,
      );
      return got.ok ? { ok: true, source: got.body as unknown as BookSource } : got;
    },
    async store(bookId, body) {
      const got = await call('Storing a summary', `/api/book/${encodeURIComponent(bookId)}/summary`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      return got.ok ? { ok: true } : got;
    },
  };
}

// ---------------------------------------------------------------------------
// The Message Batches API
// ---------------------------------------------------------------------------

interface WireBatch {
  id?: unknown;
  processing_status?: unknown;
  created_at?: unknown;
}

/** One results line. Text is read by block TYPE: a reply may open with another kind. */
export function parseResultLine(line: string): BatchResult | null {
  let row: {
    custom_id?: unknown;
    result?: {
      type?: unknown;
      message?: {
        content?: { type?: string; text?: string }[];
        stop_reason?: unknown;
        stop_details?: { category?: unknown; explanation?: unknown } | null;
        usage?: BatchUsage;
      };
    };
  };
  try {
    row = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof row.custom_id !== 'string') return null;
  const m = row.result?.message;
  return {
    custom_id: row.custom_id,
    type: typeof row.result?.type === 'string' ? row.result.type : 'unknown',
    stop_reason: typeof m?.stop_reason === 'string' ? m.stop_reason : null,
    // Why a refusal was a refusal. Both null is a final answer: no named category.
    refusal:
      m?.stop_reason === 'refusal'
        ? {
            category: typeof m.stop_details?.category === 'string' ? m.stop_details.category : null,
            explanation: typeof m.stop_details?.explanation === 'string' ? m.stop_details.explanation : null,
          }
        : null,
    text: (m?.content ?? [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join(''),
    usage: m?.usage ?? {},
  };
}

export function makeBatchApi(env: Env, doFetch: Fetch = fetch): BatchApi | null {
  const key = env.ANTHROPIC_API_KEY_GABI;
  if (!key) return null;
  const headers = { 'x-api-key': key, 'anthropic-version': API_VERSION, 'content-type': 'application/json' };
  const get = (url: string) => doFetch(url, { headers, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  const one = (id: string) => `${API}/${encodeURIComponent(id)}`;

  return {
    async create(requests) {
      const what = 'Sending a batch';
      let res: Response;
      try {
        res = await doFetch(API, {
          method: 'POST',
          headers,
          body: JSON.stringify({ requests }),
          signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
        });
      } catch {
        return { ...unreachable(what), created: 'unknown' };
      }
      // ⚠️ Only a 4xx is the API saying no. A 5xx may have made the batch first,
      // and so may a request timeout.
      if (!res.ok) {
        const no = res.status >= 400 && res.status < 500 && res.status !== 408;
        return { ...(await failure(what, res)), created: no ? 'no' : 'unknown' };
      }
      const body = (await res.json().catch(() => null)) as WireBatch | null;
      return typeof body?.id === 'string'
        ? { ok: true, id: body.id }
        : { ...unreachable(what), created: 'unknown' };
    },

    async status(id) {
      const what = 'Checking a batch';
      try {
        const res = await get(one(id));
        if (!res.ok) return await failure(what, res);
        return { ok: true, ended: ((await res.json()) as WireBatch).processing_status === 'ended' };
      } catch {
        return unreachable(what);
      }
    },

    async results(id) {
      const what = 'Collecting a batch’s results';
      try {
        const res = await get(`${one(id)}/results`);
        if (!res.ok) return await failure(what, res);
        const rows = (await res.text()).split('\n').filter((l) => l.trim()).map(parseResultLine);
        // ⚠️ A line that cannot be read hides both a summary and its cost.
        if (rows.includes(null)) return { ok: false, status: 502, message: `${what} returned a line that could not be read.` };
        return { ok: true, results: rows as BatchResult[] };
      } catch {
        return unreachable(what);
      }
    },

    async createdBetween(fromMs, toMs) {
      const what = 'Listing batches';
      const out: { id: string; ended: boolean }[] = [];
      let after = '';
      try {
        // Newest first. ⚠️ Running out of pages is a failure, not an empty answer:
        // "no such batch" is what lets the job send again.
        for (let page = 0; page < 20; page++) {
          const res = await get(`${API}?limit=100${after ? `&after_id=${encodeURIComponent(after)}` : ''}`);
          if (!res.ok) return await failure(what, res);
          const body = (await res.json()) as { data?: WireBatch[]; has_more?: boolean; last_id?: string | null };
          if (!Array.isArray(body.data)) return unreachable(what);
          let passed = false;
          for (const b of body.data) {
            const at = Date.parse(String(b.created_at));
            if (!Number.isFinite(at) || typeof b.id !== 'string') return unreachable(what);
            if (at < fromMs) passed = true;
            else if (at <= toMs) out.push({ id: b.id, ended: b.processing_status === 'ended' });
          }
          if (passed || !body.has_more) return { ok: true, batches: out };
          if (!body.last_id) return unreachable(what);
          after = body.last_id;
        }
        return { ok: false, status: 0, message: `${what} did not reach the end of the list.` };
      } catch {
        return unreachable(what);
      }
    },

    async firstCustomId(id) {
      const what = 'Looking at a batch';
      try {
        const res = await get(`${one(id)}/results`);
        if (!res.ok) return await failure(what, res);
        const reader = res.body?.pipeThrough(new TextDecoderStream()).getReader();
        let head = '';
        while (reader && !head.includes('\n')) {
          const { value, done } = await reader.read();
          if (done) break;
          head += value;
        }
        // It may be somebody else's batch and very large. One line is enough.
        await reader?.cancel().catch(() => undefined);
        const line = head.split('\n')[0] ?? '';
        if (!line.trim()) return { ok: true, customId: null };
        const row = parseResultLine(line);
        return row ? { ok: true, customId: row.custom_id } : unreachable(what);
      } catch {
        return unreachable(what);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Durable Object storage
// ---------------------------------------------------------------------------

export function durableStore(storage: DurableObjectStorage): SummaryStore {
  return {
    get: (key) => storage.get(key),
    list: (prefix) => storage.list({ prefix }),
    // ⚠️ Issued together with no await between them, which is what makes the
    // object's storage write them as one: all of it lands, or none.
    async commit(puts, deletes = []) {
      const writes: Promise<unknown>[] = [storage.put(puts)];
      if (deletes.length > 0) writes.push(storage.delete(deletes));
      await Promise.all(writes);
    },
  };
}
