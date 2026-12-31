/**
 * series-pending.js — the confirm queue's ROW, and the decision it can take.
 *
 * ⚠️ WHY THIS IS A MODULE AND NOT MORE OF `series/series.js`. The convention
 * that file states is "one page, one script" — and it holds, for RENDERING a
 * page. This is not that: it is the shape of a WRITE to a persisted key
 * (`series_alias`, `entry.series_slug`, `series_pending.resolved_as`), taken
 * once and kept so the decision is never re-asked. `series.js` cannot be
 * imported in Node — it does top-level `getElementById` and pulls the Firebase
 * SDK off a CDN through `estate-auth.js` — so anything left inside it can only
 * ever be checked by reading the source. The request shape of a merge is not a
 * thing to check by reading.
 *
 * So the rule this file draws: the DECISION lives here and is exercised; the
 * page keeps the wiring (which element, which token, which fetch).
 *
 * ⚠️ IT IMPORTS ONLY `twoTap`, the estate's one two-tap confirmation. Every
 * collaborator arrives as an argument — `sourceLabel`, and a `resolve` that
 * performs the POST — so a test drives the real module with a stub DOM and a
 * stub fetch rather than a copy of it.
 *
 * ⚠️ AND IT NEVER DECIDES WHO MAY ACT. `GET /api/series` omits the queue's
 * fields entirely for non-approvers and `GET /api/series/pending` is behind
 * `requireOwnerStanding()`, so reaching a row at all IS the standing. What this
 * file owns is the other half of the same promise: when the Worker refuses, the
 * refusal is shown in words, and a PERMISSION refusal is never dressed as an
 * outage (or the reverse — that is how people go asking for access they have).
 *
 * The endpoint (`apps/index-worker/src/series-route.ts`):
 *
 *   POST /api/series/pending/<candidate_fold>   URL-encoded; spaces are real
 *   {"action":"merge","into":"<the slug that SURVIVES>"}   — `into` must be one
 *                                                            of the row's two
 *   {"action":"separate"}                                  — they stay two
 */

import { twoTap } from './estate-controls.js';

/** The known path, used when the API hands back one that is not a plain API path. */
export const PENDING_PATH_FALLBACK = '/api/series/pending';

/**
 * ⚠️ A URL out of a response is a place a bearer token could be sent somewhere
 * it should not go, so only a same-origin absolute path under /api/ is taken;
 * anything else falls back to the known path rather than being fetched.
 */
export function safePendingPath(url) {
  return typeof url === 'string' && /^\/api\/[A-Za-z0-9/_-]*$/.test(url) ? url : PENDING_PATH_FALLBACK;
}

/**
 * The fold is the key and it CONTAINS SPACES ("good girl s guide to murder 2"),
 * so it is encoded rather than interpolated. Getting this wrong is a 404 that
 * reads like a missing row.
 */
export function resolvePathFor(basePath, fold) {
  return `${safePendingPath(basePath)}/${encodeURIComponent(String(fold))}`;
}

/** The merge body. `into` is the slug that SURVIVES; the other one is absorbed. */
export function mergeBody(intoSlug) {
  return { action: 'merge', into: String(intoSlug) };
}

/** The other legitimate answer, and equally sticky: the two are genuinely different. */
export function separateBody() {
  return { action: 'separate' };
}

/**
 * The two sides of a near miss, in the order a reader should weigh them:
 * the CLOSEST (the series that already existed) first, then the candidate that
 * nearly matched it. `entries` is how many rows each slug actually holds —
 * added to the API for this control, because "3 entries vs 0" is the whole
 * evidence for which spelling should survive, and a button that asks for a
 * decision without showing it is asking somebody to guess.
 */
export function candidatesFor(row) {
  const out = [];
  if (row && row.closest_slug) {
    out.push({
      slug: row.closest_slug,
      display: row.closest_display || row.closest_slug,
      entries: countOrNull(row.closest_entries),
      side: 'closest',
    });
  }
  if (row && row.candidate_slug) {
    out.push({
      slug: row.candidate_slug,
      display: row.candidate_display || row.candidate_slug,
      entries: countOrNull(row.candidate_entries),
      side: 'candidate',
    });
  }
  return out;
}

