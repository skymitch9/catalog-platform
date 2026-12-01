/**
 * auth.heygabi.ai (`apps/auth-worker`) — the unauthenticated edge of the
 * estate directory. Every assertion here is one of:
 *
 *   - a tokenless or garbage-token call to a gated route, expecting the
 *     `{ error: 'unauthenticated' }` / 401 shape every gate in this Worker
 *     shares (middleware/auth.ts: requireApprover, requireDevops; estate.ts's
 *     /me and /hello handlers) — verified by reading the source, not guessed;
 *   - a CORS preflight (OPTIONS, no bearer), checking which Origins the
 *     Worker admits — index.ts's adminCors()/meCors() mounts, read directly.
 *
 * Nothing here signs in, mints a token, or reaches a handler that would
 * write a row: every write-shaped route (`/estate/users`, `/estate/hello`)
 * is probed tokenless, and resolveIdentity() returns null before any
 * database call runs (estate.ts, docs.ts, middleware/auth.ts all check
 * `if (!identity) return 401` as their very first line).
 */

import { get, post, request, options, check, header } from '../lib/kit.mjs';
import {
  AUTH_ORIGIN,
  AUDIOBOOK_SITE_ORIGIN,
  APEX_ORIGIN,
  LIBRARY_ORIGIN,
  FOREIGN_ORIGIN,
  GARBAGE_BEARER,
} from '../lib/origins.mjs';

const AREA = 'auth';

function expectUnauthenticated(id, method, path, r) {
  const url = `${AUTH_ORIGIN}${path}`;
  if (!r.ok) {
    check(AREA, id, method, url, 'answers 401 { error: "unauthenticated" }', false, `request failed: ${r.error}`);
    return;
  }
  const ok = r.status === 401 && r.json?.error === 'unauthenticated';
  check(AREA, id, method, url, 'answers 401 { error: "unauthenticated" }', ok, `status=${r.status} body=${JSON.stringify(r.json)}`);
}

