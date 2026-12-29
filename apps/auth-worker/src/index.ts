/**
 * The estate auth Worker — entrypoint. Wiring only; every decision lives in
 * a sibling module (estate.ts routes, estate-db.ts data, middleware/).
 *
 * What this is: the MEMBERSHIP layer of estate-auth-design.md — one row per
 * person, pending/approved/revoked, consulted by every consumer AFTER local
 * token verification and cached per-app with the 10-minute revocation delay.
 * The estate answers in/out; the apps answer what/here.
 *
 * ⚠️ NOT DEPLOYED, ON PURPOSE — deploy, route (auth.heygabi.ai) and the
 * remote migration are the dispatcher's (§9 step 2). Everything here is
 * exercised via `wrangler dev` against local D1 (`npm run probe`).
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { declareAuthPosture, internalErrorBody } from '@platform/estate-auth';
import type { AppBindings } from './env.js';
import { parseAdminOrigins, parseSessionOrigins } from './env.js';
import { appCheckRoutes } from './app-check.js';
import { estateRoutes } from './estate.js';
import { siteRolesRoutes } from './site-roles.js';
import { opsRoutes } from './ops.js';
import { agentBoardRoutes } from './agent-board.js';
import { notifyPrefsRoutes } from './notify-prefs.js';
import { recordOwnEvent, workerEventsRoutes } from './worker-events.js';
import { todoRoutes } from './todo.js';
import { docsRoutes } from './docs.js';
import { shelfParityRoutes } from './shelf-parity.js';
import { claudeUsageRoutes } from './claude-usage.js';
import { shelfTokenRoutes } from './shelf-token.js';
import { machineKeyRoutes } from './machine-keys.js';
import { estateDocsRoutes } from './estate-docs.js';
import { factsRoutes } from './facts.js';
import { driveDirectoryRoutes } from './drive-directory.js';
import { backupsRoutes } from './backups.js';
import { R2_PRUNE_CRON, r2PruneRoutes, scheduledR2Prune } from './r2-prune.js';
import { ESTATE_PROBES_CRON, runScheduledProbes } from './estate-probes.js';
import { billingRoutes } from './billing.js';
import { estateMembersRoutes } from './estate-members.js';
import { universeRequestRoutes } from './universe-requests.js';
import { notificationRoutes } from './notifications.js';
import { catalogRequestRoutes } from './catalog-requests.js';
import { estateCatalogRoutes } from './estate-catalog.js';
import { sessionRoutes } from './session.js';
import { accessEvalRoutes } from './access-eval.js';
import { proxyFirebaseAuth } from './auth-proxy.js';
import { rateLimit } from './middleware/rate-limit.js';

/**
 * The greppable posture declaration (owner decision #1). Not public: every
 * route except /api/health carries a credential check (the two
 * /api/access/shelf/* routes check a Cloudflare Access JWT signature instead
 * of a session — see access-eval.ts). No defaultRole — the
 * directory has no role vocabulary to grant.
 */
export const AUTH_POSTURE = declareAuthPosture({
  public: false,
  app: 'auth',
  defaultRole: null,
});

const app = new Hono<AppBindings>();

// ---------------------------------------------------------------------------
// PHASE 1 (sso-design.md §4.1/§8): the Firebase auth-helper proxy. Mounted
// FIRST, before every other route (including the rate limiter and the /api
// tree below) — it must never be shadowed, and it is its own edge: Firebase
// itself, not this Worker, is the thing being reverse-proxied here, so the
// estate's own auth checks (and its rate limiter, sized for the directory's
// own traffic, not an OAuth ceremony's asset fetches) do not apply to it.
// True proxy, no redirect — see auth-proxy.ts for why that matters.
// ---------------------------------------------------------------------------
app.all('/__/auth/*', (c) => proxyFirebaseAuth(c.req.raw));

// Anti-abuse floor on the whole surface (fails open without the binding).
app.use('/api/*', rateLimit());

