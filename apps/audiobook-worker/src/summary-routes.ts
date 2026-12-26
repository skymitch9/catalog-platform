/**
 * **THE BOOK-SUMMARY ROUTES** (design: `docs/info/gabi-book-summaries-design.md`).
 *
 * ```
 *   GET /api/books/summary-pending          the job: which packs lack a summary
 *   GET /api/books/summary-source/:bookId   the job: one book's text by chapter
 *   PUT /api/book/:bookId/summary           the job: store the result
 *   GET /api/book/:bookId/summary           a reader: what their bound allows
 * ```
 *
 * ⚠️ **TWO GATES, AND THEY DO NOT OVERLAP.** The first three are a SERVICE's
 * routes: `ESTATE_APP_TOKEN_SUMMARIES` and nothing else. No signed-in person, no
 * development bypass and no `ESTATE_APP_TOKEN_BOOKS` bearer opens them, because
 * a whole-book read with no reader behind it is a bigger prize than anything the
 * books token can buy. The last one is a reader's route and carries exactly the
 * packs' own gate (`booksGate`: the books token plus a proven email, or a
 * signed-in member, resolved against `vis_ebooks`).
 */

import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import type { Env } from './env.js';
import {
  bearerMatches,
  BOOK_MSG,
  booksGate,
  packOrAnswer,
  parseBound,
  resolveBucket,
} from './book-routes.js';
import { isBookId, readPackFresh } from './book-packs.js';
import { boundVersionRefusal } from './book-retrieval.js';
import {
  boundSummary,
  MAX_SUMMARY_BODY_BYTES,
  parseSummaryBody,
  readSummary,
  sourceChapters,
  summaryBacklog,
  summaryMatchesPack,
  writeSummary,
} from './summary-store.js';

export const SUMMARY_MSG = {
  tokenUnset:
    'This Worker holds no summaries token, so it cannot serve the summary job. That is our ' +
    'configuration, not a decision about your request.',
  tokenWrong:
    'These routes belong to the estate’s own summary job and need its app token. A sign-in does not ' +
    'open them, and neither does the book-reading token.',
  noPack: 'There is no pack for that book, so there is nothing to summarise.',
  notSummarised:
    'I have read that one but nobody has written its summary yet. I can still search the text itself.',
  stale:
    'The summary I have for that one was written from an older copy of the text, so its places no ' +
    'longer line up and I will not use it. I can still search the text itself.',
  unreadable:
    'The stored summary for that one is damaged and I will not guess at it. I can still search the ' +
    'text itself.',
  tooLarge: 'That summary is far larger than a summary should be, so it was not stored.',
} as const;

/** ⚠️ Token only. There is deliberately no fallthrough to a second door. */
function summariesGate(): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    const expected = c.env.ESTATE_APP_TOKEN_SUMMARIES;
    if (!expected) {
      return c.json(
        {
          error: 'summaries_token_unset',
          detail: SUMMARY_MSG.tokenUnset,
          fix: 'wrangler secret put ESTATE_APP_TOKEN_SUMMARIES (the SAME value on estate-discord)',
        },
        503,
      );
    }
    if (!(await bearerMatches(c.req.header('authorization'), expected))) {
      return c.json({ error: 'unrecognised_app_token', detail: SUMMARY_MSG.tokenWrong }, 401);
    }
    return next();
  };
}

export const summaryRoutes = new Hono<{ Bindings: Env }>();

summaryRoutes.get('/api/books/summary-pending', summariesGate(), async (c) => {
  const resolved = resolveBucket(c);
  if ('response' in resolved) return resolved.response;
  try {
    const b = await summaryBacklog(resolved.bucket);
    return c.json({
      ok: true,
      packs: b.packs,
      summarised: b.summarised,
      total_text_bytes: b.total_text_bytes,
      text_bytes_estimated_for: b.text_bytes_estimated_for,
      unreadable_ids: b.unreadable_ids,
      pending: b.pending.map((p) => ({
        book_id: p.book_id,
        size_bytes: p.size_bytes,
        pack_etag: p.pack_etag,
        reason: p.reason,
      })),
    });
  } catch {
    return c.json({ error: 'book_text_store_unreachable', detail: BOOK_MSG.storeUnreachable }, 502);
  }
});

summaryRoutes.get('/api/books/summary-source/:bookId', summariesGate(), async (c) => {
  const resolved = resolveBucket(c);
  if ('response' in resolved) return resolved.response;
  const bookId = c.req.param('bookId');
  if (!isBookId(bookId)) return c.json({ error: 'bad_book_id', detail: BOOK_MSG.badBookId }, 400);

  const got = await readPackFresh(resolved.bucket, bookId);
  if (!got.ok) return packFailure(got.reason);
  const { pack } = got;

  // Lets the job see "already done" even if its own records were lost, so a
  // stored summary is never paid for twice.
  const stored = await readSummary(resolved.bucket, bookId);
  if (!stored.ok && stored.reason === 'store_unreachable') return packFailure('store_unreachable');

  return c.json({
    ok: true,
    book_id: pack.book_id,
    title: pack.title,
    source: pack.source,
    ingester_version: pack.ingester_version,
    text_sha256: pack.text_sha256 ?? null,
    text_bytes: pack.text_bytes ?? null,
    pack_etag: got.etag,
    summary_current: stored.ok && summaryMatchesPack(stored.summary, pack),
    chapters: sourceChapters(pack).map((ch) => ({
      index: ch.index,
      title: ch.title,
      first_ord: ch.first_ord,
      last_ord: ch.last_ord,
      chunks: ch.chunks.map((k) => ({ ord: k.ord, text: k.text })),
    })),
  });
});

