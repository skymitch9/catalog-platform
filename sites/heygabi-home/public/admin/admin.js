/**
 * admin.js — the estate member directory page at heygabi.ai/admin.
 *
 * Thin by design: every decision (who may call, what a status transition
 * means, the never-delete rule, the OWNER_EMAILS break-glass) lives in the
 * auth Worker (catalog-platform/apps/auth-worker). This page signs in,
 * sends the Firebase ID token as a bearer, and renders what the APIs say.
 *
 * ## Federation, not centralization (estate-auth-design.md §1.2/§4.5)
 *
 * One row per person shows three different kinds of fact, each fetched from
 * and written to the system that owns it:
 *
 *   - estate STATUS (pending/approved/revoked) + approver — the auth Worker
 *   - per-catalog VISIBILITY (which shelves their search sees) — also the
 *     auth Worker (§4.5; the stored set, canonical order)
 *   - per-app ROLES — each app's OWN /api/admin surface, in each app's OWN
 *     vocabulary, verbatim: library `owner|manager|reader|pending`, games
 *     `owner|manager|rater|viewer|pending`. ⚠️ `reader` ≠ `viewer` — the
 *     dropdowns list what each endpoint answers and never translate.
 *     ⚠️ THREE app Workers now, not two (2026-08-16): `library2` — the
 *     second library instance at `padhard.heygabi.ai` ("Sam's library",
 *     `library_catalog`'s `[env.friend]`) — runs the SAME Worker code as
 *     library.heygabi.ai, so it answers the same `/api/admin/users` with the
 *     same vocabulary and the same apex-only CORS lock. It is a fourth
 *     managed site here, not a special case: same dropdown, same
 *     strictly-beneath granting (enforced by `canGrantRole` in that repo's
 *     `@lc/core`, server-side), same owner-auto-max rendering. The estate
 *     never redefines what a role means there. The
 *     AUDIOBOOK catalog (world-readable site) grew rules-enforced site
 *     roles 2026-08-14 and was extended 2026-08-16 to the full estate role
 *     LADDER (ROLES.md §1, audiobook_catalog repo — read-only reference):
 *     `guest < member < contributor < moderator < admin < owner`,
 *     cumulative — each role includes everything beneath it. Renamed
 *     mid-build from `viewer`/`reader` (owner decision — those read as
 *     near-synonyms and collided with Google Drive's own vocabulary).
 *     ⚠️ the `member` ROLE (may download) is NOT the same thing as an
 *     "estate member" (approved in the estate directory, the badge/status
 *     column elsewhere on this page) — an approved estate member can still
 *     hold no audiobook role at all (`guest`). `guest` is never stored
 *     (no row = guest) and `owner` is DB-only (no UI/API path ever touches
 *     it — this page cannot grant, revoke, or even display an editable
 *     control for it). They live in ITS system — Firestore
 *     site_roles docs — federated here through the auth Worker's
 *     /api/estate/site-roles (the Worker holds the service account;
 *     browsers can neither list nor write those docs). The Worker enforces
 *     "grant only strictly beneath your own role" server-side; this page
 *     mirrors that by only offering roles GET /site-roles's `grantable`
 *     array names — a row the caller may not touch renders read-only
 *     rather than a dropdown that would just be refused on submit. The full
 *     ladder + what each role does is fetched from
 *     GET /api/estate/site-roles/tree and rendered near the top of the page
 *     (the owner's "role tree map" ask) rather than hardcoded here.
 *
 * The page also offers ADD MEMBER BY EMAIL (POST /api/estate/users, origin
 * 'manual') so pre-seeding a person before their first sign-in never needs
 * a script — the owner's UI-first rule, 2026-08-14.
 *
 * A per-app fetch failure degrades to that app's cell reading "unreachable";
 * the directory and every other column keep working.
 *
 * The APIs:
 *   auth.heygabi.ai (CORS locked to https://heygabi.ai):
 *     GET  /api/estate/users               → { users: [...] }  (pending first)
 *     POST /api/estate/users/:id/status    { status: 'approved' | 'revoked' }
 *     POST /api/estate/users/:id/approver  { is_approver: boolean }
 *     POST /api/estate/users/:id/visibility { visibility: ['audiobook', ...] }
 *     GET  /api/estate/site-roles/tree     → { ladder, grantFloor, capabilities }
 *                                             — the role ladder + capability map
 *   library.heygabi.ai + boardgames.heygabi.ai + padhard.heygabi.ai (same
 *   CORS lock, each app's own `manageUsers` gate — this page holds no
 *   credential; the caller's own bearer must hold that capability THERE to
 *   change anything there. The owner is in `padhard`'s own OWNER_EMAILS
 *   (`library_catalog` wrangler.toml `[env.friend].vars`), which is what
 *   makes his bearer work on her instance):
 *     GET   /api/admin/users               → { app, roles, users: [{id,email,displayName,role}] }
 *     PATCH /api/admin/users/:id/role      { role: <one of that app's roles> }
 *
 * ⚠️ Because every Worker's CORS names https://heygabi.ai exactly, this page
 * does not work from www.heygabi.ai or a local file. That is the Workers'
 * config being right, not a bug here — the page says so instead of failing
 * mutely.
 *
 * ## ⚠️ THE INTERACTION GRAMMAR — TWO GESTURES, AND ONLY TWO
 *
 * Owner order 2026-08-17, verbatim: *"auth setting has too many different auth
 * setting experiences, sometimes we double click to confirm sometimes we use
 * the drop down."* He was right, and the count was four: a visibility checkbox
 * wrote the instant it was ticked; the library/games/Sam's-library dropdowns
 * wrote the instant they changed (and said so by CLEARING the status line, i.e.
 * silently); the audiobook dropdown staged and needed a two-tap apply button;
 * and the estate buttons were one-tap for Approve and two-tap for everything
 * else. Four gestures for one job — "change what this person may do".
 *
 * Every control on this page is now one of exactly two:
 *
 *   1. GRANT-CLASS — a `visible` box, any site's role dropdown, on EVERY site.
 *      Touching it changes NOTHING: it stages (the control is outlined, the
 *      card counts the unsaved edits) and ONE `Save permissions` button, which
 *      APPEARS on that person's card the moment anything in it changes,
 *      commits the lot and says in words what changed.
 *
 *      ⚠️ The owner settled this shape himself, 2026-08-17, from the live page:
 *      *"how come only audiobooks and ebooks have set role? I thought we were
 *      normalizing this. either they all have set role for each site or none. I
 *      think you should do a confirm/save button and no set role button for
 *      each role. have the save button appear on each persons box when a change
 *      is made."* So: no per-row apply button anywhere, one per-card Save, and
 *      it is hidden until there is something to save.
 *
 *      Per MEMBER rather than per row is also the only correct shape: POST
 *      /visibility takes the WHOLE canonical set, not a delta, so a per-row
 *      Save would silently commit another row's staged boxes.
 *   2. STATUS-CLASS — Approve, Revoke, Make/Remove approver, Make/Remove
 *      devops, Give/Remove dev access (0011, 2026-08-17 — it joined this class
 *      rather than inventing a third gesture, which is the whole point of the
 *      grammar). All two-tap (confirmBtn): first tap arms, second writes, and it
 *      disarms itself after 4s. ⚠️ Approve was one-tap until 2026-08-17. It
 *      changed not because approving got riskier but because "which buttons
 *      need two taps" was one more thing to know — and the standing owner
 *      order of 2026-08-15 already put make-approver and make-devops (both
 *      additive, both low-stakes) on two taps, so "only destructive things
 *      confirm" was never the live rule and could not be made into one
 *      without overturning that order.
 *
 * Anything that is NOT a control is WORDED and says why: an owner's rank
 * (.perm-owner), a rung above your grant power or a site with no row for this
 * person yet (.perm-note), a site whose Worker did not answer (.perm-warn),
 * a capability held implicitly — devops/approver already see the dev
 * environments, so their card states that instead of drawing a Give-dev-access
 * button that could not change the answer (.user-fact + the same two classes).
 * Never a disabled dropdown — a greyed control reads as "something you could
 * enable", and there is nothing to enable.
 *
 * ⚠️ NOT ONE BYTE OF THE WIRE CHANGED IN THIS RESHAPE. The same four
 * endpoints, the same bodies, the same canonical visibility array, the same
 * per-app vocabularies. Only when the write happens, and how it is announced.
 * A new control on this page picks one of the two gestures; it does not invent
 * a third (docs/access/estate-auth.md §9).
 *
 * ## THE DIRECTORY IS THREE COLLAPSIBLE SECTIONS (2026-08-17)
 *
 * Owner, from the live page: *"i revoked access to an account on /admin, its
 * still in the list, lets move these to a revoked section, lets also make the
 * effort to have a pending area too while we're in here. make pending, revoked,
 * and current members list all collapsable."*
 *
 * Current members (approved) · Pending · Revoked, in that order, each a native
 * <details> carrying a live count, each holding the SAME `li.user` cards as
 * before. See DIRECTORY_GROUPS / directorySection() / renderFilteredList().
 *
 * Three things about it are worth knowing before touching it:
 *
 *   - It is a REGROUPING, not a redesign. No card, badge, dropdown, Save
 *     button, dev-access button or owner fact changed; the two gestures above
 *     are untouched and so is every endpoint.
 *   - The MOVE is free. A status write already went through mutate() →
 *     loadDirectory() → renderFilteredList(), so approving or revoking someone
 *     re-fetches and re-deals the sections on the refresh cycle the page has
 *     always run. Nothing moves a card by hand, which is what keeps the
 *     sections honest: they are the server's `status` column, dealt out.
 *   - Filters and sort are unchanged and still run over the WHOLE directory.
 *     The status FILTER survives on purpose (it narrows to one section and is
 *     the only way to see a status alone), and an emptied section says so in
 *     words rather than claiming the estate is empty.
 */

import { handleRedirectResult, idToken, signIn, signOutUser, watchAuth } from '../assets/estate-auth.js';
import { confirmBtn } from '../assets/estate-controls.js';
// The sealed Claude key (design §6). ⚠️ THE SAME MODULE the "+" form uses —
// one sealing routine, one public key, one home. Two copies would be two
// chances to get the envelope wrong and the drifted one would be this page,
// which is exercised least.
import { SealError, sealSecret, sealSupported } from '../assets/catalog-seal.js';
// The estate catalog registry — the NAMES only. See CATALOG_LABELS below for
// the line this page deliberately does NOT cross.
import { loadCatalogs } from '../assets/catalog-registry.js';
// The catalog VOCABULARY — generated at build time from
// packages/estate-auth/src/visibility.ts, never fetched. See the block comment
// on CATALOGS below for why a permissions surface must not take this from the
// registry the way it takes its labels.
import { CATALOGS } from './catalogs.generated.js';

const AUTH_ORIGIN = 'https://auth.heygabi.ai';
const CANONICAL_ORIGIN = 'https://heygabi.ai';

/**
 * §4.5's canonical catalog order — never re-sorted, never duplicated.
 * `library2` (0007) is the second library instance — visibility DEFAULTS TO 0
 * there, so every row renders it unchecked until deliberately granted.
 *
 * ✅ **NO LONGER A HAND-KEPT THIRD COPY (2026-09-06).** This was
 * `const CATALOGS = ['audiobook', …]` typed out here — survey §3.1's "third
 * in-repo copy" of `packages/estate-auth/src/visibility.ts`'s array. It is now
 * GENERATED from that one source by `node scripts/gen-admin-catalogs.mjs` and
 * kept honest by `scripts/test/admin-catalogs-generated-parity.test.mjs`, which
 * regenerates it and diffs — so the copy cannot drift, and `npm test` runs
 * before every deploy of this site.
 *
 * ⚠️ **IT IS A BUILD-TIME SYNC AND NOT A `GET /api/catalogs` FETCH, and that is
 * deliberate rather than lazy.** The reasoning that justified the hand copy is
 * still exactly right and is now served properly: this is a PERMISSIONS
 * surface, that array decides which visibility grants render, and the registry
 * is a NAME service cached ten minutes upstream with two isolates free to
 * disagree inside that window (`catalog-registry.md` §8 — fine for a name,
 * never for a permission). Driving the checkbox set from a runtime fetch would
 * let a stale or unreachable directory silently remove an admin's ability to
 * grant or revoke a catalog. What changed is the copy, not the posture.
 *
 * The import itself sits with the others at the top of the file; this comment
 * stays where the array used to be, because this is where a reader looking for
 * the catalog vocabulary will come.
 */

/**
 * UI labels only — the wire vocabulary stays the CATALOGS keys above.
 *
 * ⚠️ PLURAL AND CAPITALISED, owner order 2026-08-17: *"instead of a new line
 * for ebooks in the auth page, just make it Audiobook/Ebooks. also they should
 * both be plural."* `Ebooks` was already plural and capitalised, so the sweep
 * brought the rest of the display names into line with it rather than the other
 * way round. `Library` stays singular — it is the name of one shelf, and
 * "Libraries" would describe something that does not exist here.
 *
 * ⚠️ DISPLAY ONLY. The keys are the persisted/site vocabulary (`audiobook`,
 * `ebooks`, `library2`, …) and are never renamed: they are what the visibility
 * array stores, what `data-cat` carries, and what the auth Worker validates.
 */
const CATALOG_LABELS = {
  audiobook: 'Audiobooks',
  library: '!Sky',
  games: '!Sky',
  // ⚠️ "Sam's library" until 2026-09-05 — one of SEVEN disagreeing spellings of
  // this one shelf across the estate (survey F2), and not what she or the
  // registry calls it. Corrected here as well as replaced below, so the
  // outage fallback and the live answer say the same thing. "Samantha" since
  // 2026-09-27 (migration 0023), then "Diva" by owner order 2026-12-30.
  library2: 'Diva',
  ebooks: 'Ebooks',
  // Jamie's two catalogs, provisioned 2026-12-08 — the request rows' display names.
  games2: 'Jamie',
  library3: 'Jamie',
};

/**
 * Two sites may share one name on purpose (`!Sky` and `Jamie` are each a book
 * shelf AND a games shelf), so the page groups them under these headings and
 * says the kind wherever a name stands alone (owner, 2026-12-31: "I can't tell
 * which one is which"). The names themselves stay bare. A catalog with no kind
 * here is the shared audiobook/ebook site.
 */
const SITE_KINDS = { library: 'Books', library2: 'Books', library3: 'Books', games: 'Games', games2: 'Games' };

/** A site's name outside its heading: `Books: !Sky`. */
function siteName(id) {
  const label = CATALOG_LABELS[id] || id;
  return SITE_KINDS[id] ? `${SITE_KINDS[id]}: ${label}` : label;
}

/** Catalog ids as one grouped line: `Shared audiobooks · Books: !Sky, Diva · Games: !Sky`. */
function groupedNames(ids) {
  const groups = new Map();
  for (const id of ids) {
    const kind = SITE_KINDS[id] ?? '';
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(CATALOG_LABELS[id] || id);
  }
  return ['', 'Books', 'Games']
    .filter((kind) => groups.has(kind))
    .map((kind) => `${kind ? `${kind}: ` : ''}${groups.get(kind).join(', ')}`)
    .join(' · ');
}

/**
 * 🔴 THE REGISTRY SUPPLIES THE NAMES AND NOTHING ELSE ON THIS PAGE, and the
 * line is drawn deliberately.
 *
 * The labels above are overwritten in place from `GET /api/catalogs` before the
 * first render, so this page stops being an eighth spelling of two libraries.
 *
 * ⚠️ BUT `CATALOGS` STAYS HAND-KEPT AND IS **NOT** REGISTRY-DRIVEN. This is a
 * PERMISSIONS surface: that array decides which visibility grants render, and
 * the registry is a NAME service cached ten minutes upstream, with two isolates
 * free to disagree inside that window (catalog-registry.md §8, which says in as
 * many words: fine for a name, never for a permission). Driving the checkbox
 * set from it would mean a stale or unreachable directory could silently remove
 * an admin's ability to grant or revoke a catalog — an access surface failing
 * closed on a cache miss. The canonical array is `packages/estate-auth`'s and
 * this is its third in-repo copy; consolidating THAT is survey §3.1's own item
 * and is a sync-script job, not a fetch.
 *
 * So: unreachable registry ⇒ the words above, which are correct today; every
 * control still renders and every grant still works.
 */
const registryReady = loadCatalogs().then((r) => {
  if (!r.ok) return r;
  for (const cat of r.catalogs) {
    if (Object.prototype.hasOwnProperty.call(CATALOG_LABELS, cat.id)) CATALOG_LABELS[cat.id] = cat.label;
  }
  // The two names written into admin/index.html by hand. Same rule as the
  // labels: the markup carries a fallback, the registry overwrites it.
  for (const el of document.querySelectorAll('[data-catalog-id]')) {
    const cat = r.catalogs.find((c) => c.id === el.getAttribute('data-catalog-id'));
    if (cat) el.textContent = cat.label;
  }
  return r;
});

/**
 * The catalogs that share ONE row (owner order 2026-08-17). Audiobooks and
 * Ebooks are one surface — the same site, the same `site_roles` ladder — and
 * ebook visibility is simply a second grant on it, so two lines describing one
 * thing was two places to look for one answer. The row shows both visibility
 * boxes beside the single role dropdown that governs both.
 *
 * ⚠️ Order matters twice over: it is the order the boxes render in AND the
 * order the label is joined in ("Audiobooks/Ebooks"), and both keys must stay
 * inside CATALOGS so the save keeps posting §4.5's canonical set.
 */
const MERGED_ROW = ['audiobook', 'ebooks'];

/**
 * The app Workers with roles to federate, in §4.5's canonical CATALOGS order
 * minus `audiobook` (whose roles come from the auth Worker's site-roles
 * federation instead; roleCell() renders both kinds from one function).
 *
 * ⚠️ `library2` appends LAST and never moves — the canonical order is
 * load-bearing across repos. It is `library_catalog`'s `[env.friend]`
 * deploy: the SAME Worker code at a different hostname with its own D1, so
 * `/api/admin/users` answers the identical `{ app, roles, users }` shape and
 * the identical apex-only CORS lock. Nothing special-cases it.
 *
 * `seedGap: false` on library2 is deliberate and is the ONE difference (see
 * renderSeedGaps): her roster is HER household's, not a subset of ours, so
 * "listed there but not in the estate directory" is the normal state there
 * rather than a seed that missed someone. Flagging it would be a warning
 * that can never be cleared.
 */
/* ⚠️ `label` is a GETTER on each row, so it follows CATALOG_LABELS once the
   registry lands. A plain string would be read at module-evaluation time —
   before the fetch — and would freeze the fallback into the page. The KEYS and
   ORIGINS stay hand-written: they are wiring (which Worker to ask, at which
   host), not names, and the canonical order across repos is load-bearing. */
const APPS = [
  { key: 'library', get label() { return CATALOG_LABELS.library; }, origin: 'https://library.heygabi.ai', seedGap: true },
  { key: 'games', get label() { return CATALOG_LABELS.games; }, origin: 'https://boardgames.heygabi.ai', seedGap: true },
  { key: 'library2', get label() { return CATALOG_LABELS.library2; }, origin: 'https://padhard.heygabi.ai', seedGap: false },
  // Jamie's two instances (2026-12-08; rows here since 2026-12-30). seedGap is
  // false for library2's reason: that roster is another household's.
  { key: 'games2', get label() { return CATALOG_LABELS.games2; }, origin: 'https://bamie-games.heygabi.ai', seedGap: false },
  { key: 'library3', get label() { return CATALOG_LABELS.library3; }, origin: 'https://bamie.heygabi.ai', seedGap: false },
];

/**
 * ⚠️ THE ROW LIST — ONE SHAPE, USED THREE TIMES (owner order 2026-08-17: "maybe
 * just make a full permission map after normalizing everything").
 *
 * These rows are the page's spine. The SAME list, in the SAME order, drives:
 *   - every member's permission grid (permGrid),
 *   - the "Permission map" disclosure at the top (renderPermissionMap),
 *   - and the order the filter chips and the per-site role filters read in.
 * That is what makes the map and the live grid look like each other, which is
 * the whole ask: the page should read like docs/info/role-capability-map.md,
 * but for this person, right now.
 *
 * `catKeys` is a LIST because one row can cover more than one visibility grant
 * — Audiobooks/Ebooks is one site behind one ladder with two grants on it
 * (f7697f4, owner order the same day). `roleSource` says which federation
 * answers the row's role: the auth Worker's site-roles ladder, or that app's
 * own /api/admin surface in its own vocabulary.
 */
/* ⚠️ Same getter rule as APPS, and for the same reason — `label:
   CATALOG_LABELS.library` was evaluated once, at module load, so the registry
   could never reach these three rows. The merged row keeps its own hand-written
   name: "Audiobooks/Ebooks" describes a ROW covering two catalogs behind one
   role ladder (owner order 2026-08-17), which is not a fact the registry
   carries and not a catalog's label. */
const SITE_ROWS = [
  { id: 'audiobook', label: 'Audiobooks/Ebooks', catKeys: MERGED_ROW, roleSource: 'audiobook' },
  { id: 'library', get label() { return CATALOG_LABELS.library; }, catKeys: ['library'], roleSource: 'app' },
  { id: 'library2', get label() { return CATALOG_LABELS.library2; }, catKeys: ['library2'], roleSource: 'app' },
  { id: 'library3', get label() { return CATALOG_LABELS.library3; }, catKeys: ['library3'], roleSource: 'app' },
  { id: 'games', get label() { return CATALOG_LABELS.games; }, catKeys: ['games'], roleSource: 'app' },
  { id: 'games2', get label() { return CATALOG_LABELS.games2; }, catKeys: ['games2'], roleSource: 'app' },
];

/** A row's name outside its heading. The merged audiobook row names itself. */
function rowName(row) {
  return SITE_KINDS[row.id] ? siteName(row.id) : row.label;
}

/** Walk SITE_ROWS, calling `heading('Books')` / `heading('Games')` as each group starts. */
function forEachRowByKind(heading, each) {
  let kind = '';
  for (const row of SITE_ROWS) {
    const next = SITE_KINDS[row.id] ?? '';
    if (next && next !== kind) heading(next);
    kind = next;
    each(row);
  }
}

/**
 * What each rung MEANS, one line each — the derived capability column, and the
 * "grants" column of every app ladder in the top map.
 *
 * ⚠️ COPIED FROM docs/info/role-capability-map.md (the owner-approved,
 * NORMATIVE map, verified against source 2026-08-17), not invented here. The
 * audiobook/ebooks row prefers the LIVE summary the auth Worker sends with its
 * ladder (GET /site-roles/tree) and only falls back to this; the app rows have
 * no such endpoint, so this is what they get.
 *
 * ⚠️ KEYED BY THE WORD, and every site's OWN words are listed, because this
 * page never translates a vocabulary (§1.2). A rung this map has no line for
 * renders WITHOUT a meaning rather than a guessed one — an unavailable fact is
 * reported unavailable, never filled in with something plausible.
 */
const RUNG_MEANINGS = {
  guest: 'looks — sees whatever visibility opens, changes nothing.',
  member: 'participates — their own ratings, reviews, TBR and notes, and may retract them.',
  contributor: 'builds the catalog — edits works/editions/copies, curates the wishlist, uploads, free barcode scans.',
  moderator: 'spends and moderates — photo scans and paid research (both bill), others’ notes, running a club.',
  admin: 'runs people — approves members and changes roles; on Audiobooks/Ebooks this is also the download rung.',
  owner: 'the recovery identity — max everywhere, forced by OWNER_EMAILS at sign-in.',
  // The older per-app words. Listed because those Workers still answer them;
  // listing them is not translating them.
  manager: 'runs that site — its catalog and its people.',
  reader: 'looks, and tracks their own reading.',
  viewer: 'looks.',
  rater: 'looks, and rates.',
  pending: 'nothing yet — waiting on a decision there.',
  none: 'no site role — a guest: looks at whatever visibility opens.',
};

/**
 * The rung at which downloading an ebook file becomes possible.
 *
 * ⚠️ A DOCUMENTED CONSTANT, NOT A GUESS: `download` floors at `admin` in
 * apps/audiobook-worker/src/capabilities.ts (pinned by that repo's
 * capabilities.test.ts) and is the ⚠️-marked row of
 * docs/info/role-capability-map.md. The ladder endpoint answers per-rung
 * summaries but not capability FLOORS, so this is the one download fact the page
 * cannot read from a Worker. If the floor moves, it moves here and in that map —
 * and the derived capability line is now the ONLY place on the page that says
 * it (owner, 2026-08-17, on the standalone tag that used to: it "looks bad and
 * idk what its trying to tell me").
 */
const EBOOK_DOWNLOAD_RUNG = 'admin';

