/**
 * GET /api/search?q=… — the as-you-type search behind the apex's box, now
 * VISIBILITY-SCOPED (estate design §4.5).
 *
 * ⚠️ Mounted BEFORE the requireEstateMember() blanket, BY NAME (conformance
 * §8.2 #3's named-exception rule, the push-routes precedent) — because this
 * is the one read that must answer the ANONYMOUS internet: §4.5's rule gives
 * an absent/invalid token the public slice ({audiobook}), never a 401. The
 * searchScope() middleware resolves EVERY caller to a visibility set (the
 * revoked to {}), and the scan below touches only rows whose source sits in
 * that set — so the SQL is the scope, and out-of-scope titles never reach the
 * ranker, the universe counts, or the wire.
 *
 * Everything else about the search is unchanged from read.ts's original: a
 * scored SCAN of the in-scope rows (~2,300 at full scope — deliberately no
 * FTS, no extra index); ranking and the §8 carve-out argument live in
 * search.ts; an unfoldable QUERY is not refused (the raw display-title lane
 * still finds the Korean rows, §3.1's own path).
 *
 * ⚠️ `source` (added for the search-normalization component, 2026-08-15):
 * an optional NARROWING query param — `library`|`library2`|`game`|`audiobook`|`all` —
 * for a per-site scope preset (e.g. the library app only ever wants its own
 * shelf). It can only ever narrow the caller's own visibility, never widen
 * it: the requested source is intersected with `scope` from searchScope(),
 * so a stranger who asks for `source=library` gets an honest empty answer,
 * not a peek. `scope` in the response reflects what was ACTUALLY searched
 * after narrowing — the SQL is still the scope, same rule as before.
 */

import { Hono, type Handler } from 'hono';
import type { Catalog } from '@platform/estate-auth';
import type { Env } from './env.js';
import { searchIndex, type SearchRow } from './search.js';
import { searchScope, type ScopeVariables } from './middleware/scope.js';
import { universeIndex } from './universes-data.js';

/** The same reader columns as read.ts — all display data, default-deny. */
const ENTRY_COLS =
  'source, source_id, title, creator, title_fold, work_fold, universe, series, series_slug, series_index, year, publisher, format, kind, parent_source_id, cover_url, detail_url, pushed_at';

/**
 * Catalog (visibility vocabulary, §4.5) ↔ entry.source (push vocabulary).
 * They differ in exactly one place — games↔game — and this map is the one
 * spot that knows it.
 */
const SOURCE_FOR_CATALOG: Record<Catalog, string> = {
  audiobook: 'audiobook',
  library: 'library',
  games: 'game',
  // The second library instance (0007) — padhard, `library_catalog`'s
  // `[env.friend]`. ⚠️ FEDERATED 2026-09-05: `library2` is now a real push
  // source (`rows.ts` SOURCES, `INDEX_PUSH_TOKEN_LIBRARY2`), so this entry
  // stopped being a fail-closed placeholder and started matching rows the
  // moment padhard's first snapshot landed. Nothing else about it changed:
  // `vis_library2` is still `DEFAULT 0` and hand-granted (auth-worker
  // migration 0007), so the SQL below still admits her shelf only to callers
  // who actually hold the grant.
  library2: 'library2',
  // ⚠️ `ebooks` (0008) is the ONE catalog with no source of its own, and that
  // is why sourcesForScope() filters. Ebook rows are pushed by the audiobook
  // pipeline under source 'audiobook' with `format: 'ebook'` (that repo's
  // app/index_push.py: "'audiobook' the source means the household's shared
  // pool, and `format` carries the medium"). So ebook visibility is not a
  // SOURCE question — it is a FORMAT question inside the audiobook source,
  // answered by EBOOK_FORMAT below. Mapping it to '' keeps the
  // Record<Catalog, …> exhaustive without inventing a source that would match
  // nothing while looking exactly like a working scope entry.
  ebooks: '',
  // Jamie's two catalogs (2026-12-08, requests #4/#5). ⚠️ NOT YET PUSH SOURCES —
  // the index's entry.source CHECK, rows.ts SOURCES and the push tokens are the
  // owner's federation call. Until then these match no rows: the same
  // fail-closed placeholder library2 was before its federation. Each names the
  // word its Worker WILL push (resolveIndexSource ← ESTATE_APP).
  games2: 'games2',
  library3: 'library3',
};

export function sourcesForScope(scope: readonly Catalog[]): string[] {
  // '' is not a source — see SOURCE_FOR_CATALOG's `ebooks` note.
  return scope.map((c) => SOURCE_FOR_CATALOG[c]).filter((s) => s !== '');
}

/**
 * The `format` value ebook rows carry inside the `audiobook` source.
 *
 * ⚠️ THE HOLE THIS CLOSES, found and MEASURED 2026-08-17 while building the
 * ebook permission gate: `audiobook` is the estate's PUBLIC slice, so before
 * this line an ANONYMOUS caller's search returned every ebook row — title,
 * author, cover URL, and a deep link to the shelf — which is a complete
 * enumeration of the very shelf the gate exists to close. Gating the shelf
 * and leaving search open would have been a cosmetic gate.
 *
 * So the `ebooks` catalog admits ebook ROWS to a search exactly as it admits
 * a person to the shelf. A caller without it still gets the whole public
 * audiobook slice; only the ebook format drops out.
 */
export const EBOOK_FORMAT = 'ebook';

/** True when this caller may see ebook rows at all. */
export function scopeSeesEbooks(scope: readonly Catalog[]): boolean {
  return scope.includes('ebooks');
}

