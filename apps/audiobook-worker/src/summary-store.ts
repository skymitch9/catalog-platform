/**
 * **THE SUMMARY STORE: `ebooks-gated/summaries/{bookId}.json.gz`** and the pure
 * functions around it (design: `docs/info/gabi-book-summaries-design.md`).
 *
 * The rule everything here serves: **a summary is only ever used against the
 * exact pack it was written from.** An `ord` means nothing outside the chunking
 * that produced it, and a ceiling carried across a re-chunk once spoiled
 * twenty-eight chapters with no error anywhere (`book-retrieval.ts`). So:
 *
 *  - the PUT re-reads the CURRENT pack and refuses a summary made from another
 *    one, and it takes each section's chapter tags from the pack's own chapter
 *    table, never from the caller;
 *  - the GET compares `ingester_version` and `text_sha256` again before serving;
 *  - a pack with no `text_sha256` cannot be proved to match, so it is refused.
 */

import { gunzipJson, isBookId, PACK_INDEX_KEY, PACK_PREFIX } from './book-packs.js';
import {
  chapterOf,
  deOverlap,
  deriveCeiling,
  type BookPack,
  type DerivedScope,
  type ScopeBound,
} from './book-retrieval.js';

export const SUMMARY_PREFIX = 'summaries/';
/** The stored shape's own version. Bump it when a reader could misread an old one. */
export const SUMMARY_FORMAT = 1;

export const MAX_SUMMARY_SECTIONS = 200;
export const MAX_SECTION_SUMMARY_CHARS = 20_000;
export const MAX_WHOLE_SUMMARY_CHARS = 24_000;
/** The PUT body's ceiling. 200 short sections fit; a book does not. */
export const MAX_SUMMARY_BODY_BYTES = 2 * 1024 * 1024;

export interface SummarySection {
  /** Chapter indexes as the pack numbers them, inclusive. */
  first_chapter: number;
  last_chapter: number;
  first_chapter_title: string;
  last_chapter_title: string;
  /** Chunk ords, inclusive. ⚠️ `last_ord` is what the spoiler bound is compared to. */
  first_ord: number;
  last_ord: number;
  /** True when the section starts or ends inside a chapter (a very long one, split). */
  splits_chapter: boolean;
  summary: string;
}

export interface StoredSummary {
  format: number;
  book_id: string;
  title: string;
  source: string;
  ingester_version: number;
  text_sha256: string;
  model: string;
  generated_at: string;
  sections: SummarySection[];
  whole_book: string;
}

export function summaryKey(bookId: string): string {
  return `${SUMMARY_PREFIX}${bookId}.json.gz`;
}