// CORS on the admin API only — the admin UI lives on the APEX (owner
// decision #6), so browsers on exactly ADMIN_ORIGINS may call it.
// /seen and /health are not browser surfaces and get no CORS.
app.use('/api/estate/users', adminCors());
app.use('/api/estate/users/*', adminCors());
// The audiobook site-roles federation is admin-page surface too: apex only.
// The wildcard mount covers the ladder's /tree sub-route (role-ladder.ts /
// site-roles.ts) added 2026-08-16 — without it, that route's CORS falls
// through to no match at all (Hono CORS mounts are exact-or-wildcard, never
// prefix-implicit) and a browser preflight from the apex would be refused.
app.use('/api/estate/site-roles', adminCors());
app.use('/api/estate/site-roles/*', adminCors());
// Operations: "run the audiobook pipeline now" — apex-only, same as every
// other admin-page control (the status page's Operations section lives on
// the apex, not on a wider origin). Wildcard mount added 2026-08-16 for the
// fine-grained step control (POST .../pipeline/step) and the standalone
// shelf-server force-upload (POST .../pipeline/force-upload) — Hono CORS
// mounts are exact-or-wildcard, never prefix-implicit (see the site-roles
// mount below for the same pattern), so the bare exact mount alone would
// leave those two sub-routes with no CORS at all.
app.use('/api/estate/ops/pipeline', adminCors());
app.use('/api/estate/ops/pipeline/*', adminCors());
// The agent board (2026-08-18, the /status split's Agents page) — apex-only
// like every other status-page surface. ⚠️ Its OWN exact mount rather than a
// wider /api/estate/ops/* wildcard: the ingestion route below deliberately has
// no CORS mount of its own either, and widening this one to cover the whole
// /ops tree would hand a browser origin CORS on routes nobody audited for it.
// The POST half is a MACHINE door (bearer, no browser, no preflight) and needs
// no CORS at all — it is covered here only because Hono mounts by path, not by
// method, and a mount that answers OPTIONS costs nothing the GET did not
// already allow.
app.use('/api/estate/ops/agent-board', adminCors());
// ⚠️ NOTIFICATION PREFERENCES NEED THIS LINE OR THE TOGGLES DO NOT WORK IN A
// BROWSER, and they would look perfectly correct to curl while failing. Both
// halves carry an Authorization header and the PUT carries Content-Type, so
// every call from the apex is a PREFLIGHTED cross-origin request. This is the
// exact omission that shipped with the ingestion pause card (bc6fc2b) and made
// a working handler unreachable — a route does not imply a CORS mount, and
// Hono's mounts are exact-or-wildcard, never prefix-implicit.
app.use('/api/estate/ops/notify-prefs', adminCors());
// The event ring's GET is read from the apex with an Authorization header, so
// it is preflighted and needs its mount like every other ops route. (The POST
// half is a machine door and needs no CORS; it is covered because Hono mounts
// by path, not by method.)
app.use('/api/estate/ops/worker-events', adminCors());
// ⚠️ THE INGESTION PAUSE CARD SHIPPED WITHOUT THIS MOUNT (bc6fc2b, 2026-08-18)
// and was therefore UNREACHABLE FROM A BROWSER — found 2026-08-18 while moving
// the card to /status/pipelines. Both its routes carry an Authorization header,
// which makes every call a preflighted cross-origin request from the apex to
// auth.heygabi.ai; with no CORS mount the OPTIONS came back with no
// Access-Control-Allow-Origin and the fetch never reached the handler. The
// route itself was correct and answered curl perfectly, which is exactly why
// nothing caught it: the card's own doc records that no human had ever
// rendered it signed in. Hono CORS mounts are exact-or-wildcard and never
// prefix-implicit, so `/ops/pipeline*` above never covered this path.
app.use('/api/estate/ops/ingestion', adminCors());
// The todo board (auth-locked 2026-08-15) — apex-only, same reasoning as
// every other admin-page surface: the shim that calls this lives on the
// apex and nowhere else.
app.use('/api/estate/todo', adminCors());
// Unlisted estate docs (0003 devops) — apex-only like /todo: the only shim
// that calls this lives on the apex (an unlisted /r/<slug>/ page).
// ⚠️ This ONE wildcard now covers TWO different route families, and that is
// deliberate rather than accidental: docs.ts's /estate/docs/:slug (curated
// runbook pages out of KV) AND estate-docs.ts's /estate/docs/search|section|
// receipt (the searchable corpus out of R2, GABI docs assistant phase 2).
// Both are requireDevops()-gated and both have exactly one browser caller on
// the apex — /runbooks/* for the first, /docs/ for the second — so one mount
// is correct and a second would only be a list that could drift.
app.use('/api/estate/docs/*', adminCors());
// Self-service build facts (0007, 2026-08-16) — apex-only, same reasoning:
// the only callers are the migration-page form and the runbook page, both
// on the apex. requireDevops()-gated (facts.ts), same tier as /docs and /ops.
app.use('/api/estate/facts/*', adminCors());