/**
 * STAGED, UNSAVED GRANTS — the half of the grant grammar that makes "nothing
 * writes as you touch it" true.
 *
 *   estate user id → { vis: { [catKey]: boolean }, roles: { [rowId]: role } }
 *
 * ⚠️ KEYED BY USER ID, NOT HELD IN THE DOM, on purpose: renderFilteredList()
 * rebuilds every card from scratch on every sort, filter, search keystroke and
 * mutation, so state living in a checkbox would be silently discarded by
 * typing in the search box. It survives all of that, and is pruned against
 * fresh server truth on every render (stagedRole/stagedVis) so an edit that
 * the server has since agreed with simply stops being an edit.
 */
const pendingEdits = new Map();

/** Which member cards are expanded — same reasoning: survives every re-render. */
const expandedMembers = new Set();

/**
 * Which per-member Spending drawers are open, keyed `${userId}|${rowId}`.
 *
 * ⚠️ Same reasoning as the two Sets above, and it matters more here: a drawer
 * holds typed `Why` text staged in `pendingEdits`, and renderFilteredList()
 * rebuilds every card on every search keystroke. A drawer that closed itself on
 * a re-render would look exactly like the staged deny had been discarded.
 */
const openSpendDrawers = new Set();

/**
 * ⚠️ THE DIRECTORY IS THREE SECTIONS, NOT ONE LIST (owner order 2026-08-17,
 * verbatim: *"i revoked access to an account on /admin, its still in the list,
 * lets move these to a revoked section, lets also make the effort to have a
 * pending area too while we're in here. make pending, revoked, and current
 * members list all collapsable."*).
 *
 * The three keys are the WHOLE status vocabulary and are not a UI invention:
 * `estate_user.status` is `CHECK (status IN ('pending','approved','revoked'))`
 * in the auth Worker's migration 0001, and STATUS_RANK below has ranked the
 * same three since sorting existed. This groups by exactly that column —
 * nothing here re-derives or re-interprets what a status means.
 *
 * ⚠️ A ROW IS NEVER DROPPED FOR HAVING AN UNEXPECTED STATUS. A status outside
 * these three would be a schema change, so it "cannot happen" — but a page
 * that silently vanishes a member on a value it does not recognise is the
 * worst possible failure for a page whose only job is showing who has access.
 * directorySection()'s caller collects any leftover status into its own
 * section, named after the status, rather than filtering it away.
 *
 * `defaultOpen` is only consulted while the reader has NOT touched that
 * section (see openGroups): Current is where the work is; Pending opens itself
 * whenever somebody is actually waiting, because a pending person is an action
 * outstanding; Revoked starts shut, since "revoked rows clutter the list I
 * read" is the complaint that produced this whole change.
 */
const DIRECTORY_GROUPS = [
  {
    key: 'approved',
    title: 'Current members',
    defaultOpen: () => true,
    empty: 'Nobody is approved yet — approve someone from Pending and they appear here.',
    hiddenNoun: (n) => (n === 1 ? 'current member' : 'current members'),
  },
  {
    key: 'pending',
    title: 'Pending',
    defaultOpen: (n) => n > 0,
    empty: 'Nobody is waiting.',
    hiddenNoun: (n) => (n === 1 ? 'pending person' : 'pending people'),
  },
  {
    key: 'revoked',
    title: 'Revoked',
    defaultOpen: () => false,
    empty: 'Nobody has been revoked.',
    hiddenNoun: (n) => (n === 1 ? 'revoked person' : 'revoked people'),
  },
];

/**
 * Which sections the reader has DELIBERATELY opened or shut, by group key.
 *
 * ⚠️ Absent means "still on the default" — not "closed". The distinction is the
 * point: `defaultOpen` has to keep applying (Pending opening itself the moment
 * a person appears in it) right up until the reader expresses a preference, and
 * from then on their choice must survive the re-render that every search
 * keystroke, sort change and mutation triggers. Same reasoning, same shape and
 * the same deliberate NON-persistence as expandedMembers above: held in memory,
 * cleared on sign-out, never in the DOM (which is rebuilt) and never in
 * sessionStorage (which would outlive the directory it describes and pin
 * Pending shut on a later day when somebody genuinely is waiting).
 */
const openGroups = new Map();

/**
 * SORT + FILTER — client-side over the directory already in memory (owner
 * ask: "sort on who has access to what catalogs, who's an admin in what
 * spaces"). Household scale — no server round-trip, no pagination.
 */
const NO_ACCOUNT = '__none__'; // per-app role filter: "no row in that app's roster yet" (audiobook: "no site role")
/** Every column with a role filter: the audiobook site-roles federation + the
 *  app Workers, in canonical CATALOGS order (new ones append last). */
const ROLE_FILTER_KEYS = ['audiobook', 'library', 'library2', 'library3', 'games', 'games2'];
const SORT_KEYS = ['name', 'email', 'status', 'first_seen', 'decided', 'breadth'];
const STATUS_RANK = { pending: 0, approved: 1, revoked: 2 }; // the existing pending-first instinct, made sortable
const DEFAULT_DIR_FOR_KEY = { // the sensible starting direction when a sort key is first picked
  name: 'asc', email: 'asc', status: 'asc', first_seen: 'asc', decided: 'asc', breadth: 'desc',
};
const VIEW_STORAGE_KEY = 'hg-admin-view-v1'; // sessionStorage: survives a refresh, not a new tab/session
const collator = new Intl.Collator(undefined, { sensitivity: 'base' });

const signinBtn = document.getElementById('signin');
const whoEl = document.getElementById('who');
const refreshBtn = document.getElementById('refresh');
const statusEl = document.getElementById('status');
const usersEl = document.getElementById('users');
const gapsEl = document.getElementById('gaps');
const controlsEl = document.getElementById('controls');
const countEl = document.getElementById('count');
const advEl = document.getElementById('adv');
const advCountEl = document.getElementById('adv-count');

let currentUser = null;

/**
 * Per-app directory state, keyed by app key:
 *   null                                  — not loaded yet
 *   { ok: true, roles, byEmail }          — that app's list + vocabulary
 *   { ok: false, why }                    — degraded; why is shown in-cell
 */
let appDirs = Object.fromEntries(APPS.map((a) => [a.key, null]));

/**
 * Audiobook site-roles state, same shape contract as appDirs entries, plus
 * the ladder-specific fields the auth Worker now includes:
 *   null | { ok: true, roles, byEmail, actorRole, grantable } | { ok: false, why }
 * byEmail maps lowercased email → { role, uid, ... } so the filter logic
 * can treat all three role columns uniformly (roleDirFor). `actorRole` is
 * the SIGNED-IN caller's own ladder role on the audiobook site (computed
 * server-side: OWNER_EMAILS always wins); `grantable` is exactly the
 * SITE_ROLES entries canGrant() currently allows this caller to set —
 * roleCell renders a dropdown only for rows that array covers.
 */
let siteRolesDir = null;

/**
 * The role ladder + capability map (owner ask: "see a role tree map"),
 * fetched once per load from GET /api/estate/site-roles/tree — static
 * data, so it degrades independently of siteRolesDir (it works even when
 * the Firestore service account isn't configured there).
 *   null | { ok: true, ladder, grantFloor, capabilities } | { ok: false, why }
 */
let roleTreeDir = null;

function roleDirFor(key) {
  return key === 'audiobook' ? siteRolesDir : appDirs[key];
}

/**
 * THE SPENDING PANEL's data — GET /api/estate/billing/rules, which answers the
 * registry AND the rules in one call.
 *
 * ⚠️ THE REGISTRY COMES FROM THE SERVER AND IS NEVER RESTATED HERE. A second
 * copy of the feature list in this file would be the `research.cover` /
 * `research.covers` drift the auth Worker's pin test exists to catch, one layer
 * up and with no test in front of it — and a mis-spelled id posts a rule that
 * denies nothing while looking exactly like a switch that worked.
 *   null | { features, sites, groups, rules, unknown, effect_delay_note }
 */
let billingDir = null;

/**
 * Staged cell edits, keyed `${feature}|${site}` → true (ON) | false (OFF).
 *
 * ⚠️ GRANT-CLASS, per this page's two-gesture grammar: clicking a cell changes
 * NOTHING. It stages, the cell is outlined, and one Save at the foot of the
 * panel commits the lot with the `why` typed beside it. That matches the
 * owner's own settlement of the shape ("do a confirm/save button and no set
 * role button for each role"), and it is also forced by the data: a deny row
 * cannot be written without a `why`, and a per-cell write would ask for one
 * per click.
 */
const billingStaged = new Map();

/**
 * THE VERSE QUEUE's data — GET /api/estate/universes/requests (design
 * docs/info/universe-add-verse-design.md §6 Q2: a collapsed section here, not a
 * new page and not a tab bar).
 *
 * 🔴 NOTHING IN THIS PANEL CREATES A UNIVERSE. Approving sets a status; the
 * verse itself is a decision in data/universes.json, in git, that a person
 * commits with `tools/universes.mjs` and ships by rebuilding both catalogs.
 * That is why the queue has a fourth status — `approved` is not `landed`, and
 * drawing them the same way would tell a member their verse exists while the
 * file has not been touched.
 *   null | { requests, scope, is_approver, approved_stale_days }
 */
let verseQueue = null;

/**
 * THE CATALOG-REQUEST QUEUE — GET /api/estate/catalogs/requests (design
 * docs/info/request-a-catalog-design.md §5, route contract §3.6).
 *
 * 🔴 NOTHING IN THIS PANEL CREATES A CATALOG. Accepting sets a status. A
 * catalog exists when a wrangler env block, a D1, a bucket, a hostname and a
 * deploy exist — about ten manual steps across three consoles (§7) — so the
 * chain from "accepted" to "live" runs through the owner at a dev machine.
 * That is why the lifecycle has five statuses and `accepted` is not `live`:
 * between them somebody has been told yes and nothing exists.
 *
 * ⚠️ SHAPED BY THE FETCHER BELOW, NOT BY THE ROUTE DIRECTLY, because the four
 * causes of an empty panel must stay distinguishable (§5.6): not an approver /
 * the table is not migrated yet / the Worker is unreachable / there is genuinely
 * nothing waiting. `api()` collapses the last three into one null.
 *   null | { ok:false, cause } | { ok:true, requests, scope, is_approver, notice? }
 */
let catalogQueue = null;

/**
 * Did GET /api/estate/users answer on the last load?
 *
 * ⚠️ It is APPROVER-GATED, so its answering at all is this page's own proof of
 * who is reading — which the catalog panel needs when its OWN route could not
 * answer and therefore carried no `is_approver` field. Without it the panel
 * would have to choose between explaining itself to a member who should not
 * know the queue exists, and staying silent for the owner who needs the reason.
 */
let directoryAnswered = false;

/** The full directory as last loaded — filters/sort run over this, it is never re-fetched for a view change. */
let allEstateUsers = [];

let state = loadPersistedView();

function setStatus(text, tone) {
  statusEl.textContent = text || '';
  statusEl.dataset.tone = tone || '';
  statusEl.hidden = !text;
}

// ---------------------------------------------------------------------------
// API calls — the auth Worker (directory + visibility)
// ---------------------------------------------------------------------------

/**
 * @param {string} path
 * @param {RequestInit} [init]
 * @param {{ forbidden?: string }} [refusals] — an override for the 403 sentence.
 *   ⚠️ Added 2026-09-05 for the catalog-request routes, whose 403 can mean
 *   "you are not a DEVOPS holder" rather than "you are not an approver". The
 *   page's standing 403 line names the approver ladder, and telling a devops-
 *   gated refusal in approver words sends somebody asking for a power they
 *   already hold. The four causes stay distinct (global §1e).
 */
async function api(path, init, refusals) {
  const token = await idToken();
  if (!token) {
    setStatus('Sign-in lapsed — sign in again.', 'warn');
    return null;
  }
  let res;
  try {
    res = await fetch(`${AUTH_ORIGIN}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init?.body ? { 'content-type': 'application/json' } : {}),
      },
    });
  } catch (e) {
    // On the wrong origin the browser reports CORS failures as a bare
    // network error — say the likely cause instead of "failed to fetch".
    if (location.origin !== CANONICAL_ORIGIN) {
      setStatus(
        `The auth Worker did not answer. Its admin API only accepts calls from ${CANONICAL_ORIGIN} — ` +
        `this page is running on ${location.origin}, so use ${CANONICAL_ORIGIN}/admin instead.`,
        'warn',
      );
    } else {
      setStatus('The auth Worker did not answer (network). Try again shortly.', 'warn');
    }
    return null;
  }

  if (res.ok) return res.json();

  let body = null;
  try {
    body = await res.json();
  } catch (e) { /* the status code still speaks */ }

  switch (res.status) {
    case 401:
      setStatus('The directory did not accept the sign-in token. Sign out and back in.', 'warn');
      break;
    case 403:
      setStatus(
        refusals?.forbidden ||
        'This page needs an approver account. You are signed in, but approving members is itself an ' +
        'approver-only power — an existing approver (or an owner email) can grant it from this page.',
        'warn',
      );
      break;
    case 409:
      // e.g. promoting someone who is not yet approved — the API's own words.
      setStatus(body?.detail || body?.error || 'That change is not coherent yet.', 'warn');
      break;
    default:
      // §1e: never a bare HTTP status — say it failed, and pass along the
      // server's own words when it gave any, but never the number alone.
      setStatus(`Something went wrong on the server${body?.error ? ` (${body.error})` : ''}. Try again shortly.`, 'warn');
  }
  return null;
}

// ---------------------------------------------------------------------------
// API calls — the app Workers (federated roles)
// ---------------------------------------------------------------------------

/**
 * One app's member list + role vocabulary, or the reason it degraded.
 * Never throws: a broken app becomes an honest cell, not a broken page.
 */
async function fetchAppDirectory(app) {
  const token = await idToken();
  if (!token) return { ok: false, why: 'sign-in lapsed' };
  let res;
  try {
    res = await fetch(`${app.origin}/api/admin/users`, {
      headers: { authorization: `Bearer ${token}` },
    });
  } catch (e) {
    return { ok: false, why: 'unreachable' };
  }
  if (res.status === 401) return { ok: false, why: 'token refused' };
  if (res.status === 403) return { ok: false, why: 'needs an owner account there' };
  if (!res.ok) return { ok: false, why: 'server error' };
  let data;
  try {
    data = await res.json();
  } catch (e) {
    return { ok: false, why: 'unreadable answer' };
  }
  const byEmail = new Map();
  for (const u of data.users ?? []) byEmail.set(String(u.email).toLowerCase(), u);
  return { ok: true, roles: Array.isArray(data.roles) ? data.roles : [], byEmail };
}

/** PATCH one role change to one app. True on success; failures explain themselves. */
async function patchAppRole(app, appUserId, role) {
  const token = await idToken();
  if (!token) {
    setStatus('Sign-in lapsed — sign in again.', 'warn');
    return false;
  }
  let res;
  try {
    res = await fetch(`${app.origin}/api/admin/users/${appUserId}/role`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ role }),
    });
  } catch (e) {
    setStatus(`${siteName(app.key)} did not answer — the role is unchanged.`, 'warn');
    return false;
  }
  if (res.ok) {
    setStatus('');
    return true;
  }
  let body = null;
  try {
    body = await res.json();
  } catch (e) { /* the status code still speaks */ }
  const detail = typeof body?.detail === 'string' ? body.detail : null;
  setStatus(`${siteName(app.key)}: ${detail || `role change refused (${res.status})`}`, 'warn');
  return false;
}

// ---------------------------------------------------------------------------
// API calls — the audiobook site-roles federation (auth Worker holds the
// service account; this page holds nothing)
// ---------------------------------------------------------------------------

/** The site-roles roster + vocabulary, or the reason the cell degrades. */
async function fetchSiteRoles() {
  const token = await idToken();
  if (!token) return { ok: false, why: 'sign-in lapsed' };
  let res;
  try {
    res = await fetch(`${AUTH_ORIGIN}/api/estate/site-roles`, {
      headers: { authorization: `Bearer ${token}` },
    });
  } catch (e) {
    return { ok: false, why: 'unreachable' };
  }
  if (res.status === 401) return { ok: false, why: 'token refused' };
  if (res.status === 403) return { ok: false, why: 'needs an approver account' };
  if (res.status === 503) return { ok: false, why: 'service account not configured on the auth Worker' };
  if (!res.ok) return { ok: false, why: 'server error' };
  let data;
  try {
    data = await res.json();
  } catch (e) {
    return { ok: false, why: 'unreadable answer' };
  }
  const byEmail = new Map();
  for (const h of data.holders ?? []) {
    if (h.email) byEmail.set(String(h.email).toLowerCase(), h);
  }
  return {
    ok: true,
    roles: Array.isArray(data.roles) ? data.roles : [],
    byEmail,
    actorRole: typeof data.actorRole === 'string' ? data.actorRole : 'guest',
    grantable: Array.isArray(data.grantable) ? data.grantable : [],
    // Lowercased server-side already; defaulted to [] so an older Worker
    // simply means "nobody is flagged as owner" rather than a crash.
    ownerEmails: Array.isArray(data.ownerEmails) ? data.ownerEmails : [],
  };
}

/**
 * Is this estate row an OWNER? (owner decision 2026-08-16.)
 *
 * ⚠️ Read from the server's OWNER_EMAILS, never inferred from a stored role.
 * 'owner' is deliberately absent from SITE_ROLES and is never written to a
 * site_roles doc, so a stored role can never say 'owner' — inferring it from
 * one would silently answer "no" for every real owner.
 *
 * Fails CLOSED in the useful direction: if the field is missing (older Worker,
 * failed fetch), nobody is treated as an owner and the page keeps its previous
 * behaviour of offering a dropdown the server will refuse. That is the same
 * safety the page had before this flag existed — never worse.
 */
function isOwnerEmail(estateUser) {
  const list = siteRolesDir && siteRolesDir.ok ? siteRolesDir.ownerEmails : null;
  if (!Array.isArray(list) || !list.length) return false;
  return list.includes(String(estateUser.email || '').trim().toLowerCase());
}

/**
 * The role ladder + capability map. Independent of fetchSiteRoles() on
 * purpose — the tree endpoint needs no Firestore service account, so it
 * can succeed (and the ladder can render) even when the roster cell above
 * is showing "service account not configured".
 */
async function fetchRoleTree() {
  const token = await idToken();
  if (!token) return { ok: false, why: 'sign-in lapsed' };
  let res;
  try {
    res = await fetch(`${AUTH_ORIGIN}/api/estate/site-roles/tree`, {
      headers: { authorization: `Bearer ${token}` },
    });
  } catch (e) {
    return { ok: false, why: 'unreachable' };
  }
  if (res.status === 401) return { ok: false, why: 'token refused' };
  if (res.status === 403) return { ok: false, why: 'needs an approver account' };
  if (!res.ok) return { ok: false, why: 'server error' };
  let data;
  try {
    data = await res.json();
  } catch (e) {
    return { ok: false, why: 'unreadable answer' };
  }
  if (!Array.isArray(data.capabilities) || !Array.isArray(data.ladder)) {
    return { ok: false, why: 'unrecognized shape' };
  }
  return { ok: true, ladder: data.ladder, grantFloor: data.grantFloor, capabilities: data.capabilities };
}

/**
 * The catalog-request queue, or the REASON it is not showing — design
 * request-a-catalog-design.md §5.6, whose whole point is that the causes of an
 * empty panel are four different things with four different fixes:
 *
 *   `forbidden`  — not an approver. The section is not rendered at all (a
 *                  member has no business seeing who else asked for what).
 *   `no_table`   — the Worker shipped ahead of migration 0018. Nothing is
 *                  broken and nothing was lost; the panel says so and names the
 *                  fix, because a vanished panel reads as "nobody has asked".
 *   `signin`     — the token lapsed.
 *   `network` /  — an OUTAGE. ⚠️ Never rendered as a refusal: "couldn't reach"
 *   `server`       and "you may not" are different sentences with different
 *                  next actions, and conflating them sends somebody asking for
 *                  access they already have.
 *
 * ⚠️ This is why the panel does not go through api(): api() answers null for
 * all five and puts one sentence on the shared status line, which is right for
 * a mutation and wrong for a panel that has to explain its own emptiness.
 * Never throws — a broken route costs this panel and nothing else, the same
 * degrade-alone rule every other federation on this page follows.
 */
async function fetchCatalogQueue() {
  const token = await idToken();
  if (!token) return { ok: false, cause: 'signin' };
  let res;
  try {
    res = await fetch(`${AUTH_ORIGIN}/api/estate/catalogs/requests`, {
      headers: { authorization: `Bearer ${token}` },
    });
  } catch (e) {
    return { ok: false, cause: 'network' };
  }

  let body = null;
  try {
    body = await res.json();
  } catch (e) { /* the status still speaks, and the caller words it */ }

  if (res.status === 401) return { ok: false, cause: 'signin' };
  if (res.status === 403) return { ok: false, cause: 'forbidden' };
  // ⚠️ TWO SHAPES ON PURPOSE. The 0017 queue answers a missing table as 200
  // with {error, detail, fix} so the panel can render its own explanation; the
  // pinned §3.6 contract says 503 with the same body. Both are handled rather
  // than one being assumed, because guessing wrong here turns "run the
  // migration" into "something went wrong on the server".
  if (res.status === 503 || (res.ok && body && body.error)) {
    return {
      ok: false,
      cause: 'no_table',
      detail: typeof body?.detail === 'string' ? body.detail : null,
      fix: typeof body?.fix === 'string' ? body.fix : null,
    };
  }
  if (!res.ok) return { ok: false, cause: 'server' };
  if (!body || !Array.isArray(body.requests)) return { ok: false, cause: 'server' };
  return {
    ok: true,
    requests: body.requests,
    scope: body.scope === 'all' ? 'all' : 'mine',
    // ⚠️ The SERVER decides who is an approver. Inferring it from `scope` or
    // from the presence of a requester email would be a second copy of an
    // authorization decision, one layer up and with nothing testing it.
    is_approver: body.is_approver === true,
  };
}

/**
 * Is this address free? GET /api/estate/catalogs/availability?name= (§3.6).
 * Used live in the Accept panel while the owner edits the address; never a
 * substitute for the server's own re-validation at decide time.
 */
async function fetchCatalogAvailability(name) {
  const token = await idToken();
  if (!token) return { ok: false, cause: 'signin' };
  let res;
  try {
    res = await fetch(`${AUTH_ORIGIN}/api/estate/catalogs/availability?name=${encodeURIComponent(name)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
  } catch (e) {
    return { ok: false, cause: 'network' };
  }
  let body = null;
  try {
    body = await res.json();
  } catch (e) { /* worded by the caller */ }
  if (res.status === 401) return { ok: false, cause: 'signin' };
  if (res.status === 403) return { ok: false, cause: 'forbidden' };
  if (!res.ok || !body) return { ok: false, cause: 'server' };
  return {
    ok: true,
    available: body.available === true,
    reason: typeof body.reason === 'string' ? body.reason : null,
    detail: typeof body.detail === 'string' ? body.detail : null,
  };
}

/** POST one grant/revoke. role null = revoke. True on success; failures explain themselves. */
async function postSiteRole(email, role) {
  const token = await idToken();
  if (!token) {
    setStatus('Sign-in lapsed — sign in again.', 'warn');
    return false;
  }
  let res;
  try {
    res = await fetch(`${AUTH_ORIGIN}/api/estate/site-roles`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email, role }),
    });
  } catch (e) {
    setStatus('The auth Worker did not answer — the audiobook role is unchanged.', 'warn');
    return false;
  }
  if (res.ok) {
    setStatus('');
    return true;
  }
  let body = null;
  try {
    body = await res.json();
  } catch (e) { /* the status code still speaks */ }
  const detail = typeof body?.detail === 'string' ? body.detail : null;
  setStatus(`audiobook: ${detail || `role change refused (${res.status}${body?.error ? `: ${body.error}` : ''})`}`, 'warn');
  return false;
}

/** Add-member-by-email (POST /api/estate/users, origin 'manual'). */
async function createMember(email) {
  const data = await api('/api/estate/users', { method: 'POST', body: JSON.stringify({ email }) });
  return data; // null on failure (api() already said why)
}

// ---------------------------------------------------------------------------
// Loading — the directory, both app lists and the site-roles roster, in parallel
// ---------------------------------------------------------------------------