export async function probeAuthWorker() {
  // --- Tokenless 401s ---------------------------------------------------
  expectUnauthenticated('A1', 'GET', '/api/estate/me', await get(`${AUTH_ORIGIN}/api/estate/me`));
  expectUnauthenticated('A2', 'POST', '/api/estate/hello', await post(`${AUTH_ORIGIN}/api/estate/hello`));
  expectUnauthenticated('A3', 'GET', '/api/estate/docs/shelf-server', await get(`${AUTH_ORIGIN}/api/estate/docs/shelf-server`));
  expectUnauthenticated('A4', 'GET', '/api/estate/users', await get(`${AUTH_ORIGIN}/api/estate/users`));
  // GET /api/estate/backups (0006, 2026-08-16: the /status "last backup age"
  // row) — same requireDevops() tier as /docs/:slug above; new-endpoint rule
  // (this suite's own README): every new estate route gets a probe here.
  expectUnauthenticated('A23', 'GET', '/api/estate/backups', await get(`${AUTH_ORIGIN}/api/estate/backups`));
  // Write-shaped route, tokenless — requireApprover() checks identity FIRST,
  // so this never reaches estate-db.ts's create path (docs.ts/estate.ts §gate).
  expectUnauthenticated('A5', 'POST', '/api/estate/users', await post(`${AUTH_ORIGIN}/api/estate/users`));

  // GET/POST /api/estate/facts/:slug (0007, 2026-08-16: the self-service
  // shelf-facts form, facts.ts) — same requireDevops() tier as /docs/:slug
  // and /backups above; new-endpoint rule (this suite's own README): every
  // new estate route gets a probe here. Both verbs, since POST writes.
  expectUnauthenticated('A26', 'GET', '/api/estate/facts/shelf', await get(`${AUTH_ORIGIN}/api/estate/facts/shelf`));
  expectUnauthenticated('A27', 'POST', '/api/estate/facts/shelf', await post(`${AUTH_ORIGIN}/api/estate/facts/shelf`));

  // The docs CORPUS (GABI docs assistant phase 2, src/estate-docs.ts) — the
  // same requireDevops() tier as /docs/:slug, /facts and /backups above; the
  // new-endpoint rule applies. All three are GET and strictly read-only.
  expectUnauthenticated('A36', 'GET', '/api/estate/docs/search', await get(`${AUTH_ORIGIN}/api/estate/docs/search?q=revocation`));
  expectUnauthenticated('A37', 'GET', '/api/estate/docs/section', await get(`${AUTH_ORIGIN}/api/estate/docs/section?id=x%230`));
  expectUnauthenticated('A38', 'GET', '/api/estate/docs/receipt', await get(`${AUTH_ORIGIN}/api/estate/docs/receipt`));

  // ⚠️ A39 IS THE ROUTING-ORDER PROBE, and it exists because the three rows
  // above cannot detect the failure it watches for. docs.ts owns
  // GET /estate/docs/:slug and its slug pattern ([a-z0-9-]{1,64}) matches
  // "search", "section" and "receipt" perfectly. If the corpus mount ever
  // moves after it in index.ts, a TOKENLESS call still answers 401
  // `unauthenticated` — from the WRONG handler — and A36-A38 stay green while
  // the feature is entirely dead. The one shape only the KV route can produce
  // is `not_found` (a KV miss), and it is reachable only PAST the gate, so
  // this row asserts the negative rather than a positive: whatever comes back,
  // it must not be the slug route's miss.
  const corpusShadow = await get(`${AUTH_ORIGIN}/api/estate/docs/receipt`, {
    headers: { Authorization: GARBAGE_BEARER },
  });
  if (!corpusShadow.ok) {
    check(AREA, 'A39', 'GET', `${AUTH_ORIGIN}/api/estate/docs/receipt`, 'corpus route is not shadowed by docs.ts /:slug', false, `request failed: ${corpusShadow.error}`);
  } else {
    check(
      AREA,
      'A39',
      'GET',
      `${AUTH_ORIGIN}/api/estate/docs/receipt`,
      'corpus route is not shadowed by docs.ts /:slug (error !== "not_found")',
      corpusShadow.json?.error !== 'not_found',
      `status=${corpusShadow.status} error=${corpusShadow.json?.error}`,
    );
  }

  // --- Garbage bearer tokens: verification fails, same 401 as tokenless ---
  expectUnauthenticated(
    'A6',
    'GET',
    '/api/estate/users',
    await get(`${AUTH_ORIGIN}/api/estate/users`, { headers: { Authorization: GARBAGE_BEARER } }),
  );
  expectUnauthenticated(
    'A7',
    'GET',
    '/api/estate/me',
    await get(`${AUTH_ORIGIN}/api/estate/me`, { headers: { Authorization: GARBAGE_BEARER } }),
  );

  // --- CORS: /hello shares /me's ME_ORIGINS (index.ts: meCors() on both) ---
  const helloUrl = `${AUTH_ORIGIN}/api/estate/hello`;
  const helloPre = await options(helloUrl, {
    headers: {
      Origin: AUDIOBOOK_SITE_ORIGIN,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Authorization',
    },
  });
  if (!helloPre.ok) {
    check(AREA, 'A8', 'OPTIONS', helloUrl, `access-control-allow-origin === ${AUDIOBOOK_SITE_ORIGIN}`, false, `request failed: ${helloPre.error}`);
    check(AREA, 'A9', 'OPTIONS', helloUrl, 'access-control-allow-methods allows POST', false, `request failed: ${helloPre.error}`);
  } else {
    const acao = header(helloPre, 'access-control-allow-origin');
    check(AREA, 'A8', 'OPTIONS', helloUrl, `access-control-allow-origin === ${AUDIOBOOK_SITE_ORIGIN} (audiobook site is admitted, ME_ORIGINS)`, acao === AUDIOBOOK_SITE_ORIGIN, `ACAO=${acao}`);
    const acam = (header(helloPre, 'access-control-allow-methods') ?? '').toUpperCase();
    check(AREA, 'A9', 'OPTIONS', helloUrl, 'access-control-allow-methods includes POST', acam.includes('POST'), `ACAM=${acam}`);
  }

  const helloEvil = await options(helloUrl, {
    headers: { Origin: FOREIGN_ORIGIN, 'Access-Control-Request-Method': 'POST' },
  });
  if (!helloEvil.ok) {
    check(AREA, 'A10', 'OPTIONS', helloUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, false, `request failed: ${helloEvil.error}`);
  } else {
    const acao = header(helloEvil, 'access-control-allow-origin');
    check(AREA, 'A10', 'OPTIONS', helloUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, acao === null, `ACAO=${acao}`);
  }

  // --- CORS: the admin API (adminCors()) is apex-only, narrower than /me ---
  const usersUrl = `${AUTH_ORIGIN}/api/estate/users`;
  const usersApex = await options(usersUrl, {
    headers: { Origin: APEX_ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'Authorization' },
  });
  if (!usersApex.ok) {
    check(AREA, 'A11', 'OPTIONS', usersUrl, `access-control-allow-origin === ${APEX_ORIGIN}`, false, `request failed: ${usersApex.error}`);
  } else {
    const acao = header(usersApex, 'access-control-allow-origin');
    check(AREA, 'A11', 'OPTIONS', usersUrl, `access-control-allow-origin === ${APEX_ORIGIN} (admin API, apex-only)`, acao === APEX_ORIGIN, `ACAO=${acao}`);
  }

  const usersEvil = await options(usersUrl, {
    headers: { Origin: FOREIGN_ORIGIN, 'Access-Control-Request-Method': 'GET' },
  });
  if (!usersEvil.ok) {
    check(AREA, 'A12', 'OPTIONS', usersUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, false, `request failed: ${usersEvil.error}`);
  } else {
    const acao = header(usersEvil, 'access-control-allow-origin');
    check(AREA, 'A12', 'OPTIONS', usersUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, acao === null, `ACAO=${acao}`);
  }

  // --- The role ladder + capability map (0005, role-ladder.ts / site-
  // roles.ts) — GET /api/estate/site-roles/tree. Same requireApprover()
  // gate as every other admin surface, so the same tokenless-401 and
  // apex-only-CORS shape applies; new-endpoint rule (this suite's own
  // README): every new route gets a probe here, not just the auth Worker's
  // own live-probes.ts.
  const treeUrl = `${AUTH_ORIGIN}/api/estate/site-roles/tree`;
  expectUnauthenticated('A20', 'GET', '/api/estate/site-roles/tree', await get(treeUrl));

  const treeApex = await options(treeUrl, {
    headers: { Origin: APEX_ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'Authorization' },
  });
  if (!treeApex.ok) {
    check(AREA, 'A21', 'OPTIONS', treeUrl, `access-control-allow-origin === ${APEX_ORIGIN}`, false, `request failed: ${treeApex.error}`);
  } else {
    const acao = header(treeApex, 'access-control-allow-origin');
    check(
      AREA,
      'A21',
      'OPTIONS',
      treeUrl,
      `access-control-allow-origin === ${APEX_ORIGIN} (the /site-roles/* wildcard CORS mount covers /tree)`,
      acao === APEX_ORIGIN,
      `ACAO=${acao}`,
    );
  }

  const treeEvil = await options(treeUrl, {
    headers: { Origin: FOREIGN_ORIGIN, 'Access-Control-Request-Method': 'GET' },
  });
  if (!treeEvil.ok) {
    check(AREA, 'A22', 'OPTIONS', treeUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, false, `request failed: ${treeEvil.error}`);
  } else {
    const acao = header(treeEvil, 'access-control-allow-origin');
    check(AREA, 'A22', 'OPTIONS', treeUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, acao === null, `ACAO=${acao}`);
  }

  // --- CORS: /api/estate/backups is apex-only, same adminCors() mount as
  // /docs/* and /ops/pipeline (index.ts). ---
  const backupsUrl = `${AUTH_ORIGIN}/api/estate/backups`;
  const backupsApex = await options(backupsUrl, {
    headers: { Origin: APEX_ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'Authorization' },
  });
  if (!backupsApex.ok) {
    check(AREA, 'A24', 'OPTIONS', backupsUrl, `access-control-allow-origin === ${APEX_ORIGIN}`, false, `request failed: ${backupsApex.error}`);
  } else {
    const acao = header(backupsApex, 'access-control-allow-origin');
    check(AREA, 'A24', 'OPTIONS', backupsUrl, `access-control-allow-origin === ${APEX_ORIGIN} (backups metadata, apex-only)`, acao === APEX_ORIGIN, `ACAO=${acao}`);
  }

  const backupsEvil = await options(backupsUrl, {
    headers: { Origin: FOREIGN_ORIGIN, 'Access-Control-Request-Method': 'GET' },
  });
  if (!backupsEvil.ok) {
    check(AREA, 'A25', 'OPTIONS', backupsUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, false, `request failed: ${backupsEvil.error}`);
  } else {
    const acao = header(backupsEvil, 'access-control-allow-origin');
    check(AREA, 'A25', 'OPTIONS', backupsUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, acao === null, `ACAO=${acao}`);
  }

  // --- CORS: /api/estate/facts/* is apex-only, same adminCors() mount as
  // /docs/*, /ops/pipeline and /backups (index.ts) — the only callers are
  // the migration-page form and the runbook page, both on the apex.
  const factsUrl = `${AUTH_ORIGIN}/api/estate/facts/shelf`;
  const factsApex = await options(factsUrl, {
    headers: { Origin: APEX_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization' },
  });
  if (!factsApex.ok) {
    check(AREA, 'A28', 'OPTIONS', factsUrl, `access-control-allow-origin === ${APEX_ORIGIN}`, false, `request failed: ${factsApex.error}`);
  } else {
    const acao = header(factsApex, 'access-control-allow-origin');
    check(AREA, 'A28', 'OPTIONS', factsUrl, `access-control-allow-origin === ${APEX_ORIGIN} (facts form, apex-only)`, acao === APEX_ORIGIN, `ACAO=${acao}`);
  }

  const factsEvil = await options(factsUrl, {
    headers: { Origin: FOREIGN_ORIGIN, 'Access-Control-Request-Method': 'POST' },
  });
  if (!factsEvil.ok) {
    check(AREA, 'A29', 'OPTIONS', factsUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, false, `request failed: ${factsEvil.error}`);
  } else {
    const acao = header(factsEvil, 'access-control-allow-origin');
    check(AREA, 'A29', 'OPTIONS', factsUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, acao === null, `ACAO=${acao}`);
  }

  // --- Fine-grained pipeline step controls + shelf-server force-upload
  // (0008, owner ask 2026-08-16: "give us fine control over each part of
  // the pipeline"). Same requireDevops() tier as /ops/pipeline above.
  //
  // ⚠️ TOKENLESS ONLY, same as every other write-shaped route in this file
  // (A5, A26/A27 etc.) — requireDevops() checks identity FIRST, so this
  // never reaches the Firestore write path and can NEVER queue a real
  // pipeline run or force-upload. This suite's own hard rule (see the
  // README and the 2026-08-16 incident it was written after): a probe MUST
  // NOT invoke a real trigger. POST /api/estate/ops/pipeline itself still
  // has NO probe here for exactly this reason — do not add one.
  expectUnauthenticated('A30', 'POST', '/api/estate/ops/pipeline/step', await post(`${AUTH_ORIGIN}/api/estate/ops/pipeline/step`));
  expectUnauthenticated('A31', 'POST', '/api/estate/ops/pipeline/force-upload', await post(`${AUTH_ORIGIN}/api/estate/ops/pipeline/force-upload`));

  // --- CORS: /api/estate/ops/pipeline/* is apex-only, same wildcard mount
  // as the exact /ops/pipeline route (index.ts). ---
  const stepUrl = `${AUTH_ORIGIN}/api/estate/ops/pipeline/step`;
  const stepApex = await options(stepUrl, {
    headers: { Origin: APEX_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization' },
  });
  if (!stepApex.ok) {
    check(AREA, 'A32', 'OPTIONS', stepUrl, `access-control-allow-origin === ${APEX_ORIGIN}`, false, `request failed: ${stepApex.error}`);
  } else {
    const acao = header(stepApex, 'access-control-allow-origin');
    check(AREA, 'A32', 'OPTIONS', stepUrl, `access-control-allow-origin === ${APEX_ORIGIN} (pipeline step trigger, apex-only)`, acao === APEX_ORIGIN, `ACAO=${acao}`);
  }

  const stepEvil = await options(stepUrl, {
    headers: { Origin: FOREIGN_ORIGIN, 'Access-Control-Request-Method': 'POST' },
  });
  if (!stepEvil.ok) {
    check(AREA, 'A33', 'OPTIONS', stepUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, false, `request failed: ${stepEvil.error}`);
  } else {
    const acao = header(stepEvil, 'access-control-allow-origin');
    check(AREA, 'A33', 'OPTIONS', stepUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, acao === null, `ACAO=${acao}`);
  }

  const forceUploadUrl = `${AUTH_ORIGIN}/api/estate/ops/pipeline/force-upload`;
  const forceUploadApex = await options(forceUploadUrl, {
    headers: { Origin: APEX_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization' },
  });
  if (!forceUploadApex.ok) {
    check(AREA, 'A34', 'OPTIONS', forceUploadUrl, `access-control-allow-origin === ${APEX_ORIGIN}`, false, `request failed: ${forceUploadApex.error}`);
  } else {
    const acao = header(forceUploadApex, 'access-control-allow-origin');
    check(AREA, 'A34', 'OPTIONS', forceUploadUrl, `access-control-allow-origin === ${APEX_ORIGIN} (shelf force-upload trigger, apex-only)`, acao === APEX_ORIGIN, `ACAO=${acao}`);
  }

  const forceUploadEvil = await options(forceUploadUrl, {
    headers: { Origin: FOREIGN_ORIGIN, 'Access-Control-Request-Method': 'POST' },
  });
  if (!forceUploadEvil.ok) {
    check(AREA, 'A35', 'OPTIONS', forceUploadUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, false, `request failed: ${forceUploadEvil.error}`);
  } else {
    const acao = header(forceUploadEvil, 'access-control-allow-origin');
    check(AREA, 'A35', 'OPTIONS', forceUploadUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, acao === null, `ACAO=${acao}`);
  }

  // --- Phase 1 (sso-design.md §4.1): the /__/auth/* proxy is LIVE and is a
  // TRUE proxy — Firebase's own content, never this Worker's { error:
  // 'not_found' } 404 shape (which would mean the mount was shadowed or
  // missing). Content is Firebase's own and may change; the only thing
  // pinned here is "not our router's 404", the one failure mode that would
  // actually matter (§4.1: "mounted before the API routes so it can never
  // be shadowed").
  const proxyUrl = `${AUTH_ORIGIN}/__/auth/handler`;
  const proxyResp = await get(proxyUrl);
  if (!proxyResp.ok) {
    check(AREA, 'A13', 'GET', proxyUrl, 'proxies to Firebase — not this Worker\'s 404 shape', false, `request failed: ${proxyResp.error}`);
  } else {
    const isOurNotFound = proxyResp.json?.error === 'not_found';
    check(
      AREA,
      'A13',
      'GET',
      proxyUrl,
      'proxies to Firebase (status !== 404, body is not this Worker\'s { error: "not_found" })',
      proxyResp.status !== 404 && !isOurNotFound,
      `status=${proxyResp.status} body=${proxyResp.text.slice(0, 120)}`,
    );
  }

  // --- Phase 2 (sso-design.md §4.3): the session routes. What is probed here
  // is the tokenless/no-cookie edge, exactly like every other
  // unauthenticated-edge assertion in this suite. The TOKEN_SIGNER_KEY 503
  // path is NOT reachable from here: it requires a live session, which
  // requires a real ID token this suite deliberately holds none of (see the
  // README's "What is NOT covered" — same class as every signed-in path).
  // ⚠️ This block used to open "All three sit safely idle
  // pre-owner-console-step". That is stale: TOKEN_SIGNER_KEY IS SET on
  // `estate-auth` (measured 2026-08-26, `wrangler secret list`), so the routes
  // are live, not idle. It changes nothing about what is asserted below — but
  // "idle" is exactly the word that makes a reader stop looking for coverage
  // of a route that is now serving real sessions.
  const sessionUrl = `${AUTH_ORIGIN}/api/session`;
  const sessionResp = await post(sessionUrl);
  check(
    AREA,
    'A14',
    'POST',
    sessionUrl,
    'tokenless → 401 { error: "unauthenticated" } (the canonical verifier, same shape as /me)',
    sessionResp.ok && sessionResp.status === 401 && sessionResp.json?.error === 'unauthenticated',
    sessionResp.ok ? `status=${sessionResp.status} body=${JSON.stringify(sessionResp.json)}` : `request failed: ${sessionResp.error}`,
  );

  const sessionTokenUrl = `${AUTH_ORIGIN}/api/session/token`;
  const sessionTokenResp = await post(sessionTokenUrl);
  check(
    AREA,
    'A15',
    'POST',
    sessionTokenUrl,
    'no cookie → 401 { error: "no_session" }, never a 500',
    sessionTokenResp.ok && sessionTokenResp.status === 401 && sessionTokenResp.json?.error === 'no_session',
    sessionTokenResp.ok ? `status=${sessionTokenResp.status} body=${JSON.stringify(sessionTokenResp.json)}` : `request failed: ${sessionTokenResp.error}`,
  );

  const sessionTokenBogus = await post(sessionTokenUrl, { headers: { Cookie: 'estate_session=probe-nonexistent-id' } });
  check(
    AREA,
    'A16',
    'POST',
    sessionTokenUrl,
    'unknown cookie id → 401 { error: "no_session" }, never leaks whether an id ever existed',
    sessionTokenBogus.ok && sessionTokenBogus.status === 401 && sessionTokenBogus.json?.error === 'no_session',
    sessionTokenBogus.ok ? `status=${sessionTokenBogus.status} body=${JSON.stringify(sessionTokenBogus.json)}` : `request failed: ${sessionTokenBogus.error}`,
  );

  const sessionDeleteResp = await request('DELETE', sessionUrl);
  check(
    AREA,
    'A17',
    'DELETE',
    sessionUrl,
    'no cookie → 200 { ok: true }, idempotent sign-out',
    sessionDeleteResp.ok && sessionDeleteResp.status === 200 && sessionDeleteResp.json?.ok === true,
    sessionDeleteResp.ok ? `status=${sessionDeleteResp.status} body=${JSON.stringify(sessionDeleteResp.json)}` : `request failed: ${sessionDeleteResp.error}`,
  );

  // --- CORS: the session routes are CREDENTIALED (Access-Control-Allow-
  // Credentials: true) and admit all FOUR estate origins — proven here with
  // library.heygabi.ai, the one origin neither adminCors() nor meCors()
  // admits, so this also proves the session routes use their OWN list
  // (SESSION_ORIGINS) rather than accidentally inheriting one of those.
  const sessionPre = await options(sessionUrl, {
    headers: { Origin: LIBRARY_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization' },
  });
  if (!sessionPre.ok) {
    check(AREA, 'A18', 'OPTIONS', sessionUrl, `access-control-allow-origin === ${LIBRARY_ORIGIN}, allow-credentials === true`, false, `request failed: ${sessionPre.error}`);
  } else {
    const acao = header(sessionPre, 'access-control-allow-origin');
    const acac = header(sessionPre, 'access-control-allow-credentials');
    check(
      AREA,
      'A18',
      'OPTIONS',
      sessionUrl,
      `access-control-allow-origin === ${LIBRARY_ORIGIN} AND allow-credentials === true (credentialed, all four estate origins)`,
      acao === LIBRARY_ORIGIN && acac === 'true',
      `ACAO=${acao} ACAC=${acac}`,
    );
  }

  const sessionEvil = await options(sessionUrl, {
    headers: { Origin: FOREIGN_ORIGIN, 'Access-Control-Request-Method': 'POST' },
  });
  if (!sessionEvil.ok) {
    check(AREA, 'A19', 'OPTIONS', sessionUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, false, `request failed: ${sessionEvil.error}`);
  } else {
    const acao = header(sessionEvil, 'access-control-allow-origin');
    check(AREA, 'A19', 'OPTIONS', sessionUrl, `no access-control-allow-origin for ${FOREIGN_ORIGIN}`, acao === null, `ACAO=${acao}`);
  }

  // --- GET /api/estate/app-check — THE HANDSHAKE PROBE (2026-09-02) -------
  //
  // `src/app-check.ts`, built so `ESTATE_APP_TOKEN_LIBRARY2` and
  // `ESTATE_APP_TOKEN_AUDIOBOOK` — neither of which has a master copy
  // anywhere — can be rotated and PROVED in one run instead of being refused
  // by `scripts/op-rotate-pair.mjs` for want of anything to watch. One route
  // for both pairs: the same Worker verifies both.
  //
  // ⚠️ This suite holds no app token and mints none, so it can only assert
  // the REFUSAL half — which is exactly the half that must hold for a route
  // whose whole job is to be presented a secret. The 200 side is exercised
  // during the owner's mint ceremony, by the rotation script.
  const appCheckUrl = `${AUTH_ORIGIN}/api/estate/app-check`;
  for (const [id, label, init] of [
    ['A40', 'no bearer', {}],
    ['A41', 'a garbage bearer', { headers: { Authorization: GARBAGE_BEARER } }],
  ]) {
    const r = await get(appCheckUrl, init);
    if (!r.ok) {
      check(AREA, id, 'GET', appCheckUrl, `${label} → 401, worded`, false, `request failed: ${r.error}`);
      continue;
    }
    const body = JSON.stringify(r.json ?? r.text ?? '');
    check(
      AREA,
      id,
      'GET',
      appCheckUrl,
      `${label} → 401 { error: "unrecognised_app_token", detail: <worded> }, naming no app and no secret`,
      r.status === 401 &&
        r.json?.error === 'unrecognised_app_token' &&
        typeof r.json?.detail === 'string' &&
        r.json.detail.length > 0 &&
        // ⚠️ A refusal must not become a LISTING of what is configured. It
        // names no app and no secret name — an anonymous caller learns only
        // that the value it presented is not one of them.
        r.json?.app === undefined &&
        r.json?.ok === undefined &&
        !body.includes('ESTATE_APP_TOKEN_LIBRARY2') &&
        !body.includes('ESTATE_APP_TOKEN_AUDIOBOOK'),
      `status=${r.status} body=${body.slice(0, 240)}`,
    );
  }

  // --- GET /api/estate/catalogs — THE CATALOG REGISTRY (0020, 2026-09-05) --
  //
  // 🔴 THE REGISTRY'S CONTENTS ARE PUBLIC — but through the INDEX Worker
  // (index.heygabi.ai/api/catalogs), which caches, and which is the one place
  // that decides what an anonymous caller versus a member sees. THIS door is
  // the machine read behind it, on the existing `identifyApp` app-token check,
  // and it must stay shut to a caller with no token. A regression to 200 here
  // would not leak anything the index Worker does not already publish — but it
  // would make a SECOND public copy of the same fact, which is exactly the
  // drift (seven disagreeing label maps) the registry exists to end.
  const registryUrl = `${AUTH_ORIGIN}/api/estate/catalogs`;
  for (const [id, label, init] of [
    ['A42', 'no bearer', {}],
    ['A43', 'a garbage bearer', { headers: { Authorization: GARBAGE_BEARER } }],
  ]) {
    const r = await get(registryUrl, init);
    if (!r.ok) {
      check(AREA, id, 'GET', registryUrl, `${label} → 401, worded, and no catalog listing`, false, `request failed: ${r.error}`);
      continue;
    }
    const body = JSON.stringify(r.json ?? r.text ?? '');
    check(
      AREA,
      id,
      'GET',
      registryUrl,
      `${label} → 401 { error: "unauthorized", detail: <worded> } and NO catalogs array`,
      r.status === 401 &&
        r.json?.error === 'unauthorized' &&
        typeof r.json?.detail === 'string' &&
        r.json.detail.length > 0 &&
        // ⚠️ NOT ONE ROW OF THE REGISTRY on a refusal — this door is not a
        // second public copy, and the refusal points at the one that is.
        r.json?.catalogs === undefined,
      `status=${r.status} body=${body.slice(0, 240)}`,
    );
  }

  // ⚠️ NO CORS on the registry door, deliberately — nothing in a browser calls
  // it, and a mount here would be that second browser-reachable copy. Same
  // assertion shape as the index Worker's /api/machine check (I11), and the
  // same regression it guards against: a well-meaning "add CORS to the new
  // route" edit.
  const registryApex = await options(registryUrl, {
    headers: { Origin: APEX_ORIGIN, 'Access-Control-Request-Method': 'GET' },
  });
  if (!registryApex.ok) {
    check(AREA, 'A44', 'OPTIONS', registryUrl, `no access-control-allow-origin, even for ${APEX_ORIGIN}`, false, `request failed: ${registryApex.error}`);
  } else {
    const acao = header(registryApex, 'access-control-allow-origin');
    check(AREA, 'A44', 'OPTIONS', registryUrl, `no access-control-allow-origin, even for ${APEX_ORIGIN} (the public copy is on index.heygabi.ai)`, acao === null, `ACAO=${acao}`);
  }

  // --- SHELF ACCESS External Evaluation (2026-10-15, ROLES.md §3b) ---------
  //
  // Cloudflare Access calls these, never a browser: the keys route is PUBLIC
  // by design (it serves a public key), and evaluate's auth is the Access
  // JWT's signature. So the probes ask: does keys serve ONLY public material,
  // and is evaluate free of CORS? (Its token refusal is NOT probed — see below.)
  // Runbook: docs/access/shelf-access-eval.md.
  const evalKeysUrl = `${AUTH_ORIGIN}/api/access/shelf/keys`;
  const ek = await get(evalKeysUrl);
  if (!ek.ok) {
    check(AREA, 'A45', 'GET', evalKeysUrl, 'JWKS with one RS256 public key, kid set, NO private fields', false, `request failed: ${ek.error}`);
  } else {
    const k = Array.isArray(ek.json?.keys) ? ek.json.keys[0] : undefined;
    check(
      AREA,
      'A45',
      'GET',
      evalKeysUrl,
      'JWKS with one RS256 public key, kid set, NO private fields',
      ek.status === 200 &&
        ek.json.keys.length >= 1 &&
        k?.kty === 'RSA' &&
        k?.alg === 'RS256' &&
        typeof k?.kid === 'string' &&
        typeof k?.n === 'string' &&
        ['d', 'p', 'q', 'dp', 'dq', 'qi'].every((f) => k[f] === undefined),
      `status=${ek.status} kid=${k?.kid} fields=${k ? Object.keys(k).sort().join(',') : 'none'}`,
    );
  }

  // ⚠️ NO POST PROBE OF evaluate, ON PURPOSE. Every evaluate call — even a
  // garbage token — writes a DENY row to the estate-auth/shelf-eval ring, and
  // this suite runs hourly on a cron: 24 noise rows a day would evict the real
  // login decisions the shadow phase is read from. The garbage-token refusal
  // is covered by test/access-eval.test.ts and was curl-verified at deploy.
  const evalUrl = `${AUTH_ORIGIN}/api/access/shelf/evaluate`;
  const evApex = await options(evalUrl, {
    headers: { Origin: APEX_ORIGIN, 'Access-Control-Request-Method': 'POST' },
  });
  if (!evApex.ok) {
    check(AREA, 'A46', 'OPTIONS', evalUrl, `no access-control-allow-origin, even for ${APEX_ORIGIN}`, false, `request failed: ${evApex.error}`);
  } else {
    const acao = header(evApex, 'access-control-allow-origin');
    check(AREA, 'A46', 'OPTIONS', evalUrl, `no access-control-allow-origin, even for ${APEX_ORIGIN} (Cloudflare calls it, not browsers)`, acao === null, `ACAO=${acao}`);
  }

  // --- GET /api/estate/members — THE MEMBER ROSTER (2026-11-22) -----------
  //
  // 🔴 THIS ANSWER CARRIES EMAIL ADDRESSES. It is read by the two library
  // Workers with their own app token (LIBRARY / LIBRARY2 only) and by nothing
  // else. So the probes pin the door SHUT to a tokenless and a garbage-bearer
  // caller — with no `members` array on the refusal — and its CORS ABSENT.
  // ⚠️ If both library secrets were ever unset on estate-auth, A47/A48 would
  // read 503 `app_tokens_unset` instead of 401; that is a real finding (the
  // libraries could not lend), not a flaky probe.
  const membersUrl = `${AUTH_ORIGIN}/api/estate/members`;
  for (const [id, label, init] of [
    ['A47', 'no bearer', {}],
    ['A48', 'a garbage bearer', { headers: { Authorization: GARBAGE_BEARER } }],
  ]) {
    const r = await get(membersUrl, init);
    if (!r.ok) {
      check(AREA, id, 'GET', membersUrl, `${label} → 401, worded, and no members array`, false, `request failed: ${r.error}`);
      continue;
    }
    const body = JSON.stringify(r.json ?? r.text ?? '');
    check(
      AREA,
      id,
      'GET',
      membersUrl,
      `${label} → 401 { error: "unauthorized", detail: <worded> } and NO members array`,
      r.status === 401 &&
        r.json?.error === 'unauthorized' &&
        typeof r.json?.detail === 'string' &&
        r.json.detail.length > 0 &&
        r.json?.members === undefined &&
        // Not one address on a refusal.
        !body.includes('@'),
      `status=${r.status} body=${body.slice(0, 240)}`,
    );
  }

  const membersApex = await options(membersUrl, {
    headers: { Origin: APEX_ORIGIN, 'Access-Control-Request-Method': 'GET' },
  });
  if (!membersApex.ok) {
    check(AREA, 'A49', 'OPTIONS', membersUrl, `no access-control-allow-origin, even for ${APEX_ORIGIN}`, false, `request failed: ${membersApex.error}`);
  } else {
    const acao = header(membersApex, 'access-control-allow-origin');
    check(AREA, 'A49', 'OPTIONS', membersUrl, `no access-control-allow-origin, even for ${APEX_ORIGIN} (server-to-server; it carries email)`, acao === null, `ACAO=${acao}`);
  }

  // --- GET /api/machine/drive-directory — EVERY MEMBER'S ADDRESS (2026-12-01) --
  //
  // The pipeline's Drive check reads it with its own machine key. The probes pin
  // it SHUT, and its CORS ABSENT. 503 `drive_directory_key_unminted` is as good as
  // 401: it is the answer while no key exists (before the first, after a revoke).
  const directoryUrl = `${AUTH_ORIGIN}/api/machine/drive-directory`;
  for (const [id, label, init] of [
    ['A50', 'no bearer', {}],
    ['A51', 'a garbage bearer', { headers: { Authorization: GARBAGE_BEARER } }],
  ]) {
    const r = await get(directoryUrl, init);
    const body = JSON.stringify(r.json ?? r.text ?? '');
    check(
      AREA,
      id,
      'GET',
      directoryUrl,
      `${label} → 401, or 503 while no key exists; worded, and not one address`,
      r.ok &&
        (r.status === 401 || (r.status === 503 && r.json?.error === 'drive_directory_key_unminted')) &&
        typeof r.json?.detail === 'string' &&
        r.json?.users === undefined &&
        !body.includes('@'),
      r.ok ? `status=${r.status} error=${r.json?.error}` : `request failed: ${r.error}`,
    );
  }
  const directoryApex = await options(directoryUrl, {
    headers: { Origin: APEX_ORIGIN, 'Access-Control-Request-Method': 'GET' },
  });
  check(
    AREA,
    'A52',
    'OPTIONS',
    directoryUrl,
    `no access-control-allow-origin, even for ${APEX_ORIGIN} (machine only; it carries email)`,
    directoryApex.ok && header(directoryApex, 'access-control-allow-origin') === null,
    directoryApex.ok ? `ACAO=${header(directoryApex, 'access-control-allow-origin')}` : `request failed: ${directoryApex.error}`,
  );
}