// The shelf parity number: GET is read by /status on the apex and so needs the
// admin CORS mount like its neighbours. ⚠️ The POST on the same path is machine
// auth from OUTSIDE the estate (Justin's box, via curl) — curl sends no Origin
// and needs no preflight, so this mount neither helps nor widens it.
app.use('/api/estate/shelf/*', adminCors());
// The machine-key registry (2026-08-20). Browser-only: /status/api is the sole
// caller and it is on the apex, so the same admin mount as its neighbours.
// ⚠️ THIS LINE WAS THE BUG. The routes shipped and the page rendered "Could
// not reach the key service (network)" — a fetch rejected at the CORS
// preflight, which surfaces to JS as a network failure and looks exactly like
// a Worker that is down. status-pages.md's own "things that will bite the next
// editor" says it outright: A CORS MOUNT IS NOT IMPLIED BY A ROUTE. Every
// browser-called route added here needs its own line.
app.use('/api/estate/keys', adminCors());
app.use('/api/estate/keys/*', adminCors());
// The Claude budget reading (owner ask 2026-08-21). Same shape as the shelf
// parity mount two lines up: the GET is read by /status on the apex, and the
// POST on the same path is machine auth from a script that sends no Origin and
// needs no preflight — so this mount neither helps nor widens the write side.
// ⚠️ It exists because A CORS MOUNT IS NOT IMPLIED BY A ROUTE; without it the
// card renders "did not answer (network)", which looks exactly like a Worker
// that is down. test/cors-coverage.test.ts caught precisely that on the first
// run of this feature.
app.use('/api/estate/claude/*', adminCors());
// The Spending panel (billing policy, 0016 — 2026-09-02). Apex-only like every
// other /admin control. ⚠️ A CORS MOUNT IS NOT IMPLIED BY A ROUTE — this line
// is the difference between the panel working and the panel rendering
// "could not reach the estate", which looks exactly like a Worker that is down.
// The wildcard covers /rules and /rules/:id (Hono mounts are exact-or-wildcard,
// never prefix-implicit); the bare exact mount below covers /policy, which is a
// MACHINE door (a cron's bearer, no browser, no preflight) and needs no CORS at
// all — it is covered only because Hono mounts by path, not by method.
// ⚠️ DELETE is in allowMethods here and nowhere else in this file: the rule
// removal is the estate's first browser-issued DELETE, and adminCors() does not
// list it.
app.use('/api/estate/billing', billingCors());
app.use('/api/estate/billing/*', billingCors());
// Universe requests ("+ add a verse", 2026-09-02) — apex-only, because both
// callers are on the apex: /universes for the member half and /admin for the
// approve/decline half. ⚠️ It borrows adminCors() for its ORIGIN LIST, not for
// its meaning: the origin allowed is the same one (heygabi.ai), but the routes
// behind it are member-wide, gated in the handler by requireApprovedMember().
// Reading the mount's name as the gate would be exactly backwards.
// ⚠️ A CORS MOUNT IS NOT IMPLIED BY A ROUTE — without these two lines the "+"
// button reports "could not reach the estate", which looks precisely like a
// Worker that is down. The wildcard covers /requests/:id/decide|landed|withdraw
// (Hono mounts are exact-or-wildcard, never prefix-implicit); the bare mounts
// cover /names and the /requests collection itself.
app.use('/api/estate/universes/names', adminCors());
app.use('/api/estate/universes/requests', adminCors());
app.use('/api/estate/universes/requests/*', adminCors());
// Per-person notices (phase 4 of the same design, 0019 — 2026-09-05): the
// answer to a request, addressed to the person who asked. Apex-only for the
// same reason as the three lines above, and gated in the handler by
// requireApprovedMember() — the mount lends its ORIGIN LIST, never its meaning.
// ⚠️ Both halves carry an Authorization header, so every call from the apex is
// a PREFLIGHTED cross-origin request; without these lines a notice badge would
// report "could not reach the estate", which looks exactly like an outage.
app.use('/api/estate/notifications', adminCors());
app.use('/api/estate/notifications/*', adminCors());
// Catalog requests (the "+" on the Books and Games cards, 0018 — 2026-09-05).
// Apex-only, and for the same reason as the three lines above: both callers are
// on the apex — the home page for the member half and /admin for the
// accept/decline half. ⚠️ It borrows adminCors() for its ORIGIN LIST, not for
// its meaning: the routes behind it are member-wide, gated in the handler by
// requireApprovedMember(). Reading the mount's name as the gate is exactly
// backwards.
// ⚠️ A CORS MOUNT IS NOT IMPLIED BY A ROUTE — without these three lines the "+"
// reports "could not reach the estate", which looks precisely like a Worker
// that is down. The wildcard covers /requests/:id/decide|live|withdraw (Hono
// mounts are exact-or-wildcard, never prefix-implicit); the bare mounts cover
// /availability and the /requests collection itself.
app.use('/api/estate/catalogs/availability', adminCors());
app.use('/api/estate/catalogs/requests', adminCors());
app.use('/api/estate/catalogs/requests/*', adminCors());
// Backup metadata (owner ask 2026-08-16) — apex-only like the surfaces
// above: the only caller is the status page's Operations section, on the
// apex. requireDevops()-gated (backups.ts), same tier as /docs and /ops.
app.use('/api/estate/backups', adminCors());
// ⚠️ THE WILDCARD IS FOR /estate/backups/prune (2026-09-05), and it is here
// rather than absent because A CORS MOUNT IS NOT IMPLIED BY A ROUTE — the
// lesson this file records three times already (the ingestion card, the
// machine-key registry, the Claude meter), each of which shipped a correct
// handler that a browser reported as "could not reach the estate", i.e. as an
// outage. Hono mounts are exact-or-wildcard and never prefix-implicit, so the
// bare mount above does NOT cover the sub-route. Nothing in a browser calls the
// prune door today; the mount costs an OPTIONS answer and removes the trap.
// ⚠️ It widens no capability: the route is requireDevops()-gated in
// r2-prune.ts, refuses a real prune outright while R2_PRUNE_MODE is not
// `enforce`, and defaults to a dry run when asked for nothing in particular.
app.use('/api/estate/backups/*', adminCors());