async function loadDirectory() {
  setStatus('Loading…');
  // ⚠️ The names before the first render. A grid drawn first would carry the
  // fallback labels and nothing here re-draws it, so the page would look
  // healthy and quietly disagree with every other surface — which is the exact
  // failure this whole build is about. loadCatalogs() never rejects.
  await registryReady;
  // One fetch per app Worker, driven by APPS rather than positional
  // destructuring — adding a fourth managed site is a row in APPS and
  // nothing else. A failed app fetch degrades that column only.
  const [estate, appResults, sroles, rtree, billing, verses, catalogs] = await Promise.all([
    api('/api/estate/users'),
    Promise.all(APPS.map((app) => fetchAppDirectory(app))),
    fetchSiteRoles(),
    fetchRoleTree(),
    // ⚠️ `api()` returns null on any failure and has already said why, so an
    // unreachable billing route costs the Spending panel and nothing else —
    // the same degrade-alone rule every other federation here follows.
    api('/api/estate/billing/rules'),
    // The verse queue, same degrade-alone rule. ⚠️ A Worker running ahead of
    // migration 0017 answers 200 with an empty queue and an explanation rather
    // than an error, so this panel renders and says why it is empty instead of
    // vanishing and looking like there is nothing to decide.
    api('/api/estate/universes/requests'),
    // The catalog-request queue. ⚠️ Its own fetcher rather than api(), because
    // this panel has to tell four causes of emptiness apart and api() answers
    // null for all of them — see fetchCatalogQueue(). Same degrade-alone rule:
    // it never throws, so a missing route costs this panel and nothing else.
    fetchCatalogQueue(),
  ]);
  appDirs = Object.fromEntries(APPS.map((app, i) => [app.key, appResults[i]]));
  siteRolesDir = sroles;
  roleTreeDir = rtree;
  billingDir = billing;
  verseQueue = verses;
  catalogQueue = catalogs;
  // Set BEFORE the panel renders — it is what the catalog panel reads to decide
  // whether an unexplained empty panel is owed an explanation.
  directoryAnswered = Boolean(estate);
  renderPermissionMap();
  renderSpendingPanel();
  renderVerseQueue();
  renderCatalogQueue();
  // Owner: "just always auto fill and write the max role possible for each
  // site." Fire-and-forget — the render below must not wait on it.
  void reconcileOwnerRoles();
  if (!estate) {
    // api() already said why. The app lists are useless without the spine.
    usersEl.innerHTML = '';
    gapsEl.hidden = true;
    return;
  }
  setStatus('');
  renderUsers(estate.users);
  renderSeedGaps(estate.users);
  // Auth resolves async, so the directory renders well after page load —
  // this is the moment the anchor's target actually exists.
  revealAnchoredMember();
}

/**
 * ⚠️ A REVOCATION HAS TWO HALVES, and only one of them is D1.
 *
 * POST /estate/users/:id/status clears the estate row (status, approver,
 * devops) and then, best-effort, the audiobook LADDER role in Firestore —
 * which the audiobook site's own rules read directly from the browser, so a
 * stale one keeps real powers there (site-wide review deletes, club
 * administration) no matter what this directory says. There is no
 * transaction across the two stores: the Worker answers 200 for the
 * revocation that landed and reports the second half in `site_role`.
 *
 * So this must never be dropped on the floor. Returns the sentence to show,
 * or null when there is genuinely nothing to say (it worked, or they had no
 * audiobook role to lose).
 */
function siteRoleNote(siteRole) {
  if (!siteRole || siteRole.cleared) return null;
  if (siteRole.reason === 'no_role' || siteRole.reason === 'no_firebase_user') return null;
  const failed = siteRole.reason === 'firestore_error' || siteRole.reason === 'service_account_unset';
  return { text: siteRole.detail, tone: failed ? 'warn' : '' };
}

async function mutate(path, body) {
  const data = await api(path, { method: 'POST', body: JSON.stringify(body) });
  if (!data) return;
  const note = siteRoleNote(data.site_role);
  // loadDirectory() clears the status line on success, so the note goes after.
  await loadDirectory();
  if (note) setStatus(note.text, note.tone);
}

// ---------------------------------------------------------------------------
// Filtering & sorting — entirely client-side over `allEstateUsers`. Every
// control change and every mutation re-render both funnel through
// renderFilteredList(), so approve/revoke/visibility/role edits never reset
// what the admin was looking at. Persisted in sessionStorage; every stored
// value is re-validated on load (and the app-role vocab re-checked on every
// render) rather than trusted, since a stale value can outlive its vocab.
// ---------------------------------------------------------------------------

function defaultFilters() {
  return {
    status: 'all',       // all | pending | approved | revoked
    approverOnly: false,
    visCats: [],          // subset of CATALOGS the member must SEE (AND semantics)
    // 'any' | NO_ACCOUNT | a role from that column's own vocab. audiobook =
    // the site-roles federation (NO_ACCOUNT there means "no site role").
    appRoles: Object.fromEntries(ROLE_FILTER_KEYS.map((k) => [k, 'any'])),
    q: '',
  };
}

function defaultSort() {
  return { key: 'name', dir: 'asc' };
}

function loadPersistedView() {
  const filters = defaultFilters();
  const sort = defaultSort();
  let advOpen = false; // advanced filters section: collapsed by default (owner spec)
  try {
    const raw = sessionStorage.getItem(VIEW_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const pf = parsed?.filters;
      if (pf) {
        if (['all', 'pending', 'approved', 'revoked'].includes(pf.status)) filters.status = pf.status;
        if (typeof pf.approverOnly === 'boolean') filters.approverOnly = pf.approverOnly;
        if (Array.isArray(pf.visCats)) filters.visCats = pf.visCats.filter((c) => CATALOGS.includes(c));
        if (pf.appRoles && typeof pf.appRoles === 'object') {
          for (const key of ROLE_FILTER_KEYS) {
            if (typeof pf.appRoles[key] === 'string') filters.appRoles[key] = pf.appRoles[key];
          }
        }
        if (typeof pf.q === 'string') filters.q = pf.q;
      }
      const ps = parsed?.sort;
      if (ps) {
        if (SORT_KEYS.includes(ps.key)) sort.key = ps.key;
        if (ps.dir === 'asc' || ps.dir === 'desc') sort.dir = ps.dir;
      }
      // Older saves predate the advanced disclosure — a missing/non-boolean
      // value just leaves it collapsed rather than failing to load at all.
      if (typeof parsed?.advOpen === 'boolean') advOpen = parsed.advOpen;
    }
  } catch (e) {
    // corrupt or unavailable storage (private mode quota) — defaults stand
  }
  return { filters, sort, advOpen };
}

function persistView() {
  try {
    sessionStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    // storage unavailable — the view simply won't survive a refresh
  }
}

function breadth(u) {
  return Array.isArray(u.visibility) ? u.visibility.length : 0;
}