summaryRoutes.put('/api/book/:bookId/summary', summariesGate(), async (c) => {
  const resolved = resolveBucket(c);
  if ('response' in resolved) return resolved.response;
  const bookId = c.req.param('bookId');
  if (!isBookId(bookId)) return c.json({ error: 'bad_book_id', detail: BOOK_MSG.badBookId }, 400);

  if (Number(c.req.header('content-length') ?? 0) > MAX_SUMMARY_BODY_BYTES) {
    return c.json({ error: 'summary_too_large', detail: SUMMARY_MSG.tooLarge }, 413);
  }
  const raw = await c.req.text();
  if (raw.length > MAX_SUMMARY_BODY_BYTES) {
    return c.json({ error: 'summary_too_large', detail: SUMMARY_MSG.tooLarge }, 413);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: 'bad_summary', detail: 'The body was not JSON.' }, 400);
  }

  const got = await readPackFresh(resolved.bucket, bookId);
  if (!got.ok) return packFailure(got.reason);
  const parsed = parseSummaryBody(body, got.pack, new Date().toISOString());
  if (!parsed.ok) return c.json({ error: parsed.error, detail: parsed.detail }, parsed.status);

  try {
    // ⚠️ Keyed by the id in the URL, which is the pack that was just checked.
    await writeSummary(resolved.bucket, { ...parsed.summary, book_id: bookId }, got.etag);
  } catch {
    return c.json({ error: 'book_text_store_unreachable', detail: BOOK_MSG.storeUnreachable }, 502);
  }
  return c.json({ ok: true, book_id: bookId, sections: parsed.summary.sections.length });
});

/** ⚠️ `vis_ebooks`, resolved per person, exactly like the packs. */
summaryRoutes.get('/api/book/:bookId/summary', booksGate(), async (c) => {
  const resolved = resolveBucket(c);
  if ('response' in resolved) return resolved.response;
  const bookId = c.req.param('bookId');
  if (!isBookId(bookId)) return c.json({ error: 'bad_book_id', detail: BOOK_MSG.badBookId }, 400);

  const parsedBound = parseBound(c);
  if ('response' in parsedBound) return parsedBound.response;
  const got = await packOrAnswer(c, resolved.bucket, bookId);
  if ('response' in got) return got.response;
  const refusal = boundVersionRefusal(got.pack, parsedBound.bound);
  if (refusal) return c.json({ error: 'bound_version_mismatch', detail: refusal }, 409);

  const stored = await readSummary(resolved.bucket, bookId);
  if (!stored.ok) {
    if (stored.reason === 'absent') {
      return c.json({
        ok: true,
        ingested: true,
        summarised: false,
        book_id: bookId,
        title: got.pack.title,
        detail: SUMMARY_MSG.notSummarised,
      });
    }
    return stored.reason === 'unreadable'
      ? c.json({ error: 'summary_unreadable', detail: SUMMARY_MSG.unreadable }, 502)
      : packFailure('store_unreachable');
  }
  if (!summaryMatchesPack(stored.summary, got.pack)) {
    return c.json({ error: 'summary_version_mismatch', detail: SUMMARY_MSG.stale }, 409);
  }

  const answer = boundSummary(got.pack, stored.summary, parsedBound.bound);
  return c.json({
    ok: true,
    ingested: true,
    summarised: true,
    book_id: bookId,
    title: got.pack.title,
    source: got.pack.source,
    ingester_version: got.pack.ingester_version,
    whole_book: answer.whole_book,
    sections: answer.sections.map((s) => ({
      first_chapter: s.first_chapter,
      last_chapter: s.last_chapter,
      first_chapter_title: s.first_chapter_title,
      last_chapter_title: s.last_chapter_title,
      last_ord: s.last_ord,
      splits_chapter: s.splits_chapter,
      summary: s.summary,
    })),
    sections_total: answer.sections_total,
    hidden_by_scope: answer.hidden_by_scope,
    scope: answer.scope,
  });
});

function packFailure(reason: 'absent' | 'unreadable' | 'store_unreachable'): Response {
  if (reason === 'absent') {
    return Response.json({ error: 'pack_absent', detail: SUMMARY_MSG.noPack }, { status: 404 });
  }
  return reason === 'unreadable'
    ? Response.json({ error: 'pack_unreadable', detail: BOOK_MSG.packUnreadable }, { status: 502 })
    : Response.json(
        { error: 'book_text_store_unreachable', detail: BOOK_MSG.storeUnreachable },
        { status: 502 },
      );
}