// CORS on /me alone — the one deliberately WIDER surface (ME_ORIGINS: apex +
// audiobook site). ⚠️ Mounted BEFORE the route so the tokenless OPTIONS
// preflight is answered by the middleware, never by the auth check — and
// confined to exactly this path so the admin API stays apex-only.
app.use('/api/estate/me', meCors());
// /hello (browser self-enrollment, 2026-08-15 — the audiobook-signup pipe)
// shares /me's origins EXACTLY: the same static sites allowed to ask "who am
// I?" are the ones whose sign-ins must reach the directory. Same middleware,
// so the two lists can never drift apart.
app.use('/api/estate/hello', meCors());

// CORS on /api/health alone — apex only, GET-only. The route itself
// (estate.ts) is already open by design; this only lets a BROWSER on
// heygabi.ai/status read it. Mounted before estateRoutes for the same
// preflight reasoning as adminCors/meCors above.
app.use('/api/health', healthCors());

// PHASE 2 (sso-design.md §4.3/§8): the session routes — CREDENTIALED CORS
// (Access-Control-Allow-Credentials, so Set-Cookie/cookie survive a
// cross-origin fetch) for exactly the four estate origins, never wider.
// Deliberately its OWN list, not ADMIN_ORIGINS (apex-only) or ME_ORIGINS
// (apex + audiobook): every estate surface must be able to POST its ID
// token here and later ask for a custom token, including library and games,
// which neither existing list admits. Mounted before sessionRoutes for the
// same tokenless-preflight reasoning as every CORS mount above.
app.use('/api/session', sessionCors());
app.use('/api/session/token', sessionCors());