function matchesFilters(u) {
  const f = state.filters;
  if (f.status !== 'all' && u.status !== f.status) return false;
  if (f.approverOnly && !u.is_approver) return false;

  if (f.visCats.length) {
    const vis = Array.isArray(u.visibility) ? u.visibility : [];
    for (const cat of f.visCats) if (!vis.includes(cat)) return false;
  }

  for (const key of ROLE_FILTER_KEYS) {
    const want = f.appRoles[key];
    if (want === 'any') continue;
    const dir = roleDirFor(key);
    if (!dir || !dir.ok) continue; // can't verify a degraded column — don't hide people on a guess
    const appUser = dir.byEmail.get(u.email.toLowerCase());
    if (want === NO_ACCOUNT) {
      if (appUser) return false;
    } else if (!appUser || appUser.role !== want) {
      return false;
    }
  }

  if (f.q) {
    const q = f.q.trim().toLowerCase();
    if (q) {
      const hay = `${u.display_name || ''} ${u.email}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
  }

  return true;
}

function displayKey(u) {
  return (u.display_name || u.email).toLowerCase();
}

function tiebreak(a, b) {
  return collator.compare(displayKey(a), displayKey(b));
}

/** No decided_at (and, in principle, no first_seen_at) always sorts last, in either direction. */
function compareNullableDate(av, bv, mult) {
  if (!av && !bv) return 0;
  if (!av) return 1;
  if (!bv) return -1;
  return (new Date(av) - new Date(bv)) * mult;
}

function compareUsers(a, b) {
  const { key, dir } = state.sort;
  const mult = dir === 'desc' ? -1 : 1;

  if (key === 'first_seen' || key === 'decided') {
    const field = key === 'first_seen' ? 'first_seen_at' : 'decided_at';
    const res = compareNullableDate(a[field], b[field], mult);
    return res !== 0 ? res : tiebreak(a, b);
  }

  let res;
  switch (key) {
    case 'email': res = collator.compare(a.email, b.email); break;
    case 'status': res = STATUS_RANK[a.status] - STATUS_RANK[b.status]; break;
    case 'breadth': res = breadth(a) - breadth(b); break;
    default: res = collator.compare(displayKey(a), displayKey(b)); break; // 'name'
  }
  res *= mult;
  return res !== 0 ? res : tiebreak(a, b);
}

/** Rebuild each role column's filter <select> from its OWN fetched vocabulary — never hardcoded (§1.2). */
function populateRoleFilterOptions() {
  for (const key of ROLE_FILTER_KEYS) {
    const select = document.getElementById(`f-role-${key}`);
    // A key with no <select> in the markup (a column added to the JS before
    // its filter row exists) must not take the whole controls bar down with
    // it — the role CELLS are the load-bearing half, the filter is a
    // convenience. Skip it rather than throw.
    if (!select) continue;
    const dir = roleDirFor(key);
    const current = state.filters.appRoles[key];
    const valid = ['any', NO_ACCOUNT, ...(dir?.ok ? dir.roles : [])];

    select.innerHTML = '';
    select.appendChild(new Option('any', 'any'));
    // audiobook: everyone can use the public site — absence means "no site
    // role", not "no account". The apps create rows on first sign-in.
    select.appendChild(new Option(key === 'audiobook' ? 'no site role' : 'no account yet', NO_ACCOUNT));
    if (dir?.ok) {
      for (const role of dir.roles) select.appendChild(new Option(role, role));
    }
    select.disabled = !dir?.ok; // that column is degraded right now — its role filter can't be trusted

    if (!valid.includes(current)) state.filters.appRoles[key] = 'any'; // vocab moved under a stale value
    select.value = state.filters.appRoles[key];
  }
}

function syncControlsFromState() {
  document.getElementById('f-status').value = state.filters.status;
  document.getElementById('f-approver').value = state.filters.approverOnly ? 'only' : 'any';
  document.getElementById('f-q').value = state.filters.q;
  for (const cat of CATALOGS) {
    const chip = controlsEl.querySelector(`.chip[data-cat="${cat}"]`);
    // Same reasoning as populateRoleFilterOptions: a catalog with no chip in
    // the markup loses its filter, never the member list below it.
    if (!chip) continue;
    const active = state.filters.visCats.includes(cat);
    chip.setAttribute('aria-pressed', String(active));
    chip.classList.toggle('active', active);
  }
  populateRoleFilterOptions();
  document.getElementById('s-key').value = state.sort.key;
  updateSortDirButton();
  advEl.open = state.advOpen;
  updateAdvHint();
}

/**
 * "N active" on the Advanced filters toggle — status/approver/role are the
 * fields living behind the disclosure that actually HIDE rows (sort only
 * reorders, catalog chips and search sit outside it already), so those are
 * what's counted. Hidden while the section is open — the fields are right
 * there, nothing to summarize.
 */
function countActiveAdvancedFilters() {
  const f = state.filters;
  let n = 0;
  if (f.status !== 'all') n++;
  if (f.approverOnly) n++;
  for (const key of ROLE_FILTER_KEYS) if (f.appRoles[key] !== 'any') n++;
  return n;
}

function updateAdvHint() {
  const n = countActiveAdvancedFilters();
  const show = !advEl.open && n > 0;
  advCountEl.hidden = !show;
  advCountEl.textContent = show ? `${n} active` : '';
}

function updateSortDirButton() {
  const btn = document.getElementById('s-dir');
  const asc = state.sort.dir === 'asc';
  btn.textContent = asc ? '↑ asc' : '↓ desc';
  btn.setAttribute('aria-pressed', String(!asc));
}

function updateCountLine(shown, total) {
  countEl.textContent = total ? `Showing ${shown} of ${total}` : '';
}

/**
 * One collapsible section of the directory: a counted header, and either the
 * cards or a sentence saying why there are none.
 *
 * `shown` are the members of this group that survived the filters, already
 * sorted; `inDirectory` is how many rows this group holds in total, ignoring
 * filters — the two together are what let an empty section tell the truth.
 *
 * ⚠️ THE CARDS ARE UNTOUCHED. userCard() builds exactly what it built when the
 * page was one flat list — same head, same badges, same permission grid, same
 * per-card Save, same two-tap status buttons. This function decides WHERE a
 * card goes and nothing whatsoever about what is in it; every existing gesture
 * keeps working unchanged inside its section.
 */
function directorySection(group, shown, inDirectory) {
  const details = document.createElement('details');
  details.className = 'dir-group';
  details.dataset.group = group.key;
  const want = openGroups.has(group.key)
    ? openGroups.get(group.key)
    : group.defaultOpen(shown.length);
  details.open = want;

  // ⚠️ `toggle` CANNOT TELL A CLICK FROM THE LINE ABOVE, so it is compared
  // against what we asked for rather than trusted. Setting `.open = true`
  // queues a toggle event of its own; recording that would turn the DEFAULT
  // into a recorded PREFERENCE on the very first paint — after which Pending
  // could never collapse itself again once it emptied, which is half the
  // behaviour that was asked for. An event whose state still matches `want`,
  // from a section the reader has not yet touched, is that echo and is ignored.
  // (The spec coalesces a queued toggle with a real one, so a click landing
  // before the echo fires arrives here as a single event carrying the FINAL
  // state — which no longer matches `want` and is therefore recorded.)
  details.addEventListener('toggle', () => {
    if (details.open === want && !openGroups.has(group.key)) return;
    openGroups.set(group.key, details.open);
  });

  // The page's EXISTING disclosure language (.adv-summary — Advanced filters,
  // the Permission map, every member's own Permissions grid), not a second one
  // invented here.
  const summary = document.createElement('summary');
  summary.className = 'adv-summary dir-summary';
  const title = document.createElement('span');
  title.className = 'ctl-label';
  title.textContent = group.title;
  const count = document.createElement('span');
  count.className = 'dir-count';
  // The count is of what is SHOWN, so it always agrees with what opening the
  // section reveals. When filters are hiding people the empty/short state says
  // so in words below, and the "Showing N of M" line above says it for the
  // directory as a whole.
  count.textContent = `· ${shown.length}`;
  summary.append(title, count);
  details.appendChild(summary);

  if (shown.length) {
    const list = document.createElement('ul');
    list.className = 'users-list';
    for (const u of shown) list.appendChild(userCard(u));
    details.appendChild(list);
    return details;
  }

  // ⚠️ EMPTY IS TWO DIFFERENT FACTS AND MUST NEVER BE ONE SENTENCE. "Nobody is
  // waiting" is a statement about the estate; "your filters hide the one person
  // who is" is a statement about this screen. Printing the first when the second
  // is true tells the owner nobody needs approving while somebody does.
  const note = document.createElement('p');
  note.className = 'dir-empty';
  note.textContent = inDirectory
    ? `${inDirectory} ${group.hiddenNoun(inDirectory)} hidden by the current search or filters — Reset shows ${inDirectory === 1 ? 'them' : 'them all'}.`
    : group.empty;
  details.appendChild(note);
  return details;
}

/**
 * Filter + sort `allEstateUsers`, then deal the survivors into their status
 * sections and paint. Every control change and every mutation re-render go
 * through here — which is also what makes a status change MOVE someone: mutate()
 * awaits loadDirectory(), which re-fetches and re-renders, so an approve lands
 * the card in Current and a revoke lands it in Revoked on the same refresh cycle
 * the page has always done. No card is moved by hand and no local status is
 * guessed at; the sections are drawn from the server's answer.
 */
function renderFilteredList() {
  const view = allEstateUsers.filter(matchesFilters).sort(compareUsers);
  usersEl.innerHTML = '';

  const known = new Set(DIRECTORY_GROUPS.map((g) => g.key));
  for (const group of DIRECTORY_GROUPS) {
    usersEl.appendChild(directorySection(
      group,
      view.filter((u) => u.status === group.key),
      allEstateUsers.filter((u) => u.status === group.key).length,
    ));
  }

  // The safety net described on DIRECTORY_GROUPS: an unrecognised status gets
  // its own named section rather than disappearing. Silent is the one thing a
  // directory of who-has-access may never be.
  const strays = [...new Set(allEstateUsers.map((u) => u.status).filter((s) => !known.has(s)))];
  for (const status of strays) {
    usersEl.appendChild(directorySection(
      {
        key: `other:${status}`,
        title: `Status: ${status}`,
        defaultOpen: () => true,
        empty: `Nobody currently has the status “${status}”.`,
        hiddenNoun: (n) => `${n === 1 ? 'person' : 'people'} with the status “${status}”`,
      },
      view.filter((u) => u.status === status),
      allEstateUsers.filter((u) => u.status === status).length,
    ));
  }

  updateCountLine(view.length, allEstateUsers.length);
  updateAdvHint();
}

function wireControls() {
  const statusSel = document.getElementById('f-status');
  const approverSel = document.getElementById('f-approver');
  const qInput = document.getElementById('f-q');
  const sortKeySel = document.getElementById('s-key');
  const sortDirBtn = document.getElementById('s-dir');
  const resetBtn = document.getElementById('f-reset');

  statusSel.addEventListener('change', () => {
    state.filters.status = statusSel.value;
    persistView();
    renderFilteredList();
  });

  approverSel.addEventListener('change', () => {
    state.filters.approverOnly = approverSel.value === 'only';
    persistView();
    renderFilteredList();
  });

  qInput.addEventListener('input', () => {
    state.filters.q = qInput.value;
    persistView();
    renderFilteredList();
  });

  for (const chip of controlsEl.querySelectorAll('.chip[data-cat]')) {
    chip.addEventListener('click', () => {
      const cat = chip.dataset.cat;
      const i = state.filters.visCats.indexOf(cat);
      if (i === -1) state.filters.visCats.push(cat); else state.filters.visCats.splice(i, 1);
      chip.setAttribute('aria-pressed', String(i === -1));
      chip.classList.toggle('active', i === -1);
      persistView();
      renderFilteredList();
    });
  }

  for (const key of ROLE_FILTER_KEYS) {
    const select = document.getElementById(`f-role-${key}`);
    if (!select) continue; // same reasoning as populateRoleFilterOptions
    select.addEventListener('change', (e) => {
      state.filters.appRoles[key] = e.target.value;
      persistView();
      renderFilteredList();
    });
  }

  // Add member by email (owner UI-first rule): pre-seed a directory row
  // before the person's first sign-in. The Worker lowercases + validates;
  // idempotent — adding someone already present changes nothing.
  const addBtn = document.getElementById('add-member-btn');
  const addInput = document.getElementById('add-member-email');
  const submitAdd = async () => {
    const email = addInput.value.trim();
    if (!email) return;
    addBtn.disabled = true;
    const data = await createMember(email);
    addBtn.disabled = false;
    if (!data) return; // api() already said why
    addInput.value = '';
    setStatus(
      data.created
        ? `${data.user.email} added (pending) — approve them below when ready.`
        : `${data.user.email} is already in the directory (${data.user.status}).`,
    );
    await loadDirectory();
  };
  addBtn.addEventListener('click', submitAdd);
  addInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitAdd();
  });

  sortKeySel.addEventListener('change', () => {
    state.sort.key = sortKeySel.value;
    state.sort.dir = DEFAULT_DIR_FOR_KEY[state.sort.key] || 'asc';
    updateSortDirButton();
    persistView();
    renderFilteredList();
  });

  sortDirBtn.addEventListener('click', () => {
    state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
    updateSortDirButton();
    persistView();
    renderFilteredList();
  });

  resetBtn.addEventListener('click', () => {
    state.filters = defaultFilters();
    state.sort = defaultSort();
    syncControlsFromState();
    persistView();
    renderFilteredList();
  });

  // Native <details> toggle — fires on open AND close, from keyboard or click.
  advEl.addEventListener('toggle', () => {
    state.advOpen = advEl.open;
    persistView();
    updateAdvHint();
  });
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

// The two-tap confirmBtn lives in ../assets/estate-controls.js (2026-08-16) so
// the /status page's pipeline controls could reuse the exact same gesture
// rather than grow a second implementation — see that file's header comment.
// ⚠️ The one-tap plain-button helper that used to be imported alongside it is
// no longer used HERE (2026-08-17): Approve was its only caller on this page,
// and Approve now takes two taps like every other estate-status action. The
// helper itself still exists and /status still imports it.

// ---------------------------------------------------------------------------
// STAGED GRANTS — the machinery behind "nothing writes as you touch it".
//
// Every grant-class control (a `visible` box, any site's role dropdown) writes
// into this bag instead of the network, and one Save per member drains it. See
// the header comment's grammar section for WHY there is one Save per member
// rather than one per row.
// ---------------------------------------------------------------------------

/**
 * The staged bag for one member, created on demand.
 *
 * ⚠️ `spend` (phase 2b) holds `${featureId}|${site}` → `{ off, why }` — the
 * per-PERSON spending axis. It rides in the SAME bag as the visibility boxes
 * and the role dropdowns on purpose: the card has ONE Save, and a second bag
 * would be a second thing to drain, forget and leave staged.
 */
function editsFor(u) {
  let e = pendingEdits.get(u.id);
  if (!e) {
    e = { vis: {}, roles: {}, spend: {} };
    pendingEdits.set(u.id, e);
  }
  // A bag made before this field existed (or by a future caller) still answers.
  e.spend ||= {};
  return e;
}

/** Drop a member's bag once it holds nothing — so `pendingEdits.has` means something. */
function pruneEmpty(u) {
  const e = pendingEdits.get(u.id);
  if (
    e &&
    !Object.keys(e.vis).length &&
    !Object.keys(e.roles).length &&
    !Object.keys(e.spend ?? {}).length
  ) {
    pendingEdits.delete(u.id);
  }
}

/** What the estate directory says right now about one visibility grant. */
function truthVis(u, catKey) {
  return Array.isArray(u.visibility) && u.visibility.includes(catKey);
}

/**
 * The staged value for one box, or undefined if there isn't one.
 *
 * ⚠️ SELF-PRUNING: an edit that the server has since agreed with (someone else
 * ticked it, or our own save landed) stops being an edit here, which is what
 * keeps the unsaved counter honest across a reload without any bookkeeping at
 * the call sites.
 */
function stagedVis(u, catKey) {
  const e = pendingEdits.get(u.id);
  if (!e || !(catKey in e.vis)) return undefined;
  if (e.vis[catKey] === truthVis(u, catKey)) {
    delete e.vis[catKey];
    pruneEmpty(u);
    return undefined;
  }
  return e.vis[catKey];
}

function effectiveVis(u, catKey) {
  const staged = stagedVis(u, catKey);
  return staged === undefined ? truthVis(u, catKey) : staged;
}

/** The app entry behind a SITE_ROWS row (`null` for the audiobook row, whose roles are federated differently). */
function appFor(row) {
  return APPS.find((a) => a.key === row.id) ?? null;
}

/**
 * What one site says about this person's role right now, in that site's own
 * words, plus the honest reason when there is nothing to say:
 *
 *   { state: 'role', role, dir, holder?, appUser?, app? }
 *   { state: 'noaccount', dir, app }   — the app makes its row on first sign-in
 *   { state: 'degraded', why }         — that Worker did not answer
 *
 * ⚠️ 'none' is a REAL role on the audiobook ladder (guest is never stored), so
 * that row never reports 'noaccount' — granting is picking a rung, revoking is
 * picking none.
 */
function roleTruth(u, row) {
  const email = u.email.toLowerCase();
  if (row.roleSource === 'audiobook') {
    const dir = siteRolesDir;
    if (!dir || !dir.ok) return { state: 'degraded', why: dir?.why ?? 'not loaded' };
    const holder = dir.byEmail.get(email);
    return { state: 'role', role: holder?.role ?? 'none', holder, dir };
  }
  const app = appFor(row);
  const dir = appDirs[row.id];
  if (!dir || !dir.ok) return { state: 'degraded', why: dir?.why ?? 'not loaded' };
  const appUser = dir.byEmail.get(email);
  if (!appUser) return { state: 'noaccount', dir, app };
  return { state: 'role', role: appUser.role, appUser, dir, app };
}

/** The staged role for one row, or undefined. Self-pruning, same as stagedVis. */
function stagedRole(u, row) {
  const e = pendingEdits.get(u.id);
  if (!e || !(row.id in e.roles)) return undefined;
  const truth = roleTruth(u, row);
  if (truth.state !== 'role' || e.roles[row.id] === truth.role) {
    delete e.roles[row.id];
    pruneEmpty(u);
    return undefined;
  }
  return e.roles[row.id];
}

/** The role to SHOW and to derive capabilities from — staged if staged, else what stands. */
function effectiveRole(u, row) {
  const staged = stagedRole(u, row);
  if (staged !== undefined) return staged;
  const truth = roleTruth(u, row);
  return truth.state === 'role' ? truth.role : null;
}

// ---------------------------------------------------------------------------
// THE SPENDING COLUMN — the per-PERSON axis
// (docs/info/llm-billing-control-design.md §7.2, phase 2b)
//
// ⚠️ THE PANEL ABOVE IS THE PER-SITE AXIS; THIS IS THE PER-PERSON ONE, and they
// are two questions about one table. "Is paid cover search switched on for the
// library at all" is answered by the matrix; "may THIS person spend it" is
// answered here. Same rules table, same write door, same ten-minute delay — the
// only thing that differs is which `principal_kind` a row carries.
//
// 🔴 DENY-ONLY, exactly as the matrix is. Unticking a box stages a `user` deny
// row; ticking it back stages the DELETION of that row, because "no rule" IS
// the default state (§3.3 rank 17). Nothing here can hand anybody a capability
// their site's own ladder does not already give them.
//
// ⚠️ A system-only money path gets a WORDED FACT, never a control. `system`
// resolves alone, so a `user` row against the hourly sweep matches nothing at
// all — it would be a switch the owner believes he pressed. The auth Worker
// refuses one at the door too (`principal_not_applicable`), because a UI rule
// is one fetch away from being bypassed.
// ---------------------------------------------------------------------------

/** The billing site id for a grid row, or null when that site cannot bill. */
function billingSiteFor(row) {
  return billingDir?.sites?.includes(row.id) ? row.id : null;
}

/** The money paths that exist on one site, in registry order. */
function spendFeaturesFor(site) {
  return (billingDir?.features ?? []).filter((f) => f.sites.includes(site));
}

/**
 * `feature|site` in words — "Paid cover search on Library".
 *
 * ⚠️ ONE WORDING, used by the matrix's staged summary AND by the per-member
 * column's status line, because those two sentences describe the same cell of
 * the same table and a person reads both on one page. It replaced an inline
 * copy inside spendingFooter().
 */
function describeSpendKey(key) {
  const [featureId, site] = key.split('|');
  const f = (billingDir?.features ?? []).find((x) => x.id === featureId);
  return `${f ? f.label : featureId} on ${siteName(site)}`;
}

/**
 * Every stored rule that reaches ONE person on ONE money path, split by who it
 * names — because only the first is this column's to change.
 *
 *   exact   the `user` row for this person, this feature, this site (editable)
 *   broader anything else that denies them here: an `everyone` row, a `system`
 *           row, a rule for their rung, or a WILDCARD `user` row
 *
 * ⚠️ The wildcard split is the load-bearing half. A deny that arrives through
 * `feature = '*'` or `site = '*'` covers cells nobody clicked, so this column
 * must not delete it — it says so instead. Silently doing nothing while
 * reporting a saved change is the failure this shape exists to prevent.
 */
function spendReach(u, feature, site, row) {
  const rules = billingDir?.rules ?? [];
  const id = String(u.id);
  const reaches = (r) =>
    (r.feature === feature.id || r.feature === '*') && (r.site === site || r.site === '*');

  const exact =
    rules.find(
      (r) =>
        r.principal_kind === 'user' &&
        r.principal_value === id &&
        r.feature === feature.id &&
        r.site === site,
    ) ?? null;

  // The person's rung as the SERVER currently has it — never the staged one. A
  // role a nobody has saved yet cannot already be carrying a deny.
  const truth = row ? roleTruth(u, row) : null;
  const liveRole = truth && truth.state === 'role' ? truth.role : null;

  const broader = rules.filter(
    (r) =>
      r !== exact &&
      r.allow === false &&
      reaches(r) &&
      ((r.principal_kind === 'everyone' && feature.principals.includes('person')) ||
        (r.principal_kind === 'system' && feature.principals.includes('system')) ||
        (r.principal_kind === 'role' && liveRole !== null && r.principal_value === liveRole) ||
        (r.principal_kind === 'user' && r.principal_value === id)),
  );

  return { exact, broader };
}

/** Is this person denied this money path on this site RIGHT NOW, by their own row? */
function truthSpend(u, feature, site, row) {
  return spendReach(u, feature, site, row).exact?.allow === false;
}

/**
 * The staged spending edit for one cell, or undefined. Self-pruning against
 * fresh server truth, exactly like stagedVis/stagedRole — an edit the table has
 * since agreed with simply stops being an edit, which is what keeps the unsaved
 * counter honest across a save and a reload.
 */
function stagedSpend(u, feature, site, row) {
  const e = pendingEdits.get(u.id);
  const key = billingKey(feature.id, site);
  if (!e?.spend || !(key in e.spend)) return undefined;
  if (e.spend[key].off === truthSpend(u, feature, site, row)) {
    delete e.spend[key];
    pruneEmpty(u);
    return undefined;
  }
  return e.spend[key];
}

/** Denied or not, staged if staged, else what the table says. */
function effectiveSpend(u, feature, site, row) {
  const staged = stagedSpend(u, feature, site, row);
  return staged === undefined ? truthSpend(u, feature, site, row) : staged.off;
}

/**
 * Can this person's spending be edited on this row at all, and if not, why?
 * Returns null when it can.
 *
 * ⚠️ THE OWNER IS THE ONE THAT MATTERS. §7.2: the owner's row shows every
 * feature on and every control disabled, and the write door backs it with a
 * worded 409 — the break-glass must never be narrowable into a lockout.
 */
function spendBlocked(u, row, site) {
  if (isOwnerEmail(u)) {
    return {
      cls: 'perm-owner',
      text: 'owner · every money path on',
      title:
        'An estate owner’s spending cannot be switched off — the break-glass must never be narrowable into a lockout. The auth Worker refuses it too, not just this page. Switch the money path off for the whole site instead, on the Spending panel above.',
    };
  }
  const truth = roleTruth(u, row);
  const noPresence = truth.state === 'noaccount' || (truth.state === 'role' && truth.role === 'none');
  if (!noPresence) return null;
  // A person with no rung there cannot spend anything anyway — but if a row
  // ALREADY names them, saying "n/a" would hide a deny that exists.
  const anyRule = spendFeaturesFor(site).some((f) => spendReach(u, f, site, row).exact);
  if (anyRule) return null;
  return {
    cls: 'perm-note',
    text: 'n/a — no role here yet',
    title:
      'Nothing can bill on this person’s behalf on this site until they hold a rung on it, so there is nothing to switch off. Give them a role first.',
  };
}

/** How many unsaved grants this member is carrying. Prunes as it counts. */
function countStaged(u) {
  let n = 0;
  for (const cat of CATALOGS) if (stagedVis(u, cat) !== undefined) n++;
  for (const row of SITE_ROWS) if (stagedRole(u, row) !== undefined) n++;
  for (const row of SITE_ROWS) {
    const site = billingSiteFor(row);
    if (!site) continue;
    for (const f of spendFeaturesFor(site)) if (stagedSpend(u, f, site, row) !== undefined) n++;
  }
  return n;
}

/**
 * ONE SAVE, ONE WORDED RESULT (the grant grammar's commit).
 *
 * Order matters: visibility first (one POST of the WHOLE canonical set, because
 * that endpoint takes the set and not a delta), then one role call per site that
 * changed, each on that site's own surface in its own vocabulary. Nothing is
 * batched across systems — there is no transaction to be had across four
 * Workers, so each half reports for itself and a failure leaves its own edit
 * staged for a retry rather than pretending it landed.
 *
 * ⚠️ The refusal WORDS come from the API helpers, which have already put the
 * server's own sentence on the status line. This reads that sentence back
 * before the reload wipes it, and re-states it after — so a partial save says
 * both what saved and exactly why the rest did not.
 */
async function savePermissions(u, saveBtn) {
  const e = pendingEdits.get(u.id);
  if (!e) return;

  // ⚠️ THE `why` IS CHECKED BEFORE THE FIRST WRITE OF ANY KIND, not when the
  // spending block is reached. The card saves three systems in one gesture, and
  // a batch that posted the visibility array and then stopped on an empty Why
  // box would be half-applied for a reason the person could have been told
  // before anything moved. The server refuses an empty `why` too (three
  // characters after trimming) — this is the sentence they can act on.
  const missingWhy = Object.entries(e.spend ?? {})
    .filter(([, v]) => v.off && (v.why || '').trim().length < 3)
    .map(([key]) => key);
  if (missingWhy.length) {
    setStatus(
      `Say why first for ${missingWhy.map(describeSpendKey).join(', ')} — a switched-off money path is invisible, and that note is the only record of the reason. Nothing was saved.`,
      'warn',
    );
    // Focus the FIRST box that is actually empty, not merely the first box —
    // "it says say why and I did" is what a lazier selector produces.
    document.querySelector(`[data-spend-why="${u.id}|${missingWhy[0]}"]`)?.focus();
    return;
  }

  saveBtn.disabled = true;
  setStatus('Saving…');

  const saved = [];
  const refused = [];
  let serverWords = '';

  const visKeys = Object.keys(e.vis);
  if (visKeys.length) {
    // ⚠️ Built from CATALOGS, so the posted array is in §4.5's canonical order
    // no matter how the rows are grouped on screen or which boxes were touched.
    const visibility = CATALOGS.filter((cat) => effectiveVis(u, cat));
    const data = await api(`/api/estate/users/${u.id}/visibility`, {
      method: 'POST',
      body: JSON.stringify({ visibility }),
    });
    if (data) {
      for (const cat of visKeys) {
        saved.push(`${siteName(cat)} ${e.vis[cat] ? 'visible' : 'hidden'}`);
      }
      u.visibility = visibility; // keep the row truthful until the reload lands
      e.vis = {};
    } else {
      serverWords ||= statusEl.textContent;
      refused.push('the visible boxes');
    }
  }

  for (const rowId of Object.keys(e.roles)) {
    const row = SITE_ROWS.find((r) => r.id === rowId);
    if (!row) { delete e.roles[rowId]; continue; }
    const want = e.roles[rowId];
    const truth = roleTruth(u, row);
    let ok = false;

    if (row.roleSource === 'audiobook') {
      const email = u.email.toLowerCase();
      ok = await postSiteRole(email, want === 'none' ? null : want);
      if (ok && truth.state === 'role') {
        const holder = truth.holder;
        if (want === 'none') truth.dir.byEmail.delete(email);
        else truth.dir.byEmail.set(email, { ...(holder ?? { uid: '', displayName: '' }), email, role: want });
      }
    } else if (truth.state === 'role') {
      ok = await patchAppRole(truth.app, truth.appUser.id, want);
      if (ok) truth.appUser.role = want; // keep the map truthful without a refetch
    } else {
      // The row it would have written to is gone (the site went unreachable, or
      // the person's account row vanished) — say so rather than posting blind.
      serverWords ||= `${rowName(row)}: there is no account row there to change right now.`;
    }

    if (ok) {
      saved.push(`${rowName(row)} role ${want}`);
      delete e.roles[rowId];
    } else {
      serverWords ||= statusEl.textContent;
      refused.push(`the ${rowName(row)} role`);
    }
  }

  // ── SPENDING (§7.2, phase 2b) — the per-PERSON axis, written LAST because it
  //    is the only one of the three that cannot lock anybody out of anything:
  //    policy can only deny, and a failure here leaves the visibility and role
  //    changes already landed rather than holding them hostage.
  //
  // ⚠️ ONE DOOR. These are the same two calls the matrix above makes, with
  // `principal_kind: 'user'` instead of `everyone`/`system`. There is no second
  // write path, and a per-person rule that skipped the door's checks (the
  // owner's 409, the unattended-path refusal) would be the interesting one.
  for (const key of Object.keys(e.spend ?? {})) {
    const { off, why } = e.spend[key];
    const [featureId, site] = key.split('|');
    const label = describeSpendKey(key);
    let ok;
    if (off) {
      ok = Boolean(
        await api('/api/estate/billing/rules', {
          method: 'POST',
          body: JSON.stringify({
            feature: featureId,
            site,
            principal_kind: 'user',
            principal_value: String(u.id),
            allow: false,
            why: (why || '').trim(),
          }),
        }),
      );
    } else {
      // ⚠️ TURNING IT BACK ON DELETES THE ROW rather than writing an `allow`
      // one. "No rule" IS the default state, and a table filling up with rows
      // that mean "the same as nothing" stops answering the only question it
      // exists to answer: what has been switched off here?
      const existing = (billingDir?.rules ?? []).find(
        (r) =>
          r.principal_kind === 'user' &&
          r.principal_value === String(u.id) &&
          r.feature === featureId &&
          r.site === site,
      );
      ok = existing
        ? Boolean(await api(`/api/estate/billing/rules/${existing.id}`, { method: 'DELETE' }))
        : true; // already on — nothing to remove, and that is a success
    }

    if (ok) {
      saved.push(`${label} ${off ? 'switched off' : 'back on'}`);
      delete e.spend[key];
    } else {
      serverWords ||= statusEl.textContent;
      refused.push(`spending for ${label}`);
    }
  }

  pruneEmpty(u);
  const who = u.display_name || u.email;
  const parts = [];
  if (saved.length) parts.push(`Saved for ${who}: ${saved.join(', ')}.`);
  if (refused.length) {
    parts.push(`Not saved: ${refused.join(' and ')} — still staged, tap Save to try again.`);
    if (serverWords) parts.push(serverWords);
  }
  if (!parts.length) parts.push(`Nothing was staged for ${who}.`);

  await loadDirectory(); // re-render from what the servers now say (clears the line)
  setStatus(parts.join(' '), refused.length ? 'warn' : '');
  saveBtn.disabled = false;
}

/**
 * The highest rung a site can express — used for the owner fact, never
 * hardcoded, because a rename in any app would rot a literal here.
 *
 * ⚠️ THE TWO FEDERATIONS ANSWER THEIR LADDERS IN OPPOSITE ORDERS, and this is
 * the one place that difference is allowed to live. The app Workers list theirs
 * highest-first (`dir.roles[0]`); the auth Worker's site-roles ladder is
 * cumulative and lists lowest-first (`dir.roles.at(-1)`). Getting this backwards
 * shows an owner as the LOWEST rung on the site, which reads as a demotion that
 * never happened.
 */
function topRung(row, dir) {
  return row.roleSource === 'audiobook' ? dir.roles[dir.roles.length - 1] : dir.roles[0];
}

/**
 * THE ROLE CONTROL FOR ONE SITE ROW — one function for all four sites, which is
 * the point (2026-08-17). It used to be two: appRoleCell wrote on `change` with
 * no confirmation, audiobookRoleCell staged and needed its own two-tap apply
 * button. Same class of decision, two gestures, and the owner had to remember
 * which row he was on.
 *
 * Now every row behaves identically: picking a rung STAGES it and nothing else.
 * The card's Save writes it. The cell renders exactly one of:
 *
 *   - a dropdown, when this caller may actually set something here;
 *   - a worded FACT (owner rank), which is never a control — an owner outranks
 *     anything this page can grant (owner decision 2026-08-16: "for anyone with
 *     owner rank dont even render options to change it. just always auto fill
 *     and write the max role possible for each site");
 *   - a worded REFUSAL naming its cause — no account row there yet, a rung
 *     above your own grant power, no grant power at all, or a Worker that did
 *     not answer.
 *
 * ⚠️ Never a disabled dropdown. A greyed control reads as "something you could
 * enable", and in every one of these cases there is nothing to enable.
 *
 * ⚠️ Escalation is enforced SERVER-SIDE (site-roles.ts's canGrant for the
 * audiobook ladder, each app's own `manageUsers` gate for the rest). This cell
 * MIRRORS that rather than re-deriving it: it offers only what `grantable`
 * names, so a control that would just be refused on submit is never drawn.
 */
function roleCell(u, row, onStage) {
  const cell = document.createElement('span');
  cell.className = 'perm-role';
  const truth = roleTruth(u, row);

  const worded = (className, text, title) => {
    const note = document.createElement('span');
    note.className = className;
    note.textContent = text;
    if (title) note.title = title;
    cell.appendChild(note);
    return cell;
  };

  if (truth.state === 'degraded') {
    return worded(
      'perm-warn',
      `${truth.why} — roles here cannot be read or set right now`,
      'This site answered with a problem rather than a roster. The estate row and every other site are unaffected; try Refresh.',
    );
  }

  // ⚠️ AN OWNER GETS A FACT, NOT A CONTROL — on every row (the audiobook row
  // was missed when the app rows got this, owner-reported 2026-08-16: "for the
  // audiobook portal it didnt force my role"). Read from the server's
  // OWNER_EMAILS, never inferred from a stored role: 'owner' is deliberately
  // never written to a site_roles doc, so inferring it from one would answer
  // "no" for every real owner. reconcileOwnerRoles() does the correcting, once
  // per load — never from inside a render function.
  if (isOwnerEmail(u)) {
    if (truth.state !== 'role') {
      return worded('perm-owner', 'owner · no account row there yet',
        'Owner — the site makes its row on their first sign-in there; the max rung is written once it exists.');
    }
    const top = topRung(row, truth.dir);
    const behind = truth.role !== top;
    const cellText = behind ? `owner · ${truth.role} → ${top}` : `owner · ${top}`;
    // ⚠️ WHO FIXES A LAGGING OWNER DIFFERS BY ROW, so the tooltip must not
    // claim otherwise (caught 2026-08-17 by exercising the render): only the
    // audiobook ladder is reconciled from this page (reconcileOwnerRoles, once
    // per load). An app row that is behind stays behind until someone fixes it
    // in that app, and saying "being corrected" there would be a promise this
    // page does not keep.
    const behindNote = row.roleSource === 'audiobook'
      ? `Currently ${truth.role}; this page corrects it automatically after each load.`
      : `Currently ${truth.role}. Nothing here changes it — fix it in that site itself.`;
    return worded(
      behind ? 'perm-owner perm-warn' : 'perm-owner',
      cellText,
      behind
        ? `Owner — should hold ${top}, this site's highest rung. ${behindNote}`
        : `Owner — holds ${top}, this site's highest rung. Not changeable here; 'owner' itself is DB-only and has no UI path, ever.`,
    );
  }

  if (truth.state === 'noaccount') {
    return worded('perm-note', 'no account yet — appears on first sign-in there',
      'This site makes a person\'s row the first time they sign in there. Until then there is nothing to hold a role. Not an error.');
  }

  let options;
  if (row.roleSource === 'audiobook') {
    const grantable = Array.isArray(truth.dir.grantable) ? truth.dir.grantable : [];
    const canTouchCurrent = truth.role === 'none' || grantable.includes(truth.role);
    if (!canTouchCurrent) {
      return worded('perm-note',
        truth.role === 'owner' ? 'owner (DB-only — no UI path, ever)' : `${truth.role} (outranks your grant power)`,
        'You may only grant or revoke rungs strictly beneath your own, which the auth Worker enforces server-side. This row is above that line.');
    }
    if (!grantable.length) {
      return worded('perm-note', 'none — you hold no grant power on this ladder',
        'Your own rung here grants nothing beneath it, so there is no rung to offer.');
    }
    // 'none' is a real, storable state on this ladder (guest is never written).
    // ⚠️ HIGHEST-FIRST, to match the app rows (owner, 2026-08-17: "one site is
    // lowest to high and the rest are high to low. can you make audiobook/ebook
    // high to low?"). `grantable` arrives lowest-first (the auth Worker's
    // cumulative ladder — see topRung), so it is reversed for DISPLAY only;
    // 'none' is beneath every rung, so it closes the list.
    options = [...grantable].reverse().concat('none');
  } else {
    options = truth.dir.roles;
  }

  const shown = effectiveRole(u, row);
  const select = document.createElement('select');
  select.setAttribute('aria-label', `${rowName(row)} role for ${u.email}`);
  for (const role of options) {
    const opt = document.createElement('option');
    opt.value = role;
    opt.textContent = role;
    select.appendChild(opt);
  }
  select.value = options.includes(shown) ? shown : truth.role;
  select.classList.toggle('perm-staged', stagedRole(u, row) !== undefined);

  select.addEventListener('change', () => {
    // STAGE ONLY. The network is the Save button's business.
    editsFor(u).roles[row.id] = select.value;
    const stillStaged = stagedRole(u, row) !== undefined;
    select.classList.toggle('perm-staged', stillStaged);
    onStage();
  });

  cell.appendChild(select);
  return cell;
}

/**
 * Keep every OWNER at the top of the audiobook ladder, automatically.
 *
 * Owner decision 2026-08-16: *"just always auto fill and write the max role
 * possible for each site."* An owner outranks anything this page can grant, so
 * their stored role is not a choice — it is a value that should simply always
 * be correct, and drift in it is a bug rather than a preference.
 *
 * ⚠️ Runs ONCE after the directory loads, never from inside a render function.
 * A cell that wrote as a side effect of being drawn would re-fire on every
 * re-render, every sort and every filter change — a storm of POSTs triggered by
 * scrolling.
 *
 * ⚠️ Only ever writes the TOP role to a KNOWN OWNER, so the sole direction this
 * can move anyone is one the owner has already decided is theirs by rank. It
 * cannot promote a non-owner: the guard is the server's own ownerEmails list,
 * the same one the gates use. If the server refuses anyway (an owner whose
 * caller lacks grant power — e.g. an admin viewing an owner's row), the refusal
 * stands and is reported, not retried.
 *
 * Silent by design when there is nothing to do, which is the normal case.
 */
async function reconcileOwnerRoles() {
  const dir = siteRolesDir;
  if (!dir || !dir.ok || !Array.isArray(dir.ownerEmails) || !dir.ownerEmails.length) return;
  const top = dir.roles[dir.roles.length - 1];
  if (!top) return;

  const behind = dir.ownerEmails.filter((email) => (dir.byEmail.get(email)?.role ?? 'none') !== top);
  if (!behind.length) return;

  const fixed = [];
  for (const email of behind) {
    const ok = await postSiteRole(email, top);
    if (ok) {
      const prev = dir.byEmail.get(email);
      dir.byEmail.set(email, { ...(prev ?? { uid: '', displayName: '' }), email, role: top });
      fixed.push(email);
    }
  }
  if (fixed.length) {
    setStatus(`Owner role set to ${top} for ${fixed.join(', ')}.`, 'owner');
    // ⚠️ This said `render()` — a function that does not exist in this module
    // and never did (found 2026-08-17 while merging the catalog rows). It threw
    // ReferenceError inside a `void`-ed async call, so it failed SILENTLY: the
    // status line said the owner's role had been corrected while the cell kept
    // showing the stale rung until the next manual refresh. renderFilteredList
    // is the repaint every other mutation path uses.
    renderFilteredList();
  }
}

/**
 * THE DERIVED CAPABILITY LINE — the grid's fourth column.
 *
 * ⚠️ DERIVED, NEVER EDITABLE. It is the rung's meaning read straight off the
 * ladder: for Audiobooks/Ebooks, the LIVE summary the auth Worker sends with
 * its capability map (so the page cannot drift from the server's own idea of
 * what a rung does); for the app rows, which have no such endpoint, the
 * one-line meanings copied from the owner-approved role-capability-map.
 *
 * ⚠️ A rung with no documented meaning says so rather than inventing one.
 */
function capabilityText(u, row) {
  const role = effectiveRole(u, row);
  if (role === null) return 'no role here yet — nothing to derive.';

  let summary = null;
  if (row.roleSource === 'audiobook' && roleTreeDir?.ok) {
    summary = roleTreeDir.capabilities.find((c) => c.role === role)?.summary ?? null;
  }
  summary ??= RUNG_MEANINGS[role] ?? null;
  let text = summary
    ? `${role} — ${summary}`
    : `${role} — no documented summary for this rung (that site answers its own vocabulary).`;

  // ⚠️ THE DOWNLOAD FACT LIVES HERE NOW, AND NOWHERE ELSE (owner, 2026-08-17,
  // looking at the live page: *"what is this download: admin + role tag it
  // looks bad and idk what its trying to tell me."*). It used to be a little
  // standalone tag hanging off the Audiobooks/Ebooks row, which made it a
  // fifth thing on a row and answered a question nobody had asked yet.
  // Downloading is a capability of a rung, so it belongs in the column that
  // says what a rung can do — appended only when the live summary has not
  // already said it, so this never doubles up if the Worker's own wording
  // grows to mention it.
  if (row.roleSource === 'audiobook' && role === EBOOK_DOWNLOAD_RUNG && !/download/i.test(text)) {
    text += ' Includes downloading ebook files.';
  }
  return text;
}

/**
 * THE SPENDING CELL AND ITS DRAWER — one site row of one member's card (§7.2).
 *
 * Returns `{ cell, drawer, refresh }`. The drawer is a FULL-WIDTH sibling
 * appended after the row rather than content inside the cell: the cell is one
 * column of a five-column grid, and a checklist rendered inside it would be a
 * paragraph three words wide.
 *
 * ⚠️ GRANT-CLASS, like every other control on this page. Ticking a box changes
 * nothing — it stages, the cell is outlined, the card's ONE Save writes it
 * beside the visibility boxes and the role dropdowns. There is no second Save
 * button here and there must never be one.
 */