/** The reverse of SOURCE_FOR_CATALOG — entry.source vocabulary → Catalog. */
const CATALOG_FOR_SOURCE: Record<string, Catalog> = Object.fromEntries(
  (Object.entries(SOURCE_FOR_CATALOG) as [Catalog, string][])
    .filter(([, source]) => source !== '')
    .map(([catalog, source]) => [source, catalog]),
);

/**
 * The `source=` presets. ⚠️ `library2` joined 2026-09-05 with the federation:
 * padhard runs the SAME build as the main library Worker, so it sends the same
 * per-site preset, and a preset the route rejects is a 400 on a request the
 * caller was told to make. It can still only NARROW — the requested source is
 * intersected with the caller's own visibility below — so naming it here
 * grants nobody anything.
 */
const VALID_SOURCE_PARAMS = new Set(['audiobook', 'library', 'library2', 'game', 'library3', 'games2', 'all']);

export const searchRoutes = new Hono<{ Bindings: Env; Variables: ScopeVariables }>();

searchRoutes.use('*', searchScope());

/**
 * The search itself, with NO gate of its own — it reads `visibility` out of
 * the context and scopes its SQL to it, so whichever middleware stamped that
 * set decides what this can reach.
 *
 * ⚠️ Exported as a HANDLER (2026-08-23) so `/api/machine/search` mounts THIS
 * function and not a copy. `searchScope()` is mounted on `searchRoutes` and
 * would overwrite a machine caller's stamped visibility with the anonymous
 * public slice, which is exactly why the machine mount takes the handler
 * rather than re-mounting the router.
 */
export const searchHandler: Handler<{ Bindings: Env; Variables: ScopeVariables }> = async (c) => {
  const raw = c.req.query('q');
  if (raw === undefined || raw.trim() === '') {
    return c.json({ error: 'missing_query', usage: '/api/search?q=…' }, 400);
  }
  const query = raw.trim();
  if (query.length < 2) {
    // One character ranks half the estate — not a search, a shrug. The
    // client keeps typing; the refusal is polite and named.
    return c.json({ error: 'query_too_short', detail: 'type at least two characters and the search will run' }, 422);
  }

  const scope = c.get('visibility');
  if (scope.length === 0) {
    // The revoked, and the narrowed-to-{} (§4.5 mirrors them deliberately):
    // an honest empty answer with its reason — a 200, not an error, because
    // "you may search, and nothing is visible to you" is a true answer.
    return c.json({
      query,
      scope,
      books: [],
      games: [],
      universes: [],
      reason: 'no_catalogs_visible',
    });
  }

  // The `source` narrowing param — a per-site scope preset. It can only
  // subtract from `scope`, never add: a source outside the caller's own
  // visibility intersects to nothing, answered the same honest-empty way a
  // caller with no matches gets, not an error.
  const sourceParam = c.req.query('source');
  let sources = sourcesForScope(scope);
  let effectiveScope = scope;
  if (sourceParam !== undefined && sourceParam !== '') {
    const requested = sourceParam.trim().toLowerCase();
    if (!VALID_SOURCE_PARAMS.has(requested)) {
      return c.json(
        { error: 'invalid_source', detail: 'source must be one of audiobook, library, library2, game, or "all"' },
        400,
      );
    }
    if (requested !== 'all') {
      sources = sources.filter((s) => s === requested);
      const catalog = CATALOG_FOR_SOURCE[requested];
      effectiveScope = catalog && scope.includes(catalog) ? [catalog] : [];
    }
  }

  if (sources.length === 0) {
    // Not §4.5's "no_catalogs_visible" (that names an account-level state) —
    // this is "you asked for a shelf you cannot see", answered the same
    // shape as a query with no matches: an honest empty, no `reason`.
    return c.json({ query, scope: effectiveScope, books: [], games: [], universes: [] });
  }

  // ⚠️ The ebook carve-out — the SQL stays the scope (this route's whole
  // stance), so an out-of-scope ebook never reaches the ranker, the universe
  // counts, or the wire. Ebook rows ride the `audiobook` source with
  // `format = 'ebook'`, and `audiobook` is the PUBLIC slice; without this
  // clause an anonymous search enumerated the entire gated shelf. See
  // EBOOK_FORMAT's note for the measurement.
  const placeholders = sources.map(() => '?').join(', ');
  const binds: unknown[] = [...sources];
  let ebookClause = '';
  // ⚠️ Keyed on `scope` (the caller's own visibility), NOT `effectiveScope`.
  // The `source=` param narrows which SHELF is searched; ebooks live inside
  // the audiobook source, so reading the narrowed set here would hide a
  // permitted member's ebooks whenever they used the audiobook preset. This
  // clause exists to subtract from the UNPERMITTED, and nothing else.
  if (!scopeSeesEbooks(scope)) {
    ebookClause = ' AND (format IS NULL OR format != ?)';
    binds.push(EBOOK_FORMAT);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT ${ENTRY_COLS} FROM entry WHERE source IN (${placeholders})${ebookClause}`,
  )
    .bind(...binds)
    .all();

  // Universe counts inherit the scope for free: searchIndex counts from the
  // rows it is handed, and out-of-scope rows were never fetched — a
  // games-only member's "×31" counts 31 game rows, not 25 library ones.
  const found = searchIndex(query, (results ?? []) as unknown as SearchRow[], universeIndex);
  return c.json({ query, scope: effectiveScope, ...found });
};

searchRoutes.get('/', searchHandler);