// GET /api/estate/app-check — THE HANDSHAKE PROBE (app-check.ts). Read-only,
// no D1, no identity, no write: it answers "does this bearer authenticate, and
// as which app?" and nothing else. It exists so a token pair with NO MASTER
// COPY can be rotated and PROVED in one run instead of being refused by
// scripts/op-rotate-pair.mjs for want of anything to watch.
//
// ⚠️ Mounted BEFORE estateRoutes on purpose. estateRoutes owns
// /estate/users/:id, and Hono matches in mount order; keeping the specific
// path ahead of any parameterised sibling is the same rule the
// estateDocsRoutes/docsRoutes comment below states, and the failure it
// prevents is a 404 that reads like "the route was never deployed".
app.route('/api', appCheckRoutes);

app.route('/api', estateRoutes);
app.route('/api', siteRolesRoutes);
app.route('/api', opsRoutes);
app.route('/api', agentBoardRoutes);
// Notification preferences — a person writes them, the conductor reads them.
app.route('/api', notifyPrefsRoutes);
// The worker event ring — Workers POST with a bearer, devops reads in a browser.
app.route('/api', workerEventsRoutes);
app.route('/api', todoRoutes);
// ⚠️ ORDER IS LOAD-BEARING: estateDocsRoutes BEFORE docsRoutes.
// docsRoutes owns GET /estate/docs/:slug, and its slug pattern
// ([a-z0-9-]{1,64}) matches "search", "section" and "receipt" perfectly well.
// If it were mounted first, the three corpus routes below would be swallowed
// and answer 404 not_found — a KV miss, which reads as "that document has not
// been written yet" and nothing at all like a routing bug. Pinned by
// test/estate-docs.test.ts, which composes these two mounts in THIS order and
// asserts a real request reaches the corpus handler.
app.route('/api', estateDocsRoutes);
app.route('/api', docsRoutes);
app.route('/api', machineKeyRoutes);
app.route('/api', shelfTokenRoutes);
app.route('/api', shelfParityRoutes);
// Claude budget meter — a session POSTs with a bearer, devops reads in a browser.
app.route('/api', claudeUsageRoutes);
app.route('/api', factsRoutes);
// Members' addresses and statuses for the pipeline's Drive check. A machine
// door: no browser calls it, so it deliberately has no CORS mount.
app.route('/api', driveDirectoryRoutes);
app.route('/api', backupsRoutes);
// Backup RETENTION's on-demand door (2026-09-05) — the same bucket as the line
// above, the same requireDevops() gate, and the only DESTRUCTIVE surface in
// this Worker. ⚠️ Mounted AFTER backupsRoutes and that is safe: the paths are
// `/estate/backups` and `/estate/backups/prune`, with no parameterised segment
// between them to swallow one another (the estateDocsRoutes ordering trap).
app.route('/api', r2PruneRoutes);
app.route('/api', billingRoutes);
// THE MEMBER ROSTER (2026-11-22) — approved members' id/email/display_name,
// read by the two library Workers with their own app token so the owner can
// lend a book to a member who has never signed into that library.
// ⚠️ NO CORS MOUNT, DELIBERATELY: server-to-server only, and the answer carries
// email addresses — a CORS line would be a browser-reachable copy of the list.
// The global rateLimit() on /api/* above applies as everywhere else.
app.route('/api', estateMembersRoutes);
// "+ add a verse" — a member asks, an approver decides, a devops session says
// it landed. ⚠️ Nothing here creates a universe; see universe-requests.ts.
app.route('/api', universeRequestRoutes);
// The notices those decisions write — a person reads their own, and nobody
// reads anybody else's. ⚠️ In-app only: nothing here sends mail or DMs.
app.route('/api', notificationRoutes);
// THE CATALOG REGISTRY (0020) — which catalogs EXIST, what each is called, and
// who owns the physical copies. An APP-TOKEN door read by the index Worker,
// which republishes it at index.heygabi.ai/api/catalogs for everybody else.
//
// ⚠️ NO CORS MOUNT, AND THAT IS THE DESIGN, NOT AN OMISSION. Every other route
// in this file that a browser calls has a line above; this one has none because
// nothing in a browser calls it. The public copy of this fact lives on the index
// Worker, cached, in ONE place — a second browser-reachable copy is precisely
// the drift the registry exists to end (survey §2 F2: seven spellings of two
// libraries). If a page ever needs it, it calls index.heygabi.ai, not this.
//
// ⚠️ MOUNTED BEFORE catalogRequestRoutes, which owns /estate/catalogs/requests
// and /estate/catalogs/availability. The three paths do not overlap, but the
// specific-before-parameterised order is the estateDocsRoutes rule and the
// failure it prevents is a 404 that reads like "never deployed".
app.route('/api', estateCatalogRoutes);
// "Request a catalog" — a member asks for <them>.heygabi.ai, an approver
// decides, a devops session records the real instance once it exists.
// ⚠️ Nothing here creates a catalog; see catalog-requests.ts. Accept sets a
// status and hands over a runbook — and the /live call, made by whoever ran the
// provisioning, is what writes the registry row above.
app.route('/api', catalogRequestRoutes);
app.route('/api', sessionRoutes);
// SHELF ACCESS — Cloudflare Access External Evaluation (2026-10-15,
// ROLES.md §3b). ⚠️ NO CORS MOUNT AND NO SESSION GATE, BY DESIGN: Cloudflare's
// servers call these, never a browser, and the incoming Access JWT's signature
// IS the auth. The /api/* rate limiter above still covers them. See
// access-eval.ts's header and docs/access/shelf-access-eval.md.
app.route('/api', accessEvalRoutes);