/** Explicit gzip and no `content-encoding`, exactly like the packs. */
async function gzipJson(value: unknown): Promise<ArrayBuffer> {
  const body = new Response(JSON.stringify(value)).body as ReadableStream;
  return new Response(body.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
}

export type SummaryResult =
  | { ok: true; summary: StoredSummary }
  | { ok: false; reason: 'absent' | 'unreadable' | 'store_unreachable' };

function asSummary(v: unknown): StoredSummary | null {
  const s = v as Partial<StoredSummary> | null;
  if (!s || typeof s !== 'object') return null;
  if (s.format !== SUMMARY_FORMAT) return null;
  if (typeof s.ingester_version !== 'number' || typeof s.text_sha256 !== 'string') return null;
  if (typeof s.whole_book !== 'string' || !Array.isArray(s.sections)) return null;
  if (s.sections.some((x) => typeof x?.last_ord !== 'number' || typeof x?.summary !== 'string')) {
    return null;
  }
  return s as StoredSummary;
}

export async function readSummary(bucket: R2Bucket, bookId: string): Promise<SummaryResult> {
  let obj: R2ObjectBody | null;
  try {
    obj = await bucket.get(summaryKey(bookId));
  } catch {
    return { ok: false, reason: 'store_unreachable' };
  }
  if (!obj) return { ok: false, reason: 'absent' };
  try {
    const summary = asSummary(await gunzipJson(obj.body));
    return summary ? { ok: true, summary } : { ok: false, reason: 'unreadable' };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

/** ⚠️ Fails closed: a pack with no `text_sha256` matches nothing. */
export function summaryMatchesPack(
  summary: Pick<StoredSummary, 'ingester_version' | 'text_sha256'>,
  pack: BookPack,
): boolean {
  return (
    Boolean(pack.text_sha256) &&
    summary.text_sha256 === pack.text_sha256 &&
    summary.ingester_version === pack.ingester_version
  );
}

export async function writeSummary(
  bucket: R2Bucket,
  summary: StoredSummary,
  packEtag: string,
): Promise<void> {
  await bucket.put(summaryKey(summary.book_id), await gzipJson(summary), {
    httpMetadata: { contentType: 'application/gzip' },
    // What the listing compares, so finding work never opens a pack.
    customMetadata: { pack_etag: packEtag, format: String(SUMMARY_FORMAT) },
  });
}

// ---------------------------------------------------------------------------
// The source text
// ---------------------------------------------------------------------------

export interface SourceChapter {
  index: number;
  title: string;
  first_ord: number;
  last_ord: number;
  /** ⚠️ Each `text` is only what this chunk ADDS, so joining them in order with
   *  nothing in between gives the chapter back once. */
  chunks: { ord: number; text: string }[];
}

/** The pack by chapter, with the ingester's ~100-character overlap removed.
 *  Chunks never cross a chapter, so neither does the overlap. */
export function sourceChapters(pack: BookPack): SourceChapter[] {
  const byOrd = new Map(pack.chunks.map((c) => [c.ord, c.text]));
  return pack.chapters.map((ch) => {
    const chunks: { ord: number; text: string }[] = [];
    let prev: string | null = null;
    for (let ord = ch.first_chunk; ord <= ch.last_chunk; ord++) {
      const text = byOrd.get(ord);
      if (text === undefined) continue;
      chunks.push({ ord, text: prev === null ? text : deOverlap(prev, text).slice(prev.length) });
      prev = text;
    }
    return {
      index: ch.index,
      title: ch.title,
      first_ord: ch.first_chunk,
      last_ord: ch.last_chunk,
      chunks,
    };
  });
}

// ---------------------------------------------------------------------------
// The PUT's validation
// ---------------------------------------------------------------------------

export type ParsedSummary =
  | { ok: true; summary: StoredSummary }
  | { ok: false; error: string; detail: string; status: 400 | 409 };

const bad = (detail: string): ParsedSummary => ({ ok: false, error: 'bad_summary', detail, status: 400 });

/**
 * Turn the job's body into the stored record, or say what is wrong with it.
 * ⚠️ The caller supplies ords and prose only. Chapter tags come from the pack,
 * and the sections must cover every chunk once, in order, so a mislabelled
 * section cannot be stored and later served to someone who has not reached it.
 */
export function parseSummaryBody(body: unknown, pack: BookPack, nowIso: string): ParsedSummary {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== 'object') return bad('The body must be a JSON object.');
  if (!pack.text_sha256) {
    return {
      ok: false,
      error: 'pack_unversioned',
      detail:
        'That book’s pack carries no text_sha256, so a summary could never be proved to match it. ' +
        'Re-ingest the book first.',
      status: 409,
    };
  }
  if (b.ingester_version !== pack.ingester_version || b.text_sha256 !== pack.text_sha256) {
    return {
      ok: false,
      error: 'summary_version_mismatch',
      detail:
        'That summary was written from a different version of this book’s text than the one stored ' +
        'now. Its positions would point at the wrong places, so it was not stored. Read the source ' +
        'again and summarise that.',
      status: 409,
    };
  }
  if (typeof b.model !== 'string' || !b.model || b.model.length > 100) {
    return bad('model must name the model that wrote the summary.');
  }
  const whole = typeof b.whole_book === 'string' ? b.whole_book.trim() : '';
  if (!whole || whole.length > MAX_WHOLE_SUMMARY_CHARS) {
    return bad(`whole_book must be text of 1 to ${MAX_WHOLE_SUMMARY_CHARS} characters.`);
  }
  if (!Array.isArray(b.sections) || b.sections.length === 0 || b.sections.length > MAX_SUMMARY_SECTIONS) {
    return bad(`sections must hold 1 to ${MAX_SUMMARY_SECTIONS} entries.`);
  }

  const lastOrd = pack.chapters[pack.chapters.length - 1]?.last_chunk ?? -1;
  let expected = pack.chapters[0]?.first_chunk ?? 0;
  const sections: SummarySection[] = [];
  for (const raw of b.sections as Record<string, unknown>[]) {
    const first = raw?.first_ord;
    const last = raw?.last_ord;
    const text = typeof raw?.summary === 'string' ? raw.summary.trim() : '';
    if (!Number.isInteger(first) || !Number.isInteger(last)) {
      return bad('Every section needs a whole-number first_ord and last_ord.');
    }
    const [f, l] = [first as number, last as number];
    if (f !== expected || l < f) {
      return bad('The sections must cover the book once, in order, with no gap and no overlap.');
    }
    if (!text || text.length > MAX_SECTION_SUMMARY_CHARS) {
      return bad(`Every section summary must be text of 1 to ${MAX_SECTION_SUMMARY_CHARS} characters.`);
    }
    const from = chapterOf(pack, f);
    const to = chapterOf(pack, l);
    if (!from || !to) return bad('A section points outside this book’s chapters.');
    sections.push({
      first_chapter: from.index,
      last_chapter: to.index,
      first_chapter_title: from.title,
      last_chapter_title: to.title,
      first_ord: f,
      last_ord: l,
      splits_chapter: f !== from.first_chunk || l !== to.last_chunk,
      summary: text,
    });
    expected = l + 1;
  }
  if (expected !== lastOrd + 1) {
    return bad('The sections stop before the end of the book.');
  }

  return {
    ok: true,
    summary: {
      format: SUMMARY_FORMAT,
      book_id: pack.book_id,
      title: pack.title,
      source: pack.source,
      ingester_version: pack.ingester_version,
      text_sha256: pack.text_sha256,
      model: b.model,
      generated_at: nowIso,
      sections,
      whole_book: whole,
    },
  };
}

// ---------------------------------------------------------------------------
// The spoiler bound, applied to a stored summary
// ---------------------------------------------------------------------------

export interface BoundedSummary {
  /** The combined summary. ⚠️ Present ONLY for `whole_book`. */
  whole_book: string | null;
  /** Sections wholly inside the ceiling. Empty for `whole_book` (the combined
   *  summary answers that) and for `unknown`. */
  sections: SummarySection[];
  sections_total: number;
  hidden_by_scope: number;
  scope: DerivedScope;
}

/**
 * ⚠️ `deriveCeiling` answers `ceiling: null` for BOTH "read it all" and "nobody
 * said", so this branches on `from`, never on a null ceiling. With no bound at
 * all it returns no summary text: a passage search can hedge about how far you
 * have got, a summary IS the spoiler.
 */
export function boundSummary(pack: BookPack, stored: StoredSummary, bound: ScopeBound): BoundedSummary {
  const scope = deriveCeiling(pack, bound);
  const total = stored.sections.length;
  if (scope.from === 'whole_book') {
    return { whole_book: stored.whole_book, sections: [], sections_total: total, hidden_by_scope: 0, scope };
  }
  const ceiling = scope.ceiling;
  const sections =
    !scope.bounded || ceiling === null ? [] : stored.sections.filter((s) => s.last_ord <= ceiling);
  return {
    whole_book: null,
    sections,
    sections_total: total,
    hidden_by_scope: total - sections.length,
    scope,
  };
}

// ---------------------------------------------------------------------------
// What still needs a summary
// ---------------------------------------------------------------------------

export interface PendingSummary {
  book_id: string;
  size_bytes: number;
  pack_etag: string;
  reason: 'missing' | 'stale';
}

export interface SummaryBacklog {
  packs: number;
  summarised: number;
  pending: PendingSummary[];
  /** Text bytes across every pack: the index's own count where it has one, and
   *  the pack's gzip size times the measured ratio where it does not. */
  total_text_bytes: number;
  text_bytes_estimated_for: number;
  /**
   * Pack keys whose id fails `isBookId`, so `summary-source` would refuse them
   * (400 bad_book_id) on every tick, forever, without the job ever setting
   * them aside (seen 2026-12-26). Listed here and never offered as pending; a
   * person renames or removes the pack.
   */
  unreadable_ids: string[];
}

async function listAll(
  bucket: R2Bucket,
  prefix: string,
  withMeta: boolean,
): Promise<{ id: string; size: number; etag: string; meta: Record<string, string> }[]> {
  const rows: { id: string; size: number; etag: string; meta: Record<string, string> }[] = [];
  let cursor: string | undefined;
  // Asking for metadata can shorten a page, so this follows the cursor rather
  // than trusting a page size. Bounded, like the availability listing.
  for (let page = 0; page < 50; page++) {
    const listed = await bucket.list({
      prefix,
      limit: 1000,
      cursor,
      ...(withMeta ? { include: ['customMetadata'] as 'customMetadata'[] } : {}),
    });
    for (const obj of listed.objects) {
      const id = obj.key.slice(prefix.length).replace(/\.json\.gz$/, '');
      if (!id || id.startsWith('_')) continue;
      rows.push({ id, size: obj.size, etag: obj.etag, meta: obj.customMetadata ?? {} });
    }
    if (!listed.truncated) return rows;
    cursor = listed.cursor;
  }
  // ⚠️ A short list would make summarised books look missing, and missing books
  // get paid for again. Better no answer than that one.
  throw new Error('the summary listing did not finish');
}

/**
 * ⚠️ Always a fresh listing. The availability route's sixty-second lease would
 * go on calling a book "missing" for a minute after its summary was stored, and
 * here "missing" is an instruction to spend money.
 */
export async function summaryBacklog(bucket: R2Bucket): Promise<SummaryBacklog> {
  const [packs, summaries] = await Promise.all([
    listAll(bucket, PACK_PREFIX, false),
    listAll(bucket, SUMMARY_PREFIX, true),
  ]);

  let indexed: Record<string, { text_bytes?: unknown }> = {};
  try {
    const obj = await bucket.get(PACK_INDEX_KEY);
    if (obj) {
      const parsed = (await gunzipJson(obj.body)) as { books?: Record<string, { text_bytes?: unknown }> };
      indexed = parsed.books ?? {};
    }
  } catch {
    // The index only decorates; the sizes below stand in for it.
  }

  const have = new Map(summaries.map((s) => [s.id, s.meta]));
  const pending: PendingSummary[] = [];
  let knownText = 0;
  let knownGz = 0;
  let unknownGz = 0;
  let unknown = 0;
  const unreadable: string[] = [];
  for (const p of packs) {
    if (!isBookId(p.id)) {
      unreadable.push(p.id);
      continue;
    }
    const tb = indexed[p.id]?.text_bytes;
    if (typeof tb === 'number' && tb > 0) {
      knownText += tb;
      knownGz += p.size;
    } else {
      unknownGz += p.size;
      unknown += 1;
    }
    const meta = have.get(p.id);
    if (meta?.pack_etag === p.etag && meta?.format === String(SUMMARY_FORMAT)) continue;
    pending.push({
      book_id: p.id,
      size_bytes: p.size,
      pack_etag: p.etag,
      reason: meta ? 'stale' : 'missing',
    });
  }
  // With no index at all, 2.9 stands in for the ratio of text to gzip (English
  // prose; a guess, and `text_bytes_estimated_for` says how many books lean on it).
  const ratio = knownGz > 0 ? knownText / knownGz : 2.9;
  pending.sort((a, b) => a.book_id.localeCompare(b.book_id));
  return {
    packs: packs.length,
    summarised: packs.length - pending.length - unreadable.length,
    pending,
    total_text_bytes: Math.round(knownText + unknownGz * ratio),
    text_bytes_estimated_for: unknown,
    unreadable_ids: unreadable.sort(),
  };
}