function spendCell(u, row, onStage) {
  const cell = permCell('perm-spend', 'Spending');
  const worded = (className, text, title) => {
    const note = document.createElement('span');
    note.className = className;
    note.textContent = text;
    if (title) note.title = title;
    cell.appendChild(note);
    return { cell, drawer: null, refresh: () => {} };
  };

  // ⚠️ The four causes of "no answer" stay distinct. An unreachable or
  // approver-refused billing route is not "this person spends nothing".
  if (!billingDir) {
    return worded(
      'perm-note',
      'not loaded',
      'The spending rules did not answer on this load, so what this person may spend cannot be shown or changed. It is approver-gated, like the Spending panel above. Try Refresh.',
    );
  }
  const site = billingSiteFor(row);
  if (!site) {
    return worded('perm-note', 'n/a', 'Nothing on this site can bill the model.');
  }
  const features = spendFeaturesFor(site);
  if (!features.length) {
    return worded('perm-note', 'n/a', 'No registered money path exists on this site.');
  }
  const blocked = spendBlocked(u, row, site);
  if (blocked) return worded(blocked.cls, blocked.text, blocked.title);

  const drawer = document.createElement('div');
  drawer.className = 'perm-drawer';
  const drawerKey = `${u.id}|${row.id}`;
  drawer.hidden = !openSpendDrawers.has(drawerKey);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'spend-toggle';
  btn.setAttribute('aria-expanded', String(!drawer.hidden));
  const broadNote = document.createElement('span');
  broadNote.className = 'perm-note spend-some';
  cell.append(btn, broadNote);

  const lineRefreshers = [];

  const refresh = () => {
    const offNow = features.filter((f) => effectiveSpend(u, f, site, row));
    const stagedHere = features.some((f) => stagedSpend(u, f, site, row) !== undefined);
    btn.textContent = offNow.length ? `⊘ ${offNow.length} off` : 'all on';
    btn.dataset.on = String(offNow.length === 0);
    if (stagedHere) btn.dataset.staged = 'true';
    else delete btn.dataset.staged;
    btn.title = offNow.length
      ? `${offNow.length} money path${offNow.length === 1 ? '' : 's'} switched off for this person here. Open to change it.`
      : 'No money path on this site is switched off for this person by a rule naming them. Open to switch one off.';

    // Denies this column does NOT own — an everyone/system row, a rule for
    // their rung, or a wildcard. Stated, because "all on" over the top of a
    // site-wide off is the same lie as a green light on a dead wire.
    const broadOff = features.filter((f) => spendReach(u, f, site, row).broader.length > 0);
    broadNote.hidden = broadOff.length === 0;
    broadNote.textContent = broadOff.length ? `· ${broadOff.length} off by a wider rule` : '';
    broadNote.title = broadOff.length
      ? `Also switched off here for everyone, for an unattended cron, or for this person's rung: ${broadOff
          .map((f) => f.label)
          .join(', ')}. Those rules are the Spending panel's, not this column's — this column only ever names one person.`
      : '';

    for (const fn of lineRefreshers) fn();
  };

  btn.addEventListener('click', () => {
    drawer.hidden = !drawer.hidden;
    btn.setAttribute('aria-expanded', String(!drawer.hidden));
    if (drawer.hidden) openSpendDrawers.delete(drawerKey);
    else openSpendDrawers.add(drawerKey);
  });

  const head = document.createElement('p');
  head.className = 'perm-drawer-head';
  head.textContent =
    `What ${u.display_name || u.email} may spend on ${siteName(site)}. ` +
    'Unticking one switches it off for this person only; ticking it back removes the rule. ' +
    'Nothing is written until you Save this card, and a change takes effect within 10 minutes — the same delay as a revocation.';
  drawer.appendChild(head);

  const list = document.createElement('ul');
  list.className = 'spend-list';
  for (const feature of features) {
    const { li, refresh: lineRefresh } = spendLine(u, row, site, feature, onStage);
    lineRefreshers.push(lineRefresh);
    list.appendChild(li);
  }
  drawer.appendChild(list);

  const foot = document.createElement('p');
  foot.className = 'perm-drawer-head';
  foot.textContent =
    'Switching a money path off only ever stops spending: the site’s own gate — a rung’s capability, a missing key, an env posture — still applies in front of this, and ticking one back on grants nobody anything they could not already do.';
  drawer.appendChild(foot);

  refresh();
  return { cell, drawer, refresh };
}

/**
 * One money path on one person's drawer.
 *
 * ⚠️ A `system`-ONLY PATH GETS A FACT, NOT A CONTROL — never a disabled
 * checkbox, following this page's standing rule that a greyed control reads as
 * "something you could enable". `system` resolves alone, so a per-person row
 * against the hourly sweep would match nothing at all; the auth Worker refuses
 * to store one (`principal_not_applicable`) and this says the same thing before
 * anybody clicks.
 */
function spendLine(u, row, site, feature, onStage) {
  const li = document.createElement('li');
  li.className = 'spend-line';

  const head = document.createElement('div');
  const strong = document.createElement('strong');
  strong.textContent = feature.label;
  const cost = document.createElement('span');
  cost.className = 'spend-cost';
  // ⚠️ "the code's own estimate", never "spend" — the measured number is the
  // usage meter's question and this surface must not answer it.
  cost.textContent = ` · ${feature.cost}`;
  head.append(strong, cost);

  const notes = document.createElement('span');
  notes.className = 'perm-note spend-detail';

  const personCan = feature.principals.includes('person');
  const alsoSystem = feature.principals.includes('system');

  if (!personCan) {
    const fact = document.createElement('span');
    fact.className = 'perm-note';
    fact.textContent = '⏱ unattended — nobody triggers it, so there is nothing per-person to switch';
    fact.title =
      'This money path runs on a cron with no user. A per-person rule could never match it, so the only switch that works is the site-wide one on the Spending panel above.';
    li.append(head, fact);
    return { li, refresh: () => {} };
  }

  const key = billingKey(feature.id, site);
  const label = document.createElement('label');
  label.className = 'perm-box';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.setAttribute('aria-label', `${feature.label} on ${siteName(site)} for ${u.email}`);
  label.append(box, ' may spend');

  const whyLabel = document.createElement('label');
  whyLabel.className = 'ctl spend-line-why';
  const whySpan = document.createElement('span');
  whySpan.className = 'ctl-label';
  // ⚠️ REQUIRED, and the label says WHY it is required rather than marking it
  // with an asterisk. A switched-off money path is invisible: in six months
  // "why can she not run cover search?" has exactly one cheap answer, and it is
  // this box.
  whySpan.textContent = 'Why (required — a switched-off money path is invisible, and this is the only record of the reason)';
  const why = document.createElement('input');
  why.type = 'text';
  why.className = 'ctl-input';
  why.maxLength = 500;
  why.dataset.spendWhy = `${u.id}|${key}`;
  why.placeholder = 'e.g. forty research runs in one weekend';
  whyLabel.append(whySpan, why);

  const refresh = () => {
    const off = effectiveSpend(u, feature, site, row);
    const staged = stagedSpend(u, feature, site, row);
    box.checked = !off;
    box.classList.toggle('perm-staged', staged !== undefined);

    const { exact, broader } = spendReach(u, feature, site, row);
    const bits = [];
    if (alsoSystem) {
      bits.push(
        'also runs unattended — this switch covers the person half only; the cron needs the site-wide switch',
      );
    }
    if (broader.length) {
      const r = broader[0];
      bits.push(
        r.principal_kind === 'role'
          ? `already off for the ${r.principal_value} rung here`
          : r.principal_kind === 'system'
            ? 'already off for the unattended run here'
            : r.feature === '*' || r.site === '*'
              ? `already off by a wider rule (${r.feature} on ${r.site})`
              : 'already off for everyone on this site',
      );
    }
    if (exact && exact.allow === false && staged === undefined) {
      bits.push(`switched off by ${exact.updated_by} — “${exact.why}”`);
    }
    notes.textContent = bits.join(' · ');
    notes.hidden = bits.length === 0;

    // The Why box exists only while there is a deny to explain, and only for a
    // NEW one — an existing rule already carries its reason, shown above.
    const needsWhy = staged !== undefined && staged.off;
    whyLabel.hidden = !needsWhy;
    if (needsWhy && why.value !== staged.why) why.value = staged.why;
  };

  box.addEventListener('change', () => {
    // STAGE ONLY. The card's Save owns the network (see the grammar).
    const e = editsFor(u);
    const wasOff = truthSpend(u, feature, site, row);
    const off = !box.checked;
    if (off === wasOff) delete e.spend[key];
    else e.spend[key] = { off, why: e.spend[key]?.why ?? '' };
    pruneEmpty(u);
    onStage();
    if (!whyLabel.hidden) why.focus();
  });

  why.addEventListener('input', () => {
    const e = pendingEdits.get(u.id);
    if (e?.spend?.[key]) e.spend[key].why = why.value;
    // ⚠️ Deliberately does NOT call onStage(): a full refresh mid-typing would
    // rewrite this input's value from the bag and fight the caret. The count is
    // already right — the edit was staged when the box was ticked.
  });

  li.append(head, label, notes, whyLabel);
  refresh();
  return { li, refresh };
}

/** One grid cell, carrying the column name so the phone layout can print it. */
function permCell(className, column) {
  const el = document.createElement('span');
  el.className = `perm-cell ${className}`.trim();
  if (column) el.dataset.col = column;
  return el;
}

/**
 * ⚠️ THE PERMISSION MAP FOR ONE MEMBER — this page's centerpiece (owner order
 * 2026-08-17: "maybe just make a full permission map after normalizing
 * everything").
 *
 * One row per site — the SAME rows, in the SAME order, as the "Permission map"
 * disclosure at the top — and the SAME five cells on every one of them:
 *
 *   site │ visible │ role │ what that role can do │ spending
 *
 * ⚠️ THE FIFTH COLUMN ARRIVED 2026-09-05 (design §7.2, phase 2b) and it is the
 * per-PERSON axis of the Spending panel above, which is the per-SITE one. It
 * fills the existing shape rather than inventing a layout: one cell, one
 * summary, and a drawer that opens under the row. It writes through the SAME
 * door the matrix uses, with `principal_kind: 'user'`, and it stages into the
 * SAME per-card Save as the boxes and the dropdowns — there is no second Save
 * button on this page and there must never be one.
 *
 * which is deliberately the shape of docs/info/role-capability-map.md, the map
 * the owner approved, rendered live for this person. The old block drew a line
 * per surface with whatever cells that surface happened to own, which is how
 * four different ways to change a permission accumulated without anyone
 * deciding to have four.
 *
 * ⚠️ `catKeys` IS A LIST because one row can cover more than one grant:
 * Audiobooks/Ebooks is one site behind one ladder with two visibility grants on
 * it (f7697f4), so that row carries TWO boxes beside ONE dropdown, and its
 * download note rides in the capability cell where the rung it names is stated.
 *
 * ⚠️ The wire vocabulary is untouched: every box still carries its own
 * `data-cat`, and the save still rebuilds the whole array from CATALOGS, so a
 * merged row saves both grants independently and in canonical order.
 */
function permGrid(u, afterStage) {
  const grid = document.createElement('div');
  grid.className = 'perm-grid';

  const header = document.createElement('div');
  header.className = 'perm-row perm-head';
  for (const [label, cls] of [['Site', 'perm-name'], ['Visible', ''], ['Role', ''], ['What that role can do', ''], ['Spending', '']]) {
    const h = permCell(cls);
    h.textContent = label;
    header.appendChild(h);
  }
  grid.appendChild(header);

  const capCells = new Map();
  const spendRefreshers = [];
  let refreshFoot = () => {};
  const onStage = () => {
    // The derived column previews the STAGED rung — that is the point of
    // deriving it: you see what the change would mean before you commit it.
    for (const [rowId, cell] of capCells) {
      const row = SITE_ROWS.find((r) => r.id === rowId);
      cell.firstChild.textContent = capabilityText(u, row);
    }
    // Every spending cell repaints, not only the one that changed — the same
    // stance the derived column takes above. Four cells is cheap, and a
    // per-cell refresh path would be a second place for "⊘ 2 off" to go stale.
    // ⚠️ It repaints from the LIVE rules and the staged bag, never from the
    // staged ROLE: a rung nobody has saved yet cannot already carry a deny, and
    // claiming otherwise would preview a rule that does not exist.
    for (const fn of spendRefreshers) fn();
    refreshFoot();
    afterStage?.();
  };

  const kindHeading = (kind) => {
    const h = document.createElement('div');
    h.className = 'perm-kind';
    h.textContent = kind;
    grid.appendChild(h);
  };
  forEachRowByKind(kindHeading, (row) => {
    const line = document.createElement('div');
    line.className = 'perm-row';

    const name = permCell('perm-name');
    name.textContent = row.label;
    line.appendChild(name);

    const vis = permCell('perm-vis', 'Visible');
    if (Array.isArray(u.visibility)) {
      for (const catKey of row.catKeys) {
        const label = document.createElement('label');
        label.className = 'perm-box';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.dataset.cat = catKey;
        box.checked = effectiveVis(u, catKey);
        box.classList.toggle('perm-staged', stagedVis(u, catKey) !== undefined);
        box.setAttribute('aria-label', `${siteName(catKey)} visible to ${u.email}`);
        box.addEventListener('change', () => {
          // STAGE ONLY — the Save button owns the network (see the grammar).
          editsFor(u).vis[catKey] = box.checked;
          box.classList.toggle('perm-staged', stagedVis(u, catKey) !== undefined);
          onStage();
        });
        // A lone box says "visible"; a shared row names its shelf, because
        // "visible" twice on one line is two identical controls with no way to
        // tell them apart.
        label.append(box, row.catKeys.length > 1 ? ` ${CATALOG_LABELS[catKey] || catKey}` : ' visible');
        vis.appendChild(label);
      }
    } else {
      const note = document.createElement('span');
      note.className = 'perm-note';
      note.textContent = 'not reported';
      vis.appendChild(note);
    }
    line.appendChild(vis);

    const role = roleCell(u, row, () => onStage());
    role.classList.add('perm-cell');
    role.dataset.col = 'Role';
    line.appendChild(role);

    const cap = permCell('perm-cap', 'Can');
    const capText = document.createElement('span');
    capText.textContent = capabilityText(u, row);
    cap.appendChild(capText);
    capCells.set(row.id, cap);
    line.appendChild(cap);

    // ⚠️ THE FIFTH COLUMN (§7.2). Its drawer is a full-width sibling of the
    // row, not a child of the cell — see spendCell().
    const spend = spendCell(u, row, onStage);
    line.appendChild(spend.cell);
    spendRefreshers.push(spend.refresh);

    grid.appendChild(line);
    if (spend.drawer) grid.appendChild(spend.drawer);
  });

  // ⚠️ THE `estate` SITE HAS NO ROW HERE, AND THE PAGE SAYS SO RATHER THAN
  // LOOKING COMPLETE. This grid is one row per CATALOG — a place somebody is
  // granted, with a rung and a visibility box. `estate` (GABI in Discord, the
  // apex shelf scanner) is a place that BILLS but is not a catalog anyone is
  // granted, so it has no rung, no box and no row to hang a fifth cell on.
  // Inventing one would mean three of its four cells were worded refusals.
  // Its money paths are switchable for everyone on the Spending panel above.
  if (billingDir?.sites?.includes('estate') && spendFeaturesFor('estate').length) {
    const gap = document.createElement('p');
    gap.className = 'perm-drawer-head';
    gap.textContent =
      `GABI and the apex scanner are not rows here — they are not catalogues anybody is granted, so there is no rung to switch off against. ` +
      `Their ${spendFeaturesFor('estate').length} money paths are switchable for everyone on the Spending panel above.`;
    grid.appendChild(gap);
  }

  // ── The one Save. See the header comment for why it is per member. ────────
  const foot = document.createElement('div');
  foot.className = 'perm-foot';
  const hint = document.createElement('span');
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'btn small';
  save.textContent = 'Save permissions';
  save.addEventListener('click', () => savePermissions(u, save));
  const discard = document.createElement('button');
  discard.type = 'button';
  discard.className = 'btn small quiet';
  discard.textContent = 'Discard';
  discard.addEventListener('click', () => {
    pendingEdits.delete(u.id);
    renderFilteredList(); // repaint from server truth; the card stays expanded
  });
  // ⚠️ THE SAVE APPEARS, IT DOES NOT SIT THERE DISABLED. Owner, 2026-08-17,
  // looking at the live page: *"I think you should do a confirm/save button and
  // no set role button for each role. have the save button appear on each
  // persons box when a change is made."* A permanently-visible disabled button
  // is a control that spends its whole life refusing, and it makes a clean card
  // look like an unfinished one — so the whole footer is absent until something
  // is staged, and arrives (count, Save, Discard) the moment anything in this
  // card is touched.
  refreshFoot = () => {
    const n = countStaged(u);
    foot.hidden = !n;
    hint.className = 'perm-unsaved';
    hint.textContent = n
      ? `${n} unsaved change${n === 1 ? '' : 's'} — nothing is written until you Save.`
      : '';
    save.disabled = !n;
  };
  refreshFoot();
  foot.append(save, discard, hint);
  grid.appendChild(foot);

  return grid;
}

/** The collapsed one-liner: what this member can see and be, at a glance. */
function permScanLine(u) {
  const sees = groupedNames(CATALOGS.filter((cat) => truthVis(u, cat)));
  const roles = [];
  for (const row of SITE_ROWS) {
    const truth = roleTruth(u, row);
    if (truth.state === 'role' && truth.role && truth.role !== 'none') roles.push(`${truth.role} on ${rowName(row)}`);
  }
  const bits = [sees ? `sees ${sees}` : 'sees nothing yet'];
  if (roles.length) bits.push(roles.join(' · '));
  // ⚠️ A per-person spending deny is otherwise INVISIBLE until somebody opens
  // the card and then opens the drawer, which is two gestures too many for a
  // fact that answers "why can she not run cover search?".
  let off = 0;
  for (const row of SITE_ROWS) {
    const site = billingSiteFor(row);
    if (!site) continue;
    for (const f of spendFeaturesFor(site)) if (truthSpend(u, f, site, row)) off++;
  }
  if (off) bits.push(`⊘ ${off} money path${off === 1 ? '' : 's'} off`);
  const n = countStaged(u);
  if (n) bits.push(`${n} unsaved`);
  return bits.join(' · ');
}

function userCard(u) {
  const li = document.createElement('li');
  li.className = 'user';
  // Stable handle for the #member=<email> anchor (revealAnchoredMember).
  li.dataset.email = String(u.email).toLowerCase();

  const head = document.createElement('div');
  head.className = 'user-head';

  const name = document.createElement('span');
  name.className = 'user-name';
  name.textContent = u.display_name || u.email;
  head.appendChild(name);

  if (u.display_name) {
    const email = document.createElement('span');
    email.className = 'user-email';
    email.textContent = u.email;
    head.appendChild(email);
  }

  const badge = document.createElement('span');
  badge.className = `badge ${u.status}`;
  badge.textContent = u.status;
  head.appendChild(badge);

  if (u.is_approver) {
    const ap = document.createElement('span');
    ap.className = 'badge approved';
    ap.textContent = 'approver';
    head.appendChild(ap);
  }

  // The estate devops capability (0003, owner 2026-08-15): unlisted runbook
  // pages + the status page's Operations. Badged only when it is the ROW's
  // own flag — approvers hold it implicitly and already wear a badge.
  if (u.is_devops) {
    const dv = document.createElement('span');
    dv.className = 'badge approved';
    dv.textContent = 'devops';
    head.appendChild(dv);
  }

  // Dev-lane access (0011, owner 2026-08-17: "a way in the estate to manage
  // dev access for ebook"). ⚠️ Badged on `dev_access` — the row's own HAND
  // GRANT — and deliberately NOT on `dev_access_effective`: a devops row would
  // otherwise wear two badges saying the same thing, and the second one would
  // vanish the moment devops was removed, reading as a grant that was taken
  // away when nothing about this person's own grants changed. Same stance the
  // devops badge above takes towards approvers.
  if (u.dev_access) {
    const da = document.createElement('span');
    da.className = 'badge approved';
    da.textContent = 'dev access';
    head.appendChild(da);
  }

  li.appendChild(head);

  const meta = document.createElement('p');
  meta.className = 'user-meta';
  const bits = [`origin ${u.origin}`, `first seen ${u.first_seen_at}`];
  if (u.decided_at) bits.push(`decided ${u.decided_at}`);
  meta.textContent = bits.join(' · ');
  li.appendChild(meta);

  // ── THE PERMISSION MAP, behind a per-member disclosure ───────────────────
  // Collapsed by default (owner order 2026-08-17: "expanding a member shows
  // the complete grid"): the head line answers "who is this and what do they
  // hold" for scanning a whole directory, and the grid answers "what exactly,
  // and change it" for the one person you came for. Which cards are open lives
  // in expandedMembers, NOT in the DOM, so a search keystroke or a sort change
  // (both of which rebuild every card) does not shut the card you are working
  // in.
  const perm = document.createElement('details');
  perm.className = 'perm';
  perm.open = expandedMembers.has(li.dataset.email);
  const permSummary = document.createElement('summary');
  permSummary.className = 'adv-summary perm-summary';
  const permTitle = document.createElement('span');
  permTitle.className = 'ctl-label';
  permTitle.textContent = 'Permissions';
  const permScan = document.createElement('span');
  permScan.className = 'perm-scan';
  permScan.textContent = permScanLine(u);
  permSummary.append(permTitle, permScan);
  perm.appendChild(permSummary);
  // The collapsed one-liner keeps counting unsaved edits while the card is open,
  // so collapsing it never hides the fact that something is staged.
  perm.appendChild(permGrid(u, () => { permScan.textContent = permScanLine(u); }));
  perm.addEventListener('toggle', () => {
    if (perm.open) expandedMembers.add(li.dataset.email);
    else expandedMembers.delete(li.dataset.email);
  });
  li.appendChild(perm);

  const actions = document.createElement('div');
  actions.className = 'user-actions';

  // ⚠️ EVERY ESTATE-STATUS ACTION IS TWO-TAP, INCLUDING APPROVE (2026-08-17).
  // Revoke, approver and devops have been two-tap since the owner's order of
  // 2026-08-15 ("so I don't accidentally remove people from key roles");
  // Approve was the one exception, justified as "common, additive, low-stakes"
  // — but make-approver and make-devops are additive and low-stakes too and
  // confirm anyway, so the exception was not a rule, it was a leftover. One
  // gesture for this whole row is one less thing to know.
  if (u.status !== 'approved') {
    actions.appendChild(confirmBtn('Approve', '', () =>
      mutate(`/api/estate/users/${u.id}/status`, { status: 'approved' })));
  }
  if (u.status !== 'revoked') {
    actions.appendChild(confirmBtn('Revoke', 'danger', () =>
      mutate(`/api/estate/users/${u.id}/status`, { status: 'revoked' })));
  }
  if (u.status === 'approved') {
    actions.appendChild(u.is_approver
      ? confirmBtn('Remove approver', 'quiet', () =>
          mutate(`/api/estate/users/${u.id}/approver`, { is_approver: false }))
      : confirmBtn('Make approver', 'quiet', () =>
          mutate(`/api/estate/users/${u.id}/approver`, { is_approver: true })));
    // Devops (0003): pointless to toggle on an approver — they hold every
    // devops surface implicitly — so the button only renders for the rest.
    if (!u.is_approver) {
      actions.appendChild(u.is_devops
        ? confirmBtn('Remove devops', 'quiet', () =>
            mutate(`/api/estate/users/${u.id}/devops`, { is_devops: false }))
        : confirmBtn('Make devops', 'quiet', () =>
            mutate(`/api/estate/users/${u.id}/devops`, { is_devops: true })));
    }

    // ── DEV-LANE ACCESS (0011, owner order 2026-08-17) ────────────────────
    // *"i need a way in the estate to manage dev access for ebook, add a
    // button for give dev access also make devops always able to see dev
    // envs."* Both halves are here: the button, and the reason it is
    // sometimes NOT a button.
    //
    // ⚠️ THREE CASES, AND ONLY ONE OF THEM IS A CONTROL — the page's standing
    // rule that a control which cannot change the outcome must not be drawn
    // (§9.1's third class: words that name the cause, never a disabled or
    // no-op control):
    //
    //   owner              a FACT. OWNER_EMAILS forces the answer server-side
    //                      and no button here could change it — the same
    //                      treatment the permission grid gives owner rank.
    //   devops / approver  a FACT. They hold the dev lane implicitly (the
    //                      owner's "always"), computed server-side by
    //                      devAccessAllows(), so flipping the stored flag
    //                      would move a number and change nothing anyone can
    //                      see. Exactly why no devops button is drawn for an
    //                      approver two lines above.
    //   everyone else      the two-tap button. STATUS-class, confirmBtn, the
    //                      shared idiom from assets/estate-controls.js.
    //
    // ⚠️ `dev_access_effective` is READ, never re-derived. The Worker computes
    // "devops implies dev access" in one place; a second copy of that rule
    // living in this file is free to drift from the one that decides.
    const devFact = (className, text, title) => {
      const s = document.createElement('span');
      s.className = `user-fact ${className}`;
      s.textContent = text;
      s.title = title;
      return s;
    };
    if (isOwnerEmail(u)) {
      actions.appendChild(devFact(
        'perm-owner',
        'dev access · owner, always',
        'Owner — OWNER_EMAILS answers yes to every estate question, dev access included. Not changeable here.',
      ));
    } else if (u.is_approver || u.is_devops) {
      actions.appendChild(devFact(
        'perm-note',
        u.is_devops ? 'dev access · via devops' : 'dev access · via approver',
        'Devops and approvers see the dev environments implicitly (owner: "make devops always able to see dev envs"). '
          + 'Nothing to grant — remove devops and the dev access goes with it.',
      ));
    } else {
      actions.appendChild(u.dev_access
        ? confirmBtn('Remove dev access', 'quiet', () =>
            mutate(`/api/estate/users/${u.id}/dev-access`, { dev_access: false }))
        : confirmBtn('Give dev access', 'quiet', () =>
            mutate(`/api/estate/users/${u.id}/dev-access`, { dev_access: true })));
    }
  }

  li.appendChild(actions);
  return li;
}