function adminCors() {
  return cors({
    origin: (origin, c) => {
      const allowed = parseAdminOrigins(c.env.ADMIN_ORIGINS);
      return allowed.includes(origin) ? origin : null;
    },
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  });
}

/**
 * The Spending panel's CORS — adminCors() plus DELETE, which the rule removal
 * needs and which no other admin control uses. Its own function rather than
 * widening adminCors(): adding DELETE to every admin route would hand a browser
 * origin a method nobody audited those routes for.
 */
function billingCors() {
  return cors({
    origin: (origin, c) => {
      const allowed = parseAdminOrigins(c.env.ADMIN_ORIGINS);
      return allowed.includes(origin) ? origin : null;
    },
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  });
}

/** The estate status page — apex only, GET-only, no Authorization needed. */
function healthCors() {
  return cors({
    origin: 'https://heygabi.ai',
    allowMethods: ['GET', 'OPTIONS'],
    maxAge: 600,
  });
}

function meCors() {
  return cors({
    origin: (origin, c) => {
      // Falls back to ADMIN_ORIGINS when ME_ORIGINS is unset (a fresh .dev.vars),
      // which fails in the NARROW direction — never wider than the apex.
      const allowed = parseAdminOrigins(c.env.ME_ORIGINS ?? c.env.ADMIN_ORIGINS);
      return allowed.includes(origin) ? origin : null;
    },
    // POST is /hello's (self-enrollment); /me itself only ever answers GET.
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  });
}

/**
 * Credentialed CORS for the three session routes (design §4.3/§7) — the
 * ONE credentialed surface in this Worker. `credentials: true` sets
 * Access-Control-Allow-Credentials so a cross-origin `fetch(..., {
 * credentials: 'include' })` can both receive the Set-Cookie on
 * POST /api/session and send the cookie back on POST /api/session/token.
 * Hono's cors() refuses `origin: '*'` together with credentials by
 * construction — an exact-origin allow-list is required either way, which
 * is what SESSION_ORIGINS already is (env.ts).
 */
function sessionCors() {
  return cors({
    origin: (origin, c) => {
      const allowed = parseSessionOrigins(c.env.SESSION_ORIGINS);
      return allowed.includes(origin) ? origin : null;
    },
    credentials: true,
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  });
}