function countOrNull(n) {
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/**
 * The card's own count sentence, recomputed after every resolve so the header
 * decrements instead of standing at the number the page loaded with.
 */
export function queueSentence(open) {
  const n = Number(open) || 0;
  if (n <= 0) return 'Nothing waiting.';
  return `${n} name ${n === 1 ? 'match' : 'matches'} to decide`;
}

/** Shown when the queue read itself is refused for standing. Never a bare 403. */
export const NOT_APPROVER_NOTE = 'Only Skylar can merge series.';

/**
 * A refusal, in words, with OUTAGE and PERMISSION kept apart.
 *
 * ⚠️ That separation is the point of the function. Labelling an outage a
 * permission problem sends somebody asking for access they already hold;
 * labelling a permission problem an outage sends them to retry forever.
 * `transport` is set by the caller when the fetch itself never landed — no
 * status, no body, so nothing about standing was learned.
 */
export function resolveFailureNote({ transport, code } = {}) {
  if (transport) return 'Could not connect. Nothing changed.';
  switch (code) {
    case 'approver_only':
      return 'Nothing changed. Only Skylar can merge.';
    case 'already_resolved':
    case 'unknown_pending':
      return 'Already decided. Reload.';
    case 'invalid_target':
    case 'unknown_series':
      return 'Nothing changed. Reload.';
    case 'unauthenticated':
      return 'Nothing changed. Sign in again.';
    case 'estate_unreachable':
      return 'Could not check your access. Nothing changed.';
    default:
      return 'Nothing changed. Try again shortly.';
  }
}

/** The sentence shown in place of a resolved row, so a click is never silent. */
export function resolvedNote(data) {
  if (data && data.resolved_as === 'separate') return 'Kept apart.';
  const kept = (data && data.surviving_display) || (data && data.surviving_slug);
  return kept ? `Merged into “${kept}”.` : 'Merged.';
}

/**
 * One queue row, with its decision.
 *
 * `opts.resolve(fold, body)` performs the POST and answers the page's own
 * `callIndex` shape: `{ data }` on success, `{ error }` when the fetch never
 * landed, `{ status, code }` when the Worker refused. `opts.onResolved(row)`
 * is called once, after a successful decision, so the card can decrement.
 */
export function pendingCard(row, opts = {}) {
  const doc = opts.document || globalThis.document;
  const sourceLabel = opts.sourceLabel || ((s) => String(s));
  const wrap = doc.createElement('div');
  wrap.className = 'ser-pending-row';

  const pair = doc.createElement('p');
  pair.className = 'ser-pending-pair';
  pair.textContent = `“${row.candidate_display}” and “${row.closest_display}”`;
  wrap.appendChild(pair);

  // ⚠️ sample_titles is `{ source, title }[]` on the wire (series.ts NewPending),
  //    NOT an array of strings — a plain join would print "[object Object]".
  const samples = (Array.isArray(row.sample_titles) ? row.sample_titles : [])
    .map((s) => (s && typeof s === 'object' ? s.title : s))
    .filter(Boolean)
    .slice(0, 3);
  const sources = (Array.isArray(row.sources) ? row.sources : []).filter(Boolean);
  const bits = [];
  if (sources.length) bits.push(joinWords(sources.map((s) => sourceLabel(s))));
  if (samples.length) bits.push(samples.join(', '));
  if (bits.length) wrap.appendChild(note(doc, bits.join(' · '), 'ser-pending-meta'));

  const status = note(doc, '', 'ser-pending-meta');
  status.setAttribute('role', 'status');
  status.hidden = true;

  const actions = doc.createElement('p');
  actions.className = 'ser-pending-actions';
  const buttons = [];
  const disarms = [];

  for (const cand of candidatesFor(row)) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'find-linkbtn ser-pending-keep';
    btn.dataset.slug = cand.slug;
    btn.textContent =
      cand.entries === null
        ? `Keep “${cand.display}”`
        : `Keep “${cand.display}” (${cand.entries === 1 ? '1 entry' : `${cand.entries} entries`})`;
    // ⚠️ The label names the SURVIVOR, never "merge left"/"merge right": the
    // API's own `into` is the surviving slug, so the words and the wire agree.
    btn.setAttribute(
      'aria-label',
      `Keep “${cand.display}” and fold the other spelling into it`,
    );
    // Owner, 2026-12-31: a merge cannot be undone, so it takes a second tap.
    // Arming one relaxes the other: two armed buttons would read the same.
    disarms.push(
      twoTap(btn, {
        armedLabel: 'Merge? Can’t be undone.',
        armedClass: `${btn.className} armed`,
        armedAria: `Merge into “${cand.display}”? Can’t be undone.`,
        onArm: () => disarms.forEach((d) => d()),
        onConfirm: () => act(mergeBody(cand.slug)),
      }),
    );
    buttons.push(btn);
    actions.appendChild(btn);
  }

  const sep = doc.createElement('button');
  sep.type = 'button';
  sep.className = 'find-linkbtn ser-pending-separate';
  sep.textContent = 'Keep both';
  sep.setAttribute('aria-label', 'Keep both spellings — they are genuinely different series');
  sep.addEventListener('click', () => {
    disarms.forEach((d) => d());
    return act(separateBody());
  });
  buttons.push(sep);
  actions.appendChild(sep);

  wrap.appendChild(actions);
  wrap.appendChild(status);

  let inFlight = false;

  async function act(body) {
    if (inFlight) return;
    inFlight = true;
    for (const b of buttons) b.disabled = true;
    status.hidden = false;
    status.textContent = body.action === 'separate' ? 'Saving…' : 'Merging…';

    let r;
    try {
      r = await opts.resolve(row.candidate_fold, body);
    } catch (e) {
      // A resolve() that THROWS is this page's own bug, not a refusal — but the
      // person still gets words, and the row still stands.
      r = { error: 'transport' };
    }

    if (r && r.data) {
      // ⚠️ The row goes ONLY on a success answer. "Optimistic" here means the
      // page does not re-fetch the queue to believe the Worker — it does not
      // mean removing a row before the write landed, which would show a queue
      // that is shorter than it is.
      inFlight = false;
      const sentence = resolvedNote(r.data);
      wrap.remove();
      if (typeof opts.onResolved === 'function') opts.onResolved(row, r.data, sentence);
      return;
    }

    inFlight = false;
    for (const b of buttons) b.disabled = false;
    status.textContent = r && r.error
      ? resolveFailureNote({ transport: true })
      : resolveFailureNote({ code: r && r.code });
  }

  return wrap;
}

function note(doc, text, className) {
  const p = doc.createElement('p');
  p.className = className || 'ser-note';
  p.textContent = text;
  return p;
}

function joinWords(parts) {
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