/** A small table with the given header cells. Returns { table, tbody }. */
function ladderTable(headers) {
  const table = document.createElement('table');
  table.className = 'role-tree-table';
  const thead = document.createElement('thead');
  const tr = document.createElement('tr');
  for (const h of headers) {
    const th = document.createElement('th');
    th.textContent = h;
    tr.appendChild(th);
  }
  thead.appendChild(tr);
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  table.appendChild(tbody);
  return { table, tbody };
}

/** One site's subsection in the map: a title, then its ladder or the reason there isn't one. */
function ladderSection(title, subtitle) {
  const section = document.createElement('section');
  section.className = 'ladder-site';
  const h = document.createElement('span');
  h.className = 'ctl-label ladder-site-title';
  h.textContent = title;
  section.appendChild(h);
  if (subtitle) {
    const p = document.createElement('p');
    p.className = 'role-tree-note';
    p.textContent = subtitle;
    section.appendChild(p);
  }
  return section;
}

/**
 * ⚠️ THE PERMISSION MAP — EVERY SITE'S LADDER, one subsection each (owner order
 * 2026-08-17, verbatim: *"at the top we have a tree for audio and ebooks but
 * not one for the other sites"*).
 *
 * It was one ladder — the audiobook/ebooks one, from GET /site-roles/tree —
 * and nothing at all for the library, the games shelf or Sam's library. So the
 * page taught the reader that one site had an explainable ladder and the other
 * three had dropdowns you were expected to already understand.
 *
 * Now: one subsection per SITE_ROWS row, in the same order and under the same
 * names as every member's grid below, each built from THAT site's own answered
 * vocabulary. The Audiobooks/Ebooks ladder keeps its richer table (the auth
 * Worker sends per-rung summaries, who may grant them, and whether Firestore
 * rules enforce them yet); the app ladders get what their API actually answers
 * — the ordered list of rungs — annotated with the one-line meanings from the
 * owner-approved role-capability-map, and NOTHING invented beyond that.
 *
 * Each site degrades on its own: an unreachable Worker costs one subsection.
 */
function renderPermissionMap() {
  const details = document.getElementById('permission-map');
  const body = document.getElementById('permission-map-body');
  if (!details || !body) return;

  const anyLoaded = roleTreeDir || siteRolesDir || APPS.some((a) => appDirs[a.key]);
  if (!anyLoaded) {
    details.hidden = true;
    return;
  }
  details.hidden = false;
  body.innerHTML = '';

  const kindHeading = (kind) => {
    const h = document.createElement('div');
    h.className = 'perm-kind';
    h.textContent = kind;
    body.appendChild(h);
  };
  forEachRowByKind(kindHeading, (row) => {
    body.appendChild(row.roleSource === 'audiobook' ? audiobookLadder(row) : appLadder(row));
  });

  const note = document.createElement('p');
  note.className = 'role-tree-note';
  note.textContent =
    'Every ladder is cumulative and every grant is strictly beneath your own rung, enforced by the site that owns it — never by this page. ' +
    'The words differ per site on purpose and are never translated here. ' +
    '⚠️ The audiobook "member" rung is NOT the same thing as an approved estate member in the directory below.';
  body.appendChild(note);
}

// ---------------------------------------------------------------------------
// THE SPENDING PANEL — "who and what is ALLOWED to bill"
// (docs/info/llm-billing-control-design.md §7.1, phase 2)
//
// Owner ask 2026-08-24: *"we need a way to toggle what can bill the LLM and
// what can't inside the admin page somewhere."*
//
// ⚠️ FEATURES AS ROWS, SITES AS COLUMNS — the TRANSPOSE of the permission grid
// below, deliberately. The question here is "what is switched on where", not
// "what can this person do", and drawing it the other way round would make the
// two panels look like the same table disagreeing with itself.
//
// ⚠️ THIS PANEL OWNS ONE QUESTION AND LINKS OUT FOR THE OTHERS. It is a POLICY
// switch. "How much has been spent" is /status/agents' measurement; "pause the
// pipeline tonight" is /status's TIME control. A number worth showing twice is
// a number that will eventually disagree with itself, so neither is restated
// here — both are links.
//
// 🔴 EVERY SWITCH HERE CAN ONLY DENY. Turning a cell ON removes the rule and
// returns the cell to "no rule", which is today's behaviour; it never grants
// anybody anything they could not already do, because the site's own gate
// (a capability, a secret, an env posture) is still ANDed in front of it.
// ---------------------------------------------------------------------------

/** `feature|site` → the rules that reach that cell, split by who they name. */
function billingCellRules(featureId, site) {
  const rules = billingDir?.rules ?? [];
  const reaches = (r) =>
    (r.feature === featureId || r.feature === '*') && (r.site === site || r.site === '*');
  return {
    broad: rules.filter((r) => reaches(r) && (r.principal_kind === 'everyone' || r.principal_kind === 'system')),
    narrow: rules.filter((r) => reaches(r) && (r.principal_kind === 'user' || r.principal_kind === 'role')),
  };
}

/**
 * The four cell states of §7.1. ⚠️ `n/a` is a REAL answer and must not be drawn
 * as `on` — a cell nobody can click that looks clickable invites a click that
 * does nothing.
 */
function billingCellState(feature, site) {
  if (!feature.sites.includes(site)) return { kind: 'na' };
  const { broad, narrow } = billingCellRules(feature.id, site);
  const off = broad.length > 0 && broad.every((r) => r.allow === false);
  const deniedNarrow = narrow.filter((r) => r.allow === false);
  if (off) return { kind: 'off', why: broad.find((r) => r.allow === false)?.why ?? '' };
  if (deniedNarrow.length > 0) return { kind: 'some', count: deniedNarrow.length };
  return { kind: 'on' };
}

/**
 * Which principals a cell's switch writes. A feature that BOTH a person and a
 * cron can trigger (`warnings.web`, `chapters.llm`, `pipeline.run`) needs one
 * rule of each kind, because `system` resolves alone — writing only the
 * `everyone` row would switch the button off and leave the hourly Action
 * paying, which is the opposite of what the click said.
 */
function billingPrincipalKinds(feature) {
  return feature.principals.map((p) => (p === 'system' ? 'system' : 'everyone'));
}

function billingKey(featureId, site) {
  return `${featureId}|${site}`;
}