app.notFound((c) => c.json({ error: 'not_found', path: c.req.path }, 404));

app.onError((err, c) => {
  const body = internalErrorBody();
  console.error('unhandled', body.ref, err);
  // ⚠️ THE HIGHEST-VALUE WRITER IN THE ESTATE, and the cheapest: every
  // unhandled error in the auth Worker now lands on /status's event ring
  // instead of only in a log nobody is tailing at 3am. It writes straight to
  // D1 — this Worker owns the table, so it needs no token and no subrequest —
  // and it cannot throw, because an error handler that fails turns one 500
  // into a loop.
  recordOwnEvent(c, {
    level: 'error',
    message: err.message || 'unhandled error',
    route: new URL(c.req.url).pathname,
    request_id: body.ref,
    detail: (err.stack || '').slice(0, 2000),
  });
  return c.json(body, 500);
});

// ---------------------------------------------------------------------------
// THE CRON HANDLER (2026-09-05) — this Worker's first, and its second job.
//
// Owner ask 2026-09-05 16:50 Phoenix, *"then do the scripts you think are the
// best for routes"*: candidates #3 and #4 of
// docs/info/scripts-inventory-2026-09-05.md §7 both landed here, because both
// need bindings this Worker already has and no other platform Worker does —
// ESTATE_BACKUPS for retention, and D1 for the probe suite's run history.
//
// ⚠️ THE TWO RULES EVERY `scheduled()` IN THE ESTATE FOLLOWS (inventory §2):
//
//   1. DISPATCH ON `event.cron`, and an unrecognised cron does NOTHING,
//      LOUDLY. The string must match wrangler.toml character for character;
//      test/crons.test.ts reads the toml and asserts both. The failure this
//      prevents is silent — a drifted string runs nothing for ever while the
//      trigger still shows as installed.
//   2. RETURN the promise AND `ctx.waitUntil` it. `waitUntil` alone is a bug:
//      a registered task is cancelled ~30s after the handler settles, and the
//      sibling project measured roughly half its runs silently cancelled that
//      way, with run rows stuck at `running` for eleven hours.
//
// ⚠️ NEITHER JOB THROWS ON A BAD RESULT. A failing probe is the suite WORKING
// and a failed prefix listing is a finding, not a runner error; both handlers
// catch, record and return. The ONE thing that does throw is an unrecognised
// cron, because that is a deploy mistake and nothing downstream will ever
// notice it otherwise.
// ---------------------------------------------------------------------------
async function scheduled(
  event: ScheduledController,
  env: AppBindings['Bindings'],
  ctx: ExecutionContext,
): Promise<void> {
  const work = (async () => {
    if (event.cron === R2_PRUNE_CRON) {
      await scheduledR2Prune(env);
      return;
    }
    if (event.cron === ESTATE_PROBES_CRON) {
      // ⚠️ `env.SELF` is NOT optional in practice: without it every
      // auth.heygabi.ai probe answers HTTP 522, because a Worker cannot fetch
      // its own zone. Measured on the first cron run, 2026-09-06 01:19 UTC —
      // 35 of 142 failed, all of them same-zone. See sameZoneFetch().
      await runScheduledProbes(env.DB, { self: env.SELF });
      return;
    }
    // ⚠️ Loud AND fatal, deliberately. A cron string that reaches here is one
    // that exists in wrangler.toml and matches no dispatch — Cloudflare will
    // wake this Worker on it every day and it will do nothing at all. Throwing
    // puts a failed invocation in the dashboard, which is the only signal that
    // travels; a console line alone would scroll away unread.
    const message =
      `estate-auth scheduled(): unrecognised cron "${event.cron}". ` +
      `Known: "${R2_PRUNE_CRON}" (R2 retention), "${ESTATE_PROBES_CRON}" (estate probes). ` +
      'A [triggers] entry with no dispatch does nothing, for ever — fix wrangler.toml or index.ts.';
    console.error(message);
    throw new Error(message);
  })();

  ctx.waitUntil(work);
  return work;
}

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<AppBindings['Bindings']>;