function renderSpendingPanel() {
  const details = document.getElementById('spending-panel');
  const body = document.getElementById('spending-panel-body');
  if (!details || !body) return;

  if (!billingDir) {
    details.hidden = true;
    return;
  }
  details.hidden = false;
  body.innerHTML = '';

  const table = document.createElement('table');
  table.className = 'role-tree-table spend-table';
  const thead = document.createElement('thead');
  const hrow = document.createElement('tr');
  for (const h of ['Money path', 'The code’s own estimate', ...billingDir.sites]) {
    const th = document.createElement('th');
    th.textContent = h === 'Money path' || h.startsWith('The code') ? h : siteName(h);
    hrow.appendChild(th);
  }
  thead.appendChild(hrow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  for (const group of billingDir.groups) {
    const inGroup = billingDir.features.filter((f) => f.group === group.id);
    if (inGroup.length === 0) continue;

    const gr = document.createElement('tr');
    const gth = document.createElement('th');
    gth.colSpan = billingDir.sites.length + 2;
    gth.className = 'spend-group';
    gth.textContent = group.label;
    gr.appendChild(gth);
    tbody.appendChild(gr);

    for (const feature of inGroup) {
      tbody.appendChild(spendingRow(feature));
    }
  }
  table.appendChild(tbody);
  body.appendChild(table);

  body.appendChild(spendingFooter());
}

function spendingRow(feature) {
  const tr = document.createElement('tr');

  const name = document.createElement('td');
  const label = document.createElement('strong');
  // ⚠️ A CLOCK, NOT A PERSON, on the unattended rows — `sweep.details` and its
  // neighbours have no user at all, and switching one off here is the only
  // control in the estate that stops an unattended hourly biller without a
  // deploy. The icon is the one-line explanation of why this row behaves
  // differently from the ones above it.
  const isSystem = feature.principals.includes('system');
  label.textContent = `${isSystem ? '⏱ ' : ''}${feature.label}`;
  name.appendChild(label);
  const detail = document.createElement('span');
  detail.className = 'spend-detail';
  detail.textContent = feature.detail;
  name.appendChild(detail);
  tr.appendChild(name);

  const cost = document.createElement('td');
  cost.className = 'spend-cost';
  // ⚠️ "the code's own estimate", never "spend" — the measured number is the
  // usage meter's question and this panel must not answer it.
  cost.textContent = feature.cost;
  tr.appendChild(cost);

  for (const site of billingDir.sites) {
    tr.appendChild(spendingCell(feature, site));
  }
  return tr;
}

function spendingCell(feature, site) {
  const td = document.createElement('td');
  td.className = 'spend-cell';
  const state = billingCellState(feature, site);

  if (state.kind === 'na') {
    const span = document.createElement('span');
    span.className = 'spend-na';
    span.textContent = 'n/a';
    span.title = `${feature.label} does not exist on ${siteName(site)}.`;
    td.appendChild(span);
    return td;
  }

  const key = billingKey(feature.id, site);
  const staged = billingStaged.get(key);
  const live = state.kind !== 'off';
  const shown = staged === undefined ? live : staged;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'spend-toggle';
  btn.dataset.on = String(shown);
  if (staged !== undefined) btn.dataset.staged = 'true';
  btn.textContent = shown ? 'On' : 'Off';

  if (state.kind === 'some' && shown) {
    const some = document.createElement('span');
    some.className = 'spend-some';
    some.textContent = `⊘ ${state.count} off`;
    some.title =
      `On for the site, but denied for ${state.count} named ${state.count === 1 ? 'person or role' : 'people or roles'}. ` +
      'Those rules are per-person and are managed as their own rows.';
    td.appendChild(btn);
    td.appendChild(some);
  } else {
    td.appendChild(btn);
  }

  btn.title = shown
    ? `Switch ${feature.label} off for ${siteName(site)}.`
    : state.why
      ? `Switched off — “${state.why}”. Click to turn it back on.`
      : `Switched off. Click to turn it back on.`;

  btn.addEventListener('click', () => {
    // GRANT-CLASS: this stages and writes nothing (see billingStaged's header).
    const next = !shown;
    if (next === live) billingStaged.delete(key);
    else billingStaged.set(key, next);
    renderSpendingPanel();
    const openWhy = document.getElementById('spend-why');
    if (openWhy) openWhy.focus();
  });

  return td;
}

function spendingFooter() {
  const wrap = document.createElement('div');
  wrap.className = 'spend-footer';

  if (billingDir.unknown?.length) {
    // ⚠️ Shown, never auto-deleted. A row pointing at an id the registry no
    // longer knows is a fact the owner should see — silently dropping it would
    // draw a feature as ON while a row in the table says otherwise.
    const warn = document.createElement('p');
    warn.className = 'spend-warn';
    warn.textContent =
      `${billingDir.unknown.length} stored rule${billingDir.unknown.length === 1 ? '' : 's'} ` +
      `name${billingDir.unknown.length === 1 ? 's' : ''} a money path this estate no longer has ` +
      `(${billingDir.unknown.map((r) => `${r.feature} on ${r.site}`).join(', ')}). ` +
      'They are ignored — nothing is switched off by them — and they are left in place rather than deleted behind your back.';
    wrap.appendChild(warn);
  }

  const note = document.createElement('p');
  note.className = 'role-tree-note';
  // ⚠️ THE TEN-MINUTE DELAY IS SAID OUT LOUD. A panel that implies "instantly"
  // invites pressing the switch twice, and the number is the revocation delay
  // on purpose — the answer rides the same cache and ages with it.
  note.textContent =
    `${billingDir.effect_delay_note} Switching something OFF only ever stops spending: every site's own gate — ` +
    'a role capability, a missing key, an env posture — still applies in front of this, and turning a cell back ' +
    'on grants nobody anything they could not already do.';
  wrap.appendChild(note);

  const links = document.createElement('p');
  links.className = 'role-tree-note';
  links.append('How much has actually been spent: ');
  const meter = document.createElement('a');
  meter.href = '/status/agents/';
  meter.textContent = 'the usage meter on /status/agents';
  links.append(meter, '. To pause the ingestion pipeline for tonight (a TIME control, not a policy one): ');
  const pause = document.createElement('a');
  pause.href = '/status/pipelines/';
  pause.textContent = 'the ingestion card on /status/pipelines';
  links.append(pause, '.');
  wrap.appendChild(links);

  if (billingStaged.size === 0) return wrap;

  const staging = document.createElement('div');
  staging.className = 'spend-staging';

  const summary = document.createElement('p');
  summary.className = 'spend-summary';
  const off = [...billingStaged.entries()].filter(([, v]) => v === false);
  const on = [...billingStaged.entries()].filter(([, v]) => v === true);
  const parts = [];
  if (off.length) parts.push(`switch OFF — ${off.map(([k]) => describeSpendKey(k)).join('; ')}`);
  if (on.length) parts.push(`switch back ON — ${on.map(([k]) => describeSpendKey(k)).join('; ')}`);
  summary.textContent = `Staged (nothing is saved yet): ${parts.join(' · ')}.`;
  staging.appendChild(summary);

  const whyLabel = document.createElement('label');
  whyLabel.className = 'ctl';
  const whySpan = document.createElement('span');
  whySpan.className = 'ctl-label';
  // ⚠️ REQUIRED, and the label says why rather than just marking it required.
  // A switched-off feature is INVISIBLE: in six months "why does cover search
  // not work on padhard?" has exactly one cheap answer, and it is this box.
  whySpan.textContent = 'Why (required — a switched-off feature is invisible, and this is the only record of the reason)';
  const why = document.createElement('input');
  why.id = 'spend-why';
  why.className = 'ctl-input';
  why.type = 'text';
  why.maxLength = 500;
  why.placeholder = 'e.g. six cents a cover and the free rungs are doing fine';
  whyLabel.append(whySpan, why);
  staging.appendChild(whyLabel);

  const row = document.createElement('div');
  row.className = 'spend-actions';
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'btn';
  save.textContent = `Save spending changes (${billingStaged.size})`;
  save.addEventListener('click', () => saveSpending(why.value, save));
  const discard = document.createElement('button');
  discard.type = 'button';
  discard.className = 'btn small quiet';
  discard.textContent = 'Discard';
  discard.addEventListener('click', () => {
    billingStaged.clear();
    renderSpendingPanel();
    setStatus('');
  });
  row.append(save, discard);
  staging.appendChild(row);

  wrap.appendChild(staging);
  return wrap;
}

/**
 * Commit the staged cells.
 *
 * ⚠️ TURNING A CELL ON DELETES THE RULE rather than writing an `allow` row.
 * "No rule" IS the default state, so a table that filled up with allow-rows
 * meaning "the same as nothing" would slowly stop being readable — and the day
 * somebody asks "what has been switched off here?", the answer should be the
 * rows, not the rows minus the ones that cancel out.
 *
 * ⚠️ It stops at the first failure and says how far it got. A half-applied
 * batch that reported success would leave the panel disagreeing with the table.
 */
async function saveSpending(why, saveBtn) {
  const trimmed = (why || '').trim();
  if (trimmed.length < 3) {
    setStatus('Say why first — a switched-off feature is invisible, and this note is the only record of the reason.', 'warn');
    document.getElementById('spend-why')?.focus();
    return;
  }
  saveBtn.disabled = true;
  setStatus('Saving spending changes…');

  let done = 0;
  for (const [key, on] of billingStaged.entries()) {
    const [featureId, site] = key.split('|');
    const feature = billingDir.features.find((f) => f.id === featureId);
    if (!feature) continue;
    let ok = true;
    for (const kind of billingPrincipalKinds(feature)) {
      if (on) {
        const existing = (billingDir.rules ?? []).find(
          (r) => r.feature === featureId && r.site === site && r.principal_kind === kind,
        );
        if (!existing) {
          // ⚠️ "NOTHING TO DELETE" IS NOT ALWAYS "ALREADY ON", and reporting a
          // saved change that did not happen is the worse of the two failures.
          // A deny can reach this cell through a BROADER row (`feature = '*'`
          // or `site = '*'`), which this per-cell switch must not delete —
          // that row also covers cells nobody clicked. Say which row is holding
          // it instead of returning a cheerful success and redrawing Off.
          const broader = (billingDir.rules ?? []).find(
            (r) =>
              r.principal_kind === kind &&
              r.allow === false &&
              (r.feature === featureId || r.feature === '*') &&
              (r.site === site || r.site === '*'),
          );
          if (broader) {
            ok = false;
            setStatus(
              `${describeSpendKey(key)} is switched off by a wider rule (${broader.feature} on ${broader.site}), not by this cell. ` +
              'Removing it here would also turn it back on everywhere else that rule covers, so nothing was changed. ' +
              'Remove that rule instead.',
              'warn',
            );
            break;
          }
          continue;
        }
        const res = await api(`/api/estate/billing/rules/${existing.id}`, { method: 'DELETE' });
        if (!res) ok = false;
      } else {
        const res = await api('/api/estate/billing/rules', {
          method: 'POST',
          body: JSON.stringify({
            feature: featureId,
            site,
            principal_kind: kind,
            principal_value: null,
            allow: false,
            why: trimmed,
          }),
        });
        if (!res) ok = false;
      }
      if (!ok) break;
    }
    if (!ok) {
      // api() has already said what went wrong; add how far this got, because
      // "it failed" without "and three of five landed" is unactionable.
      saveBtn.disabled = false;
      setStatus(
        `Stopped after ${done} of ${billingStaged.size} change${billingStaged.size === 1 ? '' : 's'} — ` +
        `${statusEl.textContent || 'the server refused one of them'} Reload to see what actually landed.`,
        'warn',
      );
      return;
    }
    done += 1;
  }

  billingStaged.clear();
  await loadDirectory();
  setStatus(
    `Saved ${done} spending change${done === 1 ? '' : 's'}. It takes effect within 10 minutes — the same delay as a revocation.`,
  );
}

// ---------------------------------------------------------------------------
// THE VERSE QUEUE — "+ add a verse" (design docs/info/universe-add-verse-design.md).
//
// 🔴 APPROVING RUNS NOTHING. It sets a status. A universe is a decision in
// data/universes.json — in git, compiled into two catalogs at build time and
// pinned by a tripwire test in library_catalog — so the chain from "approved"
// to "the verse exists" runs through a person editing that file with
// `tools/universes.mjs create`, updating the tripwire, and rebuilding both
// catalogs. The footer says this out loud, because a green button that looks
// like it did the whole job is how an owner ends up believing a verse exists.
//
// ⚠️ A DECLINE NEEDS A REASON AND THE ROUTE ENFORCES IT. The requester is shown
// that sentence verbatim on /universes, so this panel asks for it inline rather
// than sending a bare no and letting the server refuse.
//
// ⚠️ AGE IS SHOWN ON APPROVED ROWS, NOT ON PENDING ONES. A pending row is
// waiting on the person reading this page; an approved one is waiting on a
// deploy nobody has run, which is a different failure and the invisible one.
// ---------------------------------------------------------------------------

/** Which decision is still open on a row. `landed` rows drop out entirely — by
 *  then the verse is in the catalogs and this queue has nothing to say. */
const VERSE_OPEN = new Set(['pending', 'approved']);

/**
 * Age in whole days of a D1 timestamp, or null when it is unreadable.
 *
 * ⚠️ SHARED BY BOTH QUEUES (verse requests and catalog requests), renamed off
 * `verseAge`/`verseWhen` on 2026-09-05 rather than copied. D1's
 * `datetime('now')` writes `YYYY-MM-DD HH:MM:SS` with no `T` and no zone, which
 * Safari parses as a local time and Chrome refuses outright — the normalisation
 * below is the whole reason this is a function and not `new Date(iso)`, and a
 * second copy of it is a second chance to get that wrong.
 */
function queueAge(iso) {
  if (!iso) return null;
  const t = Date.parse(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86400000);
}

function queueWhen(iso) {
  const days = queueAge(iso);
  if (days === null) return '';
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return String(iso).slice(0, 10);
}

function renderVerseQueue() {
  const details = document.getElementById('verse-queue');
  const body = document.getElementById('verse-queue-body');
  const countEl = document.getElementById('verse-queue-count');
  if (!details || !body) return;

  // api() has already said why on a failure — an unreachable route costs this
  // panel and nothing else.
  if (!verseQueue) {
    details.hidden = true;
    return;
  }
  details.hidden = false;
  body.innerHTML = '';

  const rows = Array.isArray(verseQueue.requests) ? verseQueue.requests : [];
  const open = rows.filter((r) => VERSE_OPEN.has(r.status));
  const pending = open.filter((r) => r.status === 'pending');
  if (countEl) {
    countEl.hidden = pending.length === 0;
    countEl.textContent = `${pending.length} waiting`;
  }

  // The migration-lag sentence, if the Worker is ahead of its table.
  if (verseQueue.error) {
    const p = document.createElement('p');
    p.className = 'perm-warn';
    p.textContent = `${verseQueue.detail}${verseQueue.fix ? ` Fix: ${verseQueue.fix}` : ''}`;
    body.appendChild(p);
  }

  if (!rows.length) {
    const p = document.createElement('p');
    p.className = 'role-tree-note';
    p.textContent = verseQueue.error
      ? 'Nothing can be waiting until the migration is applied.'
      : 'Nobody has asked for a verse. Members ask from the “+ Add a verse” button on /universes.';
    body.appendChild(p);
    body.appendChild(verseQueueFooter());
    return;
  }

  const list = document.createElement('div');
  list.className = 'verse-list';
  // Open first, then the decided history — the owner's own question is "what is
  // waiting on me", and burying two pending rows under nine declined ones
  // answers a question nobody asked.
  for (const row of [...open, ...rows.filter((r) => !VERSE_OPEN.has(r.status))]) {
    list.appendChild(verseRow(row));
  }
  body.appendChild(list);
  body.appendChild(verseQueueFooter());
}

function verseRow(row) {
  const wrap = document.createElement('div');
  wrap.className = 'verse-row';
  wrap.dataset.status = row.status;

  const head = document.createElement('div');
  head.className = 'verse-head';
  const name = document.createElement('strong');
  name.textContent = row.name;
  const chip = document.createElement('span');
  chip.className = 'verse-chip';
  chip.dataset.status = row.status;
  if (row.status === 'approved') {
    // ⚠️ §6 Q3, and the whole reason the fourth status exists: an approved verse
    // that nobody has shipped is a person told yes with nothing to show for it.
    // The age is spelled out past the threshold instead of a colour nobody
    // decodes.
    chip.textContent = row.stale
      ? `approved ${row.age_days} days ago, not yet in a build`
      : 'approved — waiting on the next build';
    if (row.stale) chip.dataset.stale = 'true';
  } else {
    chip.textContent = row.status;
  }
  head.append(name, chip);
  wrap.appendChild(head);

  const meta = document.createElement('span');
  meta.className = 'spend-detail';
  const bits = [row.requested_by ? `asked by ${row.requested_by}` : 'asked by you', queueWhen(row.requested_at)];
  meta.textContent = bits.filter(Boolean).join(' · ');
  wrap.appendChild(meta);

  const why = document.createElement('p');
  why.className = 'verse-why';
  why.textContent = `“${row.why}”`;
  wrap.appendChild(why);

  const payload = row.payload || {};
  for (const [label, values] of [
    ['Series', payload.series],
    ['Also these titles', payload.titles],
    ['Deliberately NOT', payload.notSeries],
  ]) {
    if (Array.isArray(values) && values.length) {
      const line = document.createElement('span');
      line.className = 'spend-detail';
      line.textContent = `${label}: ${values.join(', ')}`;
      wrap.appendChild(line);
    }
  }
  // ⚠️ The near misses the requester saw, carried through so the decision is
  // made on the same information. It is NOT a reason to decline on its own —
  // Marvel, Disney and Star Wars are three universes split apart on purpose.
  if (Array.isArray(payload.near) && payload.near.length) {
    const near = document.createElement('span');
    near.className = 'spend-detail';
    near.textContent = `Close to: ${payload.near.join(', ')} — worth a look, not a reason on its own.`;
    wrap.appendChild(near);
  }

  if (row.decided_why) {
    const said = document.createElement('p');
    said.className = 'verse-why';
    said.textContent = `↳ ${row.decided_why}`;
    wrap.appendChild(said);
  }
  if (row.landed_commit) {
    const landed = document.createElement('span');
    landed.className = 'spend-detail';
    landed.textContent = `landed in ${row.landed_commit}`;
    wrap.appendChild(landed);
  }

  if (row.status === 'pending') wrap.appendChild(verseDecisionControls(row));
  return wrap;
}

function verseDecisionControls(row) {
  const box = document.createElement('div');
  box.className = 'verse-actions';

  const why = document.createElement('input');
  why.type = 'text';
  why.className = 'ctl-input verse-why-input';
  why.placeholder = 'Reason — required to decline, optional on a yes';
  why.autocomplete = 'off';

  const approve = document.createElement('button');
  approve.type = 'button';
  approve.className = 'btn small';
  approve.textContent = 'Approve';

  const decline = document.createElement('button');
  decline.type = 'button';
  decline.className = 'btn small quiet';
  decline.textContent = 'Decline';

  async function decide(decision) {
    const reason = why.value.trim();
    // ⚠️ Checked here as well as at the route. Not because the route might
    // forget, but because a person should be told before the round-trip, not
    // after it — the same sentence either way.
    if (decision === 'declined' && reason.length < 10) {
      setStatus(
        'A decline needs a reason of at least ten characters — the person who asked is shown it word for word. ' +
          '“That’s The Cosmere under another name” answers the question; a bare no starts an argument.',
        'warn',
      );
      why.focus();
      return;
    }
    approve.disabled = true;
    decline.disabled = true;
    const data = await api(`/api/estate/universes/requests/${row.id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, why: reason }),
    });
    approve.disabled = false;
    decline.disabled = false;
    if (!data) return; // api() has already said why
    await loadDirectory();
    setStatus(data.detail || `Request #${row.id} is ${decision}.`, '');
  }

  approve.addEventListener('click', () => decide('approved'));
  decline.addEventListener('click', () => decide('declined'));

  box.append(why, approve, decline);
  return box;
}

function verseQueueFooter() {
  const wrap = document.createElement('div');
  wrap.className = 'spend-footer';

  const note = document.createElement('p');
  note.className = 'role-tree-note';
  // 🔴 THE SENTENCE THIS PANEL EXISTS TO SAY. Without it, a green Approve looks
  // like the job is done, and the requester is told a verse exists that does not.
  note.textContent =
    'Approving records a decision — it does not create the verse. The universe list is data/universes.json in ' +
    'git: a session runs `tools/universes.mjs create`, updates the tripwire test in library_catalog, and both ' +
    'catalogs are rebuilt before anything appears on /universes. Until that happens the requester sees ' +
    '“approved — waiting on the next build”, which is the truth.';
  wrap.appendChild(note);

  const links = document.createElement('p');
  links.className = 'role-tree-note';
  links.append('Where members ask, and where an approved verse finally shows up: ');
  const a = document.createElement('a');
  a.href = '/universes/';
  a.textContent = 'the universes page';
  links.append(a, '.');
  wrap.appendChild(links);

  return wrap;
}

// ---------------------------------------------------------------------------
// THE CATALOG REQUEST QUEUE — "+ Request a catalog" on the heygabi.ai Books and
// Games cards (design docs/info/request-a-catalog-design.md §5; route contract
// §3.6, pinned 2026-09-05).
//
// 🔴 ACCEPT NEVER DEPLOYS. It sets a status. Standing up a catalog is roughly
// ten manual steps across three consoles, a wrangler.toml edit, an auth-worker
// CONSUMER_APPS + vis_ code AND migration change, two secret ceremonies and a
// guarded deploy (§7) — none of which a browser can do and none of which this
// page pretends to. The Accept panel and every accepted row say so in words,
// for the same reason the verse queue's footer does: a green button that looks
// like it did the whole job is how an owner ends up believing a catalog exists.
//
// ⚠️ ONE SECTION, TWO KINDS, BADGED. "What is waiting on my decision" is one
// question, and two panels would be two places to forget to look. The badge is
// a fact about the row, never a filter chip and never a control — and on a
// games row it carries a real cost difference (§8): the second-instance
// machinery games provisioning needs does not exist yet, so a games accept
// commits the owner to a build in another repo before step one of §7 can run.
// Two rows that looked identically cheap would be a lie told by omission.
//
// ⚠️ A DECLINE NEEDS A WORDED REASON AND THE ROUTE ENFORCES IT (§3.6). The
// requester is shown it, so this panel asks inline rather than sending a bare
// no and letting the server refuse.
//
// ⚠️ THE KEY: v1 provisions with the OWNER'S OWN Claude key — his standing
// decision of 2026-09-05 (§6.4 row 3, §9 row 3), superseding the drafts' "never
// silently reuse the owner's key" because it is no longer silent. There is
// deliberately NO key field on this panel in this phase; the sealed requester
// key is the last phase of the build. The hook is marked below.
// ---------------------------------------------------------------------------

/** The closed `kind` vocabulary, rendered. An unknown kind is shown VERBATIM
 *  rather than defaulted — the schema constrains it, so anything else on the
 *  wire is news, and quietly drawing it as "Books" would hide that. */
const CATALOG_KIND_LABEL = { books: 'Books', games: 'Games' };

/** Order inside the decided list. `accepted` leads because it is the only one
 *  of the four that is still waiting on a person. */
const CATALOG_DECIDED_ORDER = ['accepted', 'live', 'declined', 'cancelled'];

function catalogKindLabel(kind) {
  return CATALOG_KIND_LABEL[kind] || String(kind || 'unknown kind');
}

function catalogHost(name) {
  return `${String(name || '').trim()}.heygabi.ai`;
}

/** `extra` is JSON stored whole and unparsed (§3.4) and is read TOLERANTLY: a
 *  missing key is a default, never an error. It arrives already parsed on the
 *  wire, but a string is accepted too rather than crashing the panel over the
 *  shape of a blob whose whole purpose is to grow. */
function catalogExtra(row) {
  const raw = row?.extra;
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}

function renderCatalogQueue() {
  const details = document.getElementById('catalog-queue');
  const body = document.getElementById('catalog-queue-body');
  const countEl = document.getElementById('catalog-queue-count');
  const banner = document.getElementById('catalog-banner');
  if (!details || !body) return;

  const hideAll = () => {
    details.hidden = true;
    if (banner) banner.hidden = true;
  };

  if (!catalogQueue) return hideAll();

  if (!catalogQueue.ok) {
    // ⚠️ NOT AN APPROVER — and not a sign-in that lapsed — means the section is
    // not drawn at all. §9's third class: what is not a control is WORDED, but
    // there is nothing to word here, because a member has no business knowing
    // this queue exists or who is in it.
    if (catalogQueue.cause === 'forbidden' || catalogQueue.cause === 'signin') return hideAll();
    // Everything below is an approver being told why their own panel is empty.
    // ⚠️ /api/estate/users is itself approver-gated, so its having answered is
    // this page's own proof of who is reading. Without it we do not explain.
    if (!directoryAnswered) return hideAll();

    details.hidden = false;
    body.innerHTML = '';
    if (countEl) countEl.hidden = true;
    if (banner) banner.hidden = true;

    const p = document.createElement('p');
    p.className = 'perm-warn';
    if (catalogQueue.cause === 'no_table') {
      // The Worker is ahead of its migration. Nothing is broken and nothing was
      // lost — no request has been recorded — and saying so is the difference
      // between a five-minute fix and an afternoon of debugging a route.
      p.textContent =
        catalogQueue.detail ||
        'The estate directory has no catalog_request table yet — the auth Worker shipped ahead of its ' +
        'migration. Nothing is broken and nothing was lost; no request has been recorded.';
      body.appendChild(p);
      const fix = document.createElement('p');
      fix.className = 'role-tree-note';
      fix.textContent = `Fix: ${catalogQueue.fix || 'npm run db:migrate (from apps/auth-worker) applies 0018_catalog_requests.sql remotely'}`;
      body.appendChild(fix);
    } else {
      // ⚠️ §5.6: a network or server failure is NEVER rendered as a refusal.
      // "Couldn't reach it" and "you may not" have different next actions, and
      // mislabelling an outage sends somebody asking for access they hold.
      p.textContent =
        'Couldn’t reach the estate directory — that’s an outage, not a permissions problem. ' +
        'Nothing has been decided and nothing was lost; press Refresh in a minute.';
      body.appendChild(p);
    }
    return;
  }

  // An approved member reaching this page sees no section; the queue is the
  // owner's. The server decides — never inferred from `scope` here.
  if (!catalogQueue.is_approver) return hideAll();

  details.hidden = false;
  body.innerHTML = '';

  const rows = Array.isArray(catalogQueue.requests) ? catalogQueue.requests : [];
  const pending = rows.filter((r) => r.status === 'pending');
  const decided = CATALOG_DECIDED_ORDER.flatMap((s) => rows.filter((r) => r.status === s));
  // Anything with a status the page has not heard of is kept, at the end,
  // rather than silently dropped — a row that exists and renders nowhere is
  // the failure this panel is least able to notice.
  const unknown = rows.filter((r) => r.status !== 'pending' && !CATALOG_DECIDED_ORDER.includes(r.status));

  if (countEl) {
    countEl.hidden = pending.length === 0;
    countEl.textContent = `${pending.length} waiting`;
  }
  renderCatalogBanner(banner, details, pending);

  if (!rows.length) {
    const p = document.createElement('p');
    p.className = 'role-tree-note';
    p.textContent =
      'Nobody has asked for a catalog. Members ask from the “+” on the Books and Board games cards at heygabi.ai — ' +
      'and only members the estate has already approved see it.';
    body.appendChild(p);
    body.appendChild(catalogQueueFooter());
    return;
  }

  if (pending.length) {
    const list = document.createElement('div');
    list.className = 'cat-list';
    for (const row of pending) list.appendChild(catalogRow(row));
    body.appendChild(list);
  } else {
    const p = document.createElement('p');
    p.className = 'role-tree-note';
    p.textContent = 'Nothing is waiting on your decision. The decided requests are below.';
    body.appendChild(p);
  }

  const rest = [...decided, ...unknown];
  if (rest.length) {
    const box = document.createElement('details');
    box.className = 'cat-decided';
    // ⚠️ OPEN WHEN SOMETHING IS ACCEPTED-BUT-NOT-LIVE. A decided list is
    // history, except for that one state: the requester has been told yes and
    // nothing exists, and it is waiting on the person reading this page to run
    // the provisioner. A live control behind a closed disclosure is the
    // invisible control this estate's surfaces already ban.
    const waitingToProvision = rest.filter((r) => r.status === 'accepted').length;
    box.open = waitingToProvision > 0;
    const summary = document.createElement('summary');
    summary.textContent = waitingToProvision
      ? `Decided — ${rest.length} · ${waitingToProvision} accepted and waiting to be provisioned`
      : `Decided — ${rest.length}`;
    box.appendChild(summary);
    const list = document.createElement('div');
    list.className = 'cat-list';
    for (const row of rest) list.appendChild(catalogRow(row));
    box.appendChild(list);
    body.appendChild(box);
  }

  body.appendChild(catalogQueueFooter());
}

/**
 * §5.2 — the banner. A RENDER OF THE DATA, never a toast: rebuilt from the
 * queue on every load, so it survives a reload and vanishes on its own when the
 * last pending row is decided. Worded, never a bare number.
 */
function renderCatalogBanner(banner, details, pending) {
  if (!banner) return;
  banner.textContent = '';
  if (!pending.length) {
    banner.hidden = true;
    return;
  }
  const books = pending.filter((r) => r.kind === 'books').length;
  const games = pending.filter((r) => r.kind === 'games').length;
  const other = pending.length - books - games;

  let sentence;
  if (pending.length === 1) {
    const one = pending[0];
    const what = one.kind === 'games' ? 'a board-game catalog' : one.kind === 'books' ? 'a book catalog' : 'a catalog';
    sentence = `1 estate member has asked for ${what} of their own. `;
  } else {
    const parts = [];
    if (books) parts.push(`${books} book`);
    if (games) parts.push(`${games} board-game`);
    if (other) parts.push(`${other} of another kind`);
    sentence = `${pending.length} catalog requests are waiting on your decision — ${parts.join(', ')}. `;
  }
  banner.append(sentence);

  const link = document.createElement('a');
  link.href = '#catalog-queue';
  link.textContent = 'Review →';
  link.addEventListener('click', (e) => {
    // The section is collapsed by default; a bare fragment jump would land on a
    // closed box and read as a dead link.
    e.preventDefault();
    if (details) {
      details.open = true;
      details.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  });
  banner.appendChild(link);
  banner.hidden = false;
}

function catalogRow(row) {
  const wrap = document.createElement('div');
  wrap.className = 'cat-row';
  wrap.dataset.status = row.status;

  const head = document.createElement('div');
  head.className = 'cat-head';
  const names = document.createElement('span');
  names.className = 'cat-names';

  const kind = document.createElement('span');
  kind.className = 'cat-kind';
  kind.dataset.kind = row.kind || '';
  kind.textContent = catalogKindLabel(row.kind);
  const name = document.createElement('strong');
  name.textContent = row.display_name || '(no display name)';
  const addr = document.createElement('span');
  addr.className = 'cat-addr spend-detail';
  addr.textContent = catalogHost(row.desired_subdomain);
  names.append(kind, name, addr);

  const chip = document.createElement('span');
  chip.className = 'cat-chip';
  chip.dataset.status = row.status;
  // ⚠️ `accepted` is spelled out. "Accepted" alone reads as done, and it is the
  // one status where a person has been told yes and nothing exists yet.
  chip.textContent = row.status === 'accepted' ? 'accepted — not built yet' : row.status;
  head.append(names, chip);
  wrap.appendChild(head);

  const meta = document.createElement('span');
  meta.className = 'spend-detail';
  // The requester's identity comes from the server and only reaches an
  // approver's copy of the answer (§3.6). A missing name is said plainly.
  const who = row.requester_display_name || row.requester_email || 'an estate member';
  const email = row.requester_email && row.requester_display_name ? ` (${row.requester_email})` : '';
  meta.textContent = [`asked by ${who}${email}`, queueWhen(row.created_at)].filter(Boolean).join(' · ');
  wrap.appendChild(meta);

  const extra = catalogExtra(row);
  if (typeof extra.note === 'string' && extra.note.trim()) {
    const note = document.createElement('p');
    note.className = 'cat-note';
    note.textContent = `“${extra.note.trim()}”`;
    wrap.appendChild(note);
  }

  // ⚠️ THE GAMES COST, ON THE ROW ITSELF. Not a footnote: accepting a games
  // request commits the owner to work in another repo that has not been done.
  if (row.kind === 'games' && (row.status === 'pending' || row.status === 'accepted')) {
    const warn = document.createElement('p');
    warn.className = 'perm-warn cat-note';
    warn.textContent =
      'Provisioning a board-game catalog needs the second-instance machinery built first — Board_Game_Catalog ' +
      'has no [env.*] blocks and a hard-coded estate identity, so a second instance would assert the first’s. ' +
      'Design §8 in docs/info/request-a-catalog-design.md is that work. Accepting records the decision; it does ' +
      'not shorten that list.';
    wrap.appendChild(warn);
  }

  if (row.status !== 'pending') {
    const decided = document.createElement('span');
    decided.className = 'spend-detail';
    // `decided_by` is not in the pinned wire shape; it is read tolerantly, so a
    // route that adds it is rendered and one that does not says nothing rather
    // than "decided by undefined".
    const by = row.decided_by || row.decided_by_name || null;
    decided.textContent = [
      `${row.status}${by ? ` by ${by}` : ''}`,
      row.decided_at ? queueWhen(row.decided_at) : null,
    ].filter(Boolean).join(' · ');
    wrap.appendChild(decided);
  }

  if (row.decline_reason) {
    const why = document.createElement('p');
    why.className = 'cat-note';
    why.textContent = `↳ ${row.decline_reason}`;
    wrap.appendChild(why);
  }

  if (row.provisioned_host) {
    const host = document.createElement('span');
    host.className = 'spend-detail';
    host.textContent = `live at ${row.provisioned_host}`;
    wrap.appendChild(host);
  }

  if (row.status === 'pending') wrap.appendChild(catalogDecisionControls(row, wrap));
  if (row.status === 'accepted') {
    wrap.appendChild(catalogRunbook(row));
    wrap.appendChild(catalogMarkLiveControls(row));
  }
  return wrap;
}

/**
 * The two STATUS-class controls (§5.3), plus the reason the route requires.
 *
 * ⚠️ HOW THIS RECONCILES §5.4 WITH THE PAGE'S TWO-GESTURE GRAMMAR
 * (docs/access/estate-auth.md §9), because it is not obvious and a later build
 * must not "tidy" it: **Decline** is pure STATUS class — two taps, the second
 * writes. **Accept** cannot be, because §5.4 requires the owner to be able to
 * EDIT the address and display name before granting, and a two-tap button has
 * nowhere to put two text fields. So Accept's two taps open the Accept PANEL
 * and write nothing (§5.4's own words), and the panel is GRANT class: it
 * stages, and one Save commits everything staged in it. Both gestures are the
 * page's existing two. No third was invented.
 */
function catalogDecisionControls(row, wrap) {
  const box = document.createElement('div');
  box.className = 'cat-actions';

  const reason = document.createElement('input');
  reason.type = 'text';
  reason.className = 'ctl-input cat-reason-input';
  reason.placeholder = 'Reason — required to decline, and the requester is shown it';
  reason.autocomplete = 'off';

  const accept = confirmBtn('Accept', '', () => {
    // Opens the panel. Writes nothing — that is the point of §5.4.
    if (wrap.querySelector('.cat-panel')) return;
    wrap.appendChild(catalogAcceptPanel(row));
  });

  const decline = confirmBtn('Decline', 'quiet', async () => {
    const why = reason.value.trim();
    // ⚠️ Checked here as well as at the route — not because the route might
    // forget, but because a person should be told before the round trip rather
    // than after it, in the same sentence either way.
    if (why.length < 10) {
      setStatus(
        'A decline needs a reason of at least ten characters — the person who asked is shown it word for word. ' +
        '“We already run a books catalog for the house” answers the question; a bare no starts an argument.',
        'warn',
      );
      reason.focus();
      return;
    }
    const data = await api(`/api/estate/catalogs/requests/${row.id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision: 'decline', reason: why }),
    });
    if (!data) return; // api() has already said why
    await loadDirectory();
    setStatus(data.detail || `Request #${row.id} is declined. They can ask again — the “+” comes back for them.`, '');
  });

  box.append(reason, accept, decline);
  return box;
}

/**
 * §5.4 — the Accept panel. Restates, lets the two fields be edited, states
 * plainly that Accept never deploys, and shows the exact next step the owner
 * runs by hand.
 */
function catalogAcceptPanel(row) {
  const panel = document.createElement('div');
  panel.className = 'cat-panel';

  const intro = document.createElement('p');
  intro.className = 'cat-note';
  intro.textContent =
    `You’re about to accept ${row.requester_display_name || row.requester_email || 'this member'}’s request for a ` +
    `${catalogKindLabel(row.kind).toLowerCase()} catalog. You are not locked to what they typed — edit either field ` +
    'below and it is re-validated exactly as their own submission was.';
  panel.appendChild(intro);

  // --- the two editable fields (§5.4 item 2, owner decision 2026-08-24 23:48Z)
  const addrField = document.createElement('label');
  addrField.className = 'cat-field';
  const addrLabel = document.createElement('span');
  addrLabel.className = 'ctl-label';
  addrLabel.textContent = 'Address';
  const addr = document.createElement('input');
  addr.type = 'text';
  addr.className = 'ctl-input';
  addr.value = row.desired_subdomain || '';
  addr.autocomplete = 'off';
  addr.spellcheck = false;
  const addrSuffix = document.createElement('span');
  addrSuffix.className = 'spend-detail';
  addrSuffix.textContent = '….heygabi.ai — lowercase letters, digits and hyphens, 3–40 characters.';
  addrField.append(addrLabel, addr, addrSuffix);
  panel.appendChild(addrField);

  const avail = document.createElement('p');
  avail.className = 'cat-avail';
  panel.appendChild(avail);

  const nameField = document.createElement('label');
  nameField.className = 'cat-field';
  const nameLabel = document.createElement('span');
  nameLabel.className = 'ctl-label';
  nameLabel.textContent = 'Display name';
  const dname = document.createElement('input');
  dname.type = 'text';
  dname.className = 'ctl-input';
  dname.value = row.display_name || '';
  dname.autocomplete = 'off';
  nameField.append(nameLabel, dname);
  panel.appendChild(nameField);

  // --- live availability, debounced, with a race guard -----------------------
  const original = String(row.desired_subdomain || '').trim().toLowerCase();
  let timer = null;
  let seq = 0;
  async function check() {
    const name = addr.value.trim().toLowerCase();
    const mine = ++seq;
    if (!name) {
      avail.dataset.ok = 'false';
      avail.textContent = 'An address is required — this is the hostname the catalog will live at.';
      return;
    }
    if (name === original) {
      // ⚠️ THE ROW HOLDS ITS OWN NAME. §3.6 counts an open pending row as
      // `taken`, so asking the route about the address this very request asked
      // for answers "taken" — by itself. Saying that would read as a refusal
      // of the thing the owner is in the middle of accepting.
      avail.dataset.ok = 'true';
      avail.textContent = `Unchanged — ${catalogHost(original)} is the address they asked for.`;
      return;
    }
    avail.dataset.ok = 'true';
    avail.textContent = 'Checking…';
    const r = await fetchCatalogAvailability(name);
    if (mine !== seq) return; // a newer keystroke already owns this line
    if (!r.ok) {
      avail.dataset.ok = 'false';
      avail.textContent =
        r.cause === 'network' || r.cause === 'server'
          ? 'Couldn’t reach the estate directory to check that address — that’s an outage, not a refusal. ' +
            'The route re-checks it when you accept.'
          : 'Sign-in lapsed — sign in again before accepting.';
      return;
    }
    avail.dataset.ok = r.available ? 'true' : 'false';
    avail.textContent =
      r.detail ||
      (r.available
        ? `${catalogHost(name)} is free.`
        : `${catalogHost(name)} is already in use — pick another.`);
  }
  addr.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(check, 400);
  });
  void check();

  // --- 🔴 what Accept does NOT do, and the exact next step -------------------
  const never = document.createElement('p');
  never.className = 'perm-warn cat-note';
  never.textContent =
    'Accepting records a decision — it does not create the catalog, does not deploy and does not touch a console. ' +
    'The requester sees “being set up”, which is the truth. Everything below is yours to run by hand.';
  panel.appendChild(never);
  panel.appendChild(catalogNextStep(row));

  // --- the key, §5.4 items 3 and 4 (landed 2026-09-05) ----------------------
  //
  // 🔴 ITEM 3 — a reader-attached key is shown as SEALED, WITH NO REVEAL
  // CONTROL ANYWHERE. There is no button here to write, because there is no
  // route to call and no decrypt path in the browser bundle: design §6.2's
  // "the owner never decrypts to READ — only to INJECT" is enforced by that
  // absence, not by a policy this panel could quietly relax. D1 holds a
  // BOOLEAN; the ciphertext is in a private R2 bucket nothing serves.
  const readerKey = Number(row.reader_key_set) === 1;
  if (readerKey) {
    const sealed = document.createElement('p');
    sealed.className = 'cat-note';
    // ⚠️ THE EXACT SENTENCE design §6.1 pins for this surface — "the owner sees
    // only 'a reader key was provided'". It is also pinned as a live marker in
    // predeploy.checks.json, so a bundle that loses this half of the panel
    // fails the deploy instead of silently dropping the one indicator.
    sealed.textContent =
      'AI lookups: a reader key was provided. It is sealed — you can’t see it, here or anywhere, and it ' +
      'can’t leak; the provisioner injects it straight into the new catalog’s secret without printing it. ' +
      'It wins over anything you set below (design §6.4 row 1).';
    panel.appendChild(sealed);
  }

  // ⚠️ ITEM 4 — an optional OWNER key, used only if the reader attached none.
  // Fail-quiet: a browser that cannot seal gets no field and no explanation,
  // exactly as the "+" form does. The accept still works; the catalog then
  // falls to §6.4 row 3, which is what would have happened anyway.
  let ownerKeyInput = null;
  if (sealSupported()) {
    const keyField = document.createElement('label');
    keyField.className = 'cat-field';
    const keyLabel = document.createElement('span');
    keyLabel.className = 'ctl-label';
    keyLabel.textContent = 'Set an Anthropic key for this catalog (optional)';
    ownerKeyInput = document.createElement('input');
    // `password`, so a screen share or a screenshot of this panel carries
    // nothing. There is no reveal toggle on purpose.
    ownerKeyInput.type = 'password';
    ownerKeyInput.className = 'ctl-input';
    ownerKeyInput.autocomplete = 'off';
    ownerKeyInput.spellcheck = false;
    ownerKeyInput.placeholder = 'sk-ant-…';
    const keyHint = document.createElement('span');
    keyHint.className = 'spend-detail';
    keyHint.textContent = readerKey
      ? 'Only used if the reader’s key turns out to be unusable — theirs wins. Sealed in your browser; ' +
        'once you save it, nothing can show it to you again.'
      : 'Only used if the reader didn’t attach one — they didn’t. Sealed in your browser; once you save it, ' +
        'nothing can show it to you again. Leave it blank to fall back to your own key below.';
    keyField.append(keyLabel, ownerKeyInput, keyHint);
    panel.appendChild(keyField);
  }

  // The three-way precedence, in words — §6.4, resolved at PROVISIONING time.
  // ⚠️ Row 3 is a MONEY decision and it says so: the owner's own key, hourly,
  // on somebody else's catalog. It is his standing choice, not a default the
  // code arrived at, and the provisioner logs every instance that spends it.
  const key = document.createElement('p');
  key.className = 'cat-note';
  key.textContent =
    'AI lookups, in this order: the requester’s sealed key if they attached one; else the key you set above; ' +
    `else YOUR own Anthropic key (your standing decision, 2026-09-05). ${
      readerKey
        ? 'They attached one, so this catalog spends theirs.'
        : 'They attached none, so unless you set one above this catalog spends yours'
    }` +
    (readerKey ? '' : ', hourly, on its details sweep — and the provisioner logs that it did.');
  panel.appendChild(key);

  // ⚠️ §7.6's closing warning, and it is NOT the books sentence. For books,
  // "no key from either party" still leaves a donor-only sweep healing for
  // free against the main library. Board_Game_Catalog has no DONOR_URL and no
  // donor route, so on a games row no key means NO self-healing at all.
  if (row.kind === 'games' && !readerKey) {
    const gamesKey = document.createElement('p');
    gamesKey.className = 'perm-warn cat-note';
    gamesKey.textContent =
      'On a games catalog there is no donor to fall back on — Board_Game_Catalog has no donor route at all — ' +
      'so a catalog with no key does not heal itself the way a book one does. Whichever key ends up here is ' +
      'the only thing filling in details.';
    panel.appendChild(gamesKey);
  }

  // --- the commit. GRANT class: the panel stages, this Save commits it. ------
  const actions = document.createElement('div');
  actions.className = 'cat-actions';
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'btn small';
  save.textContent = 'Accept request';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn small quiet';
  cancel.textContent = 'Not now';
  cancel.addEventListener('click', () => panel.remove());

  save.addEventListener('click', async () => {
    const nextAddr = addr.value.trim().toLowerCase();
    const nextName = dname.value.trim();
    if (!nextAddr || !nextName) {
      setStatus('An address and a display name are both required — the catalog needs a hostname and a name to show.', 'warn');
      return;
    }
    save.disabled = true;
    cancel.disabled = true;

    // ⚠️ Both edited values are sent every time, and the ROUTE re-validates
    // and re-checks availability (§3.6). The browser's copy of that check is a
    // convenience; the row that lands in D1 is the one that matters.
    const payload = { decision: 'accept', desired_subdomain: nextAddr, display_name: nextName };

    /* The owner's optional key, sealed HERE and nowhere else. The plaintext
     * exists for the length of this handler; the field is emptied whether the
     * seal worked or not, and only the envelope goes on the body. ⚠️ A refused
     * seal ABORTS the accept rather than quietly accepting without the key —
     * the opposite of the "+" form's posture, and deliberately so: a requester
     * who loses a key can be asked again, but an owner who thinks he set one
     * and did not will find out months later on a bill. */
    let sentKey = false;
    if (ownerKeyInput) {
      const typed = ownerKeyInput.value.trim();
      if (typed) {
        try {
          payload.sealed_key = await sealSecret(typed);
          sentKey = true;
        } catch (err) {
          setStatus(
            err instanceof SealError
              ? `${err.message} Nothing was accepted — fix that and press Accept again.`
              : 'That key could not be sealed in this browser, so nothing was accepted. Try again, or leave the field blank.',
            'warn',
          );
          save.disabled = false;
          cancel.disabled = false;
          return;
        } finally {
          ownerKeyInput.value = '';
        }
      }
    }

    const data = await api(`/api/estate/catalogs/requests/${row.id}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    save.disabled = false;
    cancel.disabled = false;
    if (!data) return; // api() has already said why

    // 🔴 THE ROW'S BOOLEAN, NOT OUR INTENTION — the same rule the "+" form
    // follows. A Worker deployed before the sealed-key routes ignores an
    // unknown body field and answers a perfectly cheerful 200, and believing
    // the POST instead of the row is how the owner is told a key is set when
    // it was dropped. The four causes stay distinct: this is neither a refusal
    // nor an outage, it is "the decision landed and the key did not".
    const keyDropped = sentKey && Number(data.owner_key_set) !== 1;
    await loadDirectory();
    setStatus(
      keyDropped
        ? `Request #${row.id} is accepted at ${catalogHost(nextAddr)}, but the key you set was NOT stored — ` +
          'the directory did not record it. Nothing leaked and nothing is broken; the catalog will fall back ' +
          'to your own key unless you set one again once the key routes are live.'
        : data.detail ||
          `Request #${row.id} is accepted at ${catalogHost(nextAddr)}.${
            sentKey ? ' Your key is stored, sealed — nothing can show it to you again.' : ''
          } Nothing is built yet — the next step is yours, and it is written out on the row.`,
      keyDropped ? 'warn' : '',
    );
  });

  actions.append(save, cancel);
  panel.appendChild(actions);
  return panel;
}

/**
 * The pre-filled next step (§5.4 item 5, §7.4 / §7.6). Per KIND, because the
 * two provisioners live in different repos with different ledgers and are
 * deliberately NOT interchangeable (phase 9, 2026-09-05).
 */
function catalogNextStep(row) {
  const box = document.createElement('div');

  const lead = document.createElement('p');
  lead.className = 'cat-note';
  box.appendChild(lead);

  if (row.kind === 'books') {
    lead.textContent = 'Your next step, from a dev machine, in bookbuddy/library_catalog:';
    const cmd = document.createElement('pre');
    cmd.className = 'cat-cmd';
    // --dry first, always: the provisioner is step-numbered and resumable, and
    // the rehearsal is what makes the real run's pauses predictable (§7.4).
    cmd.textContent = `node scripts/provision-catalog.mjs --request ${row.id} --dry`;
    box.appendChild(cmd);
    const after = document.createElement('p');
    after.className = 'role-tree-note';
    after.textContent =
      'That prints all ten steps and changes nothing. Drop --dry to run it; it pauses at the two steps no script ' +
      'can do — Firebase authorised domains (which has no CLI at all) and the auth-worker consumer registration. ' +
      'When the instance answers /api/health, come back and mark this request live.';
    box.appendChild(after);
    return box;
  }

  if (row.kind === 'games') {
    lead.textContent = 'Your next step, from a dev machine, in boardbuddy/Board_Game_Catalog:';
    const cmd = document.createElement('pre');
    cmd.className = 'cat-cmd';
    // --dry first, always — same rule as books; the games script never deploys,
    // it prints the guarded deploy command for the owner to run (§7.6 step 10).
    cmd.textContent = `npm run provision:catalog -- --request ${row.id} --dry`;
    box.appendChild(cmd);
    const after = document.createElement('p');
    after.className = 'role-tree-note';
    after.textContent =
      'That prints all twelve steps and changes nothing; run it again without --dry. It stops twice for you: once ' +
      'to add the new hostname to Firebase’s authorised domains, and once to register the catalog as an estate ' +
      'consumer in the auth Worker (CONSUMER_APPS, appTokenFor(), siteForApp(), BILLING_SITES and a vis_ migration) ' +
      '— no CLI can do either, and it prints the exact edits. A games catalog has no donor and no peers, so with ' +
      'no Claude key attached there are NO AI lookups at all on it and nothing self-heals — unlike a library, ' +
      'which still gets a free donor sweep. When the instance answers /api/health, come back and mark this request live.';
    box.appendChild(after);
    return box;
  }

  lead.textContent =
    `This request has an unrecognised kind (${String(row.kind)}), so there is no provisioning path to name. ` +
    'That is news — the schema constrains kind to books or games.';
  return box;
}

/** An accepted row keeps its runbook, so the owner can find it again after a
 *  reload rather than only in the moment they pressed Accept. */
function catalogRunbook(row) {
  const box = document.createElement('div');
  const head = document.createElement('p');
  head.className = 'perm-warn cat-note';
  head.textContent = 'Accepted, and nothing has been built. This person has been told yes.';
  box.append(head, catalogNextStep(row));
  return box;
}

/**
 * "Mark live" (§5.4) — STATUS class, two taps. ⚠️ `POST …/live` is
 * requireDevops(), NOT requireApprover(), so its 403 is a different sentence
 * from the page's standing one. Telling a devops refusal in approver words
 * sends somebody asking for a power they already hold.
 */
function catalogMarkLiveControls(row) {
  const box = document.createElement('div');
  box.className = 'cat-actions';

  const instance = document.createElement('input');
  instance.type = 'text';
  instance.className = 'ctl-input';
  instance.placeholder = 'wrangler env actually created, e.g. third';
  instance.autocomplete = 'off';

  const host = document.createElement('input');
  host.type = 'text';
  host.className = 'ctl-input';
  host.placeholder = `real hostname, e.g. ${catalogHost(row.desired_subdomain)}`;
  host.autocomplete = 'off';

  const mark = confirmBtn('Mark live', '', async () => {
    const env = instance.value.trim();
    const hostname = host.value.trim();
    if (!env || !hostname) {
      setStatus(
        'Marking a request live records the REAL instance and the REAL hostname — both are required, because this ' +
        'row is what the estate reads to answer “who owns which catalog”.',
        'warn',
      );
      (env ? host : instance).focus();
      return;
    }
    const data = await api(
      `/api/estate/catalogs/requests/${row.id}/live`,
      {
        method: 'POST',
        // owner_key_set reflects §6.4 row 3: v1 provisions with the owner's own
        // key, so the boolean is true whenever the provisioner set one. It is
        // sent explicitly rather than left to a default — D1 holds booleans
        // only, and a boolean nobody set is a boolean nobody can trust.
        body: JSON.stringify({ provisioned_instance: env, provisioned_host: hostname, owner_key_set: true }),
      },
      {
        forbidden:
          'Marking a catalog live is a devops-only action — it records what was actually built. You are signed in ' +
          'and you may accept requests; this one step needs the devops flag, which an existing devops holder can ' +
          'give from this page.',
      },
    );
    if (!data) return;
    await loadDirectory();
    setStatus(data.detail || `Request #${row.id} is live at ${hostname}.`, '');
  });

  box.append(instance, host, mark);
  return box;
}

function catalogQueueFooter() {
  const wrap = document.createElement('div');
  wrap.className = 'spend-footer';

  const note = document.createElement('p');
  note.className = 'role-tree-note';
  // 🔴 THE SENTENCE THIS PANEL EXISTS TO SAY, in the same place and for the
  // same reason the verse queue says its own.
  note.textContent =
    'Accepting records a decision — it does not create the catalog. A catalog exists when a wrangler env block, a ' +
    'D1, a bucket, a hostname and a deploy exist: about ten steps across three consoles, two of which have no CLI ' +
    'at all. Until you run them the requester sees “being set up”, which is the truth, and this row stays accepted ' +
    'rather than live.';
  wrap.appendChild(note);

  const links = document.createElement('p');
  links.className = 'role-tree-note';
  links.append('Where members ask: the “+” on the ');
  const a = document.createElement('a');
  a.href = '/';
  a.textContent = 'Books and Board games cards';
  links.append(a, ' — shown only to members the estate has already approved, and only to those who own no catalog of that kind.');
  wrap.appendChild(links);

  return wrap;
}

/** The Audiobooks/Ebooks ladder — the rich one, straight from GET /site-roles/tree. */
function audiobookLadder(row) {
  const section = ladderSection(
    row.label,
    'One ladder over both shelves — the ebook shelf has none of its own, and downloading an ebook file is this ladder’s admin rung.',
  );

  if (!roleTreeDir) {
    const p = document.createElement('p');
    p.className = 'perm-note';
    p.textContent = 'not loaded yet';
    section.appendChild(p);
    return section;
  }
  if (!roleTreeDir.ok) {
    const p = document.createElement('p');
    p.className = 'perm-warn';
    p.textContent = `${roleTreeDir.why ?? 'not loaded'} — this ladder cannot be shown right now.`;
    section.appendChild(p);
    return section;
  }

  const { table, tbody } = ladderTable(['role', 'grants', 'granted by', 'rules-enforced']);
  // ⚠️ HIGHEST-FIRST for display, matching the app ladders and the role
  // dropdowns (owner, 2026-08-17: "can you make audiobook/ebook high to low?").
  // The tree answers lowest-first; reversed here only, never re-stored.
  for (const cap of [...roleTreeDir.capabilities].reverse()) {
    const tr = document.createElement('tr');

    const roleTd = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge ${cap.role === 'owner' ? 'revoked' : cap.apiGrantable ? 'approved' : 'pending'}`;
    badge.textContent = cap.role;
    roleTd.appendChild(badge);
    tr.appendChild(roleTd);

    const summaryTd = document.createElement('td');
    summaryTd.textContent = cap.summary;
    tr.appendChild(summaryTd);

    const grantedByTd = document.createElement('td');
    grantedByTd.className = 'perm-note';
    grantedByTd.textContent = cap.grantedBy;
    tr.appendChild(grantedByTd);

    const rulesTd = document.createElement('td');
    rulesTd.textContent = cap.rulesEnforced ? 'yes' : 'not yet';
    if (!cap.rulesEnforced) rulesTd.className = 'perm-warn';
    tr.appendChild(rulesTd);

    tbody.appendChild(tr);
  }
  section.appendChild(table);

  const note = document.createElement('p');
  note.className = 'role-tree-note';
  note.textContent =
    'member/contributor are real and grantable here, but the audiobook site’s firestore.rules (a different, owner-gated repo) only enforces moderator/admin today — see "rules-enforced" above.';
  section.appendChild(note);
  return section;
}

/**
 * An app site's ladder, from its own /api/admin/users answer.
 *
 * ⚠️ Two columns, not four, and that is honesty rather than laziness: these
 * Workers answer their rung LIST, not per-rung capability metadata, so
 * "granted by" and "rules-enforced" would be guesses. The section note carries
 * the one fact that IS known for all of them — grants are strictly beneath the
 * caller's own rung, enforced there.
 */
function appLadder(row) {
  const app = appFor(row);
  const section = ladderSection(row.label, app ? app.origin.replace('https://', '') : '');
  const dir = appDirs[row.id];

  if (!dir) {
    const p = document.createElement('p');
    p.className = 'perm-note';
    p.textContent = 'not loaded yet';
    section.appendChild(p);
    return section;
  }
  if (!dir.ok) {
    const p = document.createElement('p');
    p.className = 'perm-warn';
    p.textContent = `${dir.why ?? 'not loaded'} — this site’s ladder cannot be shown right now.`;
    section.appendChild(p);
    return section;
  }

  const { table, tbody } = ladderTable(['role', 'grants']);
  for (const role of dir.roles) {
    const tr = document.createElement('tr');
    const roleTd = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge ${role === 'owner' ? 'revoked' : 'approved'}`;
    badge.textContent = role;
    roleTd.appendChild(badge);
    tr.appendChild(roleTd);

    const meaningTd = document.createElement('td');
    const meaning = RUNG_MEANINGS[role];
    meaningTd.textContent = meaning || 'no documented summary for this rung — this site answers its own vocabulary.';
    if (!meaning) meaningTd.className = 'perm-note';
    tr.appendChild(meaningTd);

    tbody.appendChild(tr);
  }
  section.appendChild(table);

  const note = document.createElement('p');
  note.className = 'role-tree-note';
  note.textContent = 'Listed in the order this site answers them; grants are strictly beneath your own rung, enforced there.';
  section.appendChild(note);
  return section;
}

function renderUsers(users) {
  allEstateUsers = users;
  controlsEl.hidden = !users.length;
  if (!users.length) {
    usersEl.innerHTML = '';
    updateCountLine(0, 0);
    setStatus('The directory is empty. Owner emails still work everywhere (the break-glass), and the seed script fills this list.');
    return;
  }
  syncControlsFromState(); // the app role vocab may have just arrived/changed — keep the bar honest
  renderFilteredList();
}

/**
 * An app listing an email the estate directory does not hold means the seed
 * missed someone (§9 step 2 is idempotent and re-runnable) — say so rather
 * than silently rendering a directory that disagrees with its apps.
 *
 * ⚠️ NOT every app. `library2` (padhard.heygabi.ai) is a SECOND HOUSEHOLD's
 * instance: her roster is hers, and people on it who are not in our estate
 * directory are the expected, permanent state — not a seed that missed
 * someone. Flagging it would print a warning nobody can ever clear, which
 * trains the reader to ignore the whole line. Opt in per app (`seedGap`).
 */
function renderSeedGaps(estateUsers) {
  const known = new Set(estateUsers.map((u) => u.email.toLowerCase()));
  const lines = [];
  for (const app of APPS) {
    if (!app.seedGap) continue;
    const dir = appDirs[app.key];
    if (!dir?.ok) continue;
    const extras = [...dir.byEmail.keys()].filter((e) => !known.has(e));
    if (extras.length) {
      lines.push(
        `${siteName(app.key)} also lists ${extras.join(', ')} — not in the estate directory (a seed gap; re-run the seed).`,
      );
    }
  }
  gapsEl.textContent = lines.join(' ');
  gapsEl.hidden = !lines.length;
}

// ---------------------------------------------------------------------------
// #member=<email> anchor — the "see someone, then grant permissions" flow.
// The catalogs link a rendered person straight to their card here, e.g.
// https://heygabi.ai/admin#member=someone%40example.com. This page only
// scrolls and highlights; it grants nothing the buttons don't already.
// ---------------------------------------------------------------------------

/** The URL-encoded email carried by a #member= fragment, lowercased; else null. */
function anchoredMemberEmail() {
  const m = /^#member=(.+)$/.exec(location.hash);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]).trim().toLowerCase();
  } catch (e) {
    return null; // malformed percent-encoding — ignore rather than throw
  }
}

/**
 * Scroll the anchored member's card into view with a brief highlight.
 * Safe to call any time: it does nothing without a fragment, a rendered
 * directory (auth resolves async — loadDirectory re-runs this), or a match.
 *
 * The deep-link must always land: if the anchored member exists in the
 * directory but the CURRENT filters hide them, drop the filters (sort is
 * left alone — it only reorders, never hides) and re-render once before
 * giving up.
 */
function revealAnchoredMember() {
  const email = anchoredMemberEmail();
  if (!email) return;
  // ⚠️ AND OPEN THEIR PERMISSION GRID (2026-08-17). The deep link exists for
  // the "see someone on a catalog, then grant them something" flow; landing on
  // a collapsed card would have made the link finish one click short of the
  // thing it was followed for.
  if (!expandedMembers.has(email)) {
    expandedMembers.add(email);
    if (allEstateUsers.some((u) => u.email.toLowerCase() === email)) renderFilteredList();
  }
  let card = usersEl.querySelector(`li.user[data-email="${CSS.escape(email)}"]`);
  if (!card && allEstateUsers.some((u) => u.email.toLowerCase() === email)) {
    state.filters = defaultFilters();
    syncControlsFromState();
    persistView();
    renderFilteredList();
    card = usersEl.querySelector(`li.user[data-email="${CSS.escape(email)}"]`);
  }
  if (!card) return;
  // ⚠️ AND OPEN THE SECTION THEY LANDED IN (2026-08-17, with the three-section
  // reshape). Revoked is collapsed by default, so following a catalog's
  // #member= link to a revoked person would otherwise scroll to a shut box and
  // highlight nothing — the deep link finishing one click short again, which is
  // the exact failure the grid-opening line above exists to prevent.
  const section = card.closest('details.dir-group');
  if (section) section.open = true; // its own toggle listener records the choice
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.add('anchored');
  setTimeout(() => card.classList.remove('anchored'), 2600);
}

window.addEventListener('hashchange', revealAnchoredMember);

// ---------------------------------------------------------------------------
// Auth wiring
// ---------------------------------------------------------------------------

/**
 * ⚠️ The sign-in flash, same bug find.js fixed and the owner then met HERE
 * (live, 2026-08-14): Firebase reads its persisted session asynchronously,
 * so a page that renders signed-out immediately shows a signed-in owner the
 * sign-in button for however long the SDK takes. The markup now ships the
 * button hidden; nothing decisive renders until watchAuth's first callback.
 * The 8s backstop covers the SDK never answering (blocked gstatic).
 */
let authResolved = false;
const authBackstop = setTimeout(() => {
  if (!authResolved) {
    authResolved = true;
    renderAuthState();
  }
}, 8000);

/**
 * Everything a signed-out page must not still be holding.
 *
 * ⚠️ THE LADDERS AND THE STAGED EDITS GO TOO, since 2026-08-17. The map at the
 * top now renders from four federations rather than one, and staged grants are
 * held in memory rather than in the DOM — so clearing only `roleTreeDir` (all
 * this used to do, back when it was the only thing up there) would leave three
 * ladders on screen after sign-out and would hand the NEXT person who signs in
 * the previous one's unsaved edits.
 */
function clearSignedInState() {
  usersEl.innerHTML = '';
  gapsEl.hidden = true;
  controlsEl.hidden = true;
  allEstateUsers = [];
  pendingEdits.clear();
  expandedMembers.clear();
  // Which Spending drawers stood open is this reader's choice too, and one of
  // them may be sitting under a card the next reader is not owed.
  openSpendDrawers.clear();
  // Which directory sections were opened is this reader's choice, not the next
  // one's — the same reasoning that clears the expanded cards and the staged
  // edits directly above.
  openGroups.clear();
  appDirs = Object.fromEntries(APPS.map((a) => [a.key, null]));
  siteRolesDir = null;
  roleTreeDir = null;
  // The Spending panel goes with them, staged edits included — for exactly the
  // reason above: an unsaved "switch cover search off" belonging to the person
  // who just signed out must not be handed to whoever signs in next.
  billingDir = null;
  billingStaged.clear();
  // ⚠️ THE TWO QUEUES GO TOO — added 2026-09-05 with the catalog queue, and the
  // verse queue was ALREADY leaking this way: it holds other members' names,
  // emails and the reasons they gave, and it was left on screen after sign-out
  // because nothing here cleared it. Same reasoning as the three lines above;
  // it just had not been applied to a panel that arrived later.
  verseQueue = null;
  catalogQueue = null;
  directoryAnswered = false;
  updateCountLine(0, 0);
  renderPermissionMap();
  renderSpendingPanel();
  renderVerseQueue();
  renderCatalogQueue();
}

function renderAuthState() {
  const signedIn = currentUser !== null;
  signinBtn.hidden = signedIn || !authResolved;
  refreshBtn.hidden = !signedIn;
  if (signedIn) {
    whoEl.innerHTML = '';
    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'linkbtn';
    out.textContent = 'sign out';
    out.addEventListener('click', async () => {
      await signOutUser();
      clearSignedInState();
      setStatus('');
    });
    whoEl.append(`${currentUser.displayName || currentUser.email} · `, out);
    whoEl.hidden = false;
  } else {
    whoEl.hidden = true;
    whoEl.innerHTML = '';
    clearSignedInState();
  }
}

signinBtn.addEventListener('click', async () => {
  signinBtn.disabled = true;
  const r = await signIn();
  signinBtn.disabled = false;
  if (r.error) setStatus(r.error, r.ownerAction ? 'owner' : 'warn');
});

refreshBtn.addEventListener('click', loadDirectory);

watchAuth((user) => {
  authResolved = true;
  clearTimeout(authBackstop);
  currentUser = user;
  renderAuthState();
  if (user) loadDirectory();
});

wireControls();
syncControlsFromState(); // paint any persisted filter/sort choice into the controls before data even loads

renderAuthState();
setStatus('Sign in to see the member list. The page is API-gated — nothing loads without an approver token.');

handleRedirectResult().then((err) => {
  if (err) setStatus(err, err.includes('authorised domain') ? 'owner' : 'warn');
});
