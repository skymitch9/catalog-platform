/**
 * apex-series-resolve.test.mjs — the /series confirm-queue card's RESOLVE
 * control, exercised against the real module.
 *
 * ⚠️ WHY THIS FILE IS BEHAVIOURAL WHERE `apex-registry-consumers.test.mjs` IS
 * SOURCE-LEVEL. That file checks WIRING inside `series/series.js`, which cannot
 * be imported in Node (top-level getElementById; `estate-auth.js` pulls the
 * Firebase SDK off a CDN). This one imports
 * `assets/series-pending.js` — which exists precisely so the DECISION is not
 * stuck inside a file that can only be read. What is under test is a write to a
 * persisted key: `series_alias`, every `entry.series_slug` under the absorbed
 * spelling, and a `series_pending` row the queue is built never to re-ask.
 *
 * 🔴 A green run says the module's LOGIC is right — the request shape, which
 * slug survives, what a person is told when it fails. It says nothing about
 * what anybody SEES. Nobody has pressed the button signed in; that is the
 * owner's step and it is named as such in `docs/TODO.md`.
 *
 * The six real rows this was built for are listed in the library repo's
 * `docs/TODO.md` (agent W6-LIBDATA), and one of them — `skyward` — is the
 * fixture in "the candidate side can be the survivor" below, because it is the
 * case a merge-into-the-closest-only control would get WRONG.
 */

import { strict as assert } from 'node:assert';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { installStubDom } from './helpers/stub-dom.mjs';

import {
  NOT_APPROVER_NOTE,
  PENDING_PATH_FALLBACK,
  candidatesFor,
  mergeBody,
  pendingCard,
  queueSentence,
  resolveFailureNote,
  resolvePathFor,
  resolvedNote,
  safePendingPath,
  separateBody,
} from '../../sites/heygabi-home/public/assets/series-pending.js';

/** A queue row shaped like `GET /api/series/pending` answers one. */
function row(over = {}) {
  return {
    candidate_fold: 'good girl s guide to murder 2',
    candidate_display: 'A Good Girl’s Guide to Murder 2',
    candidate_slug: 'good-girl-s-guide-to-murder-2',
    closest_slug: 'good-girl-s-guide-to-murder',
    closest_display: 'A Good Girl’s Guide to Murder',
    near_key: 'good girl s guide to murder',
    candidate_entries: 0,
    closest_entries: 3,
    sample_titles: [{ source: 'library2', title: 'Good Girl, Bad Blood' }],
    sources: ['library2'],
    created_at: '2026-09-01T00:00:00.000Z',
    resolved_at: null,
    ...over,
  };
}

let dom;
beforeEach(() => {
  dom = installStubDom();
});
afterEach(() => {
  dom.restore();
});

/** Both taps on a merge button. */
async function merge(el, label) {
  const b = el.button(label);
  b.click();
  await b.click();
}

/** Build a card with a recording resolve(), and hand back both. */
function card(over = {}, answer = { data: { resolved_as: 'merged', rows_repointed: 3, surviving_display: 'A Good Girl’s Guide to Murder' } }) {
  const calls = [];
  const resolved = [];
  const el = pendingCard(row(over), {
    sourceLabel: (s) => (s === 'library2' ? 'Samantha’s library' : s),
    resolve: async (fold, body) => {
      calls.push({ fold, body });
      return typeof answer === 'function' ? answer({ fold, body }) : answer;
    },
    onResolved: (r, data, sentence) => resolved.push({ r, data, sentence }),
  });
  dom.body.appendChild(el);
  return { el, calls, resolved };
}

// ---------------------------------------------------------------------------
// 1. The request shape — what actually reaches the Worker.
// ---------------------------------------------------------------------------

describe('the request shape', () => {
  it('a fold with SPACES is encoded, not interpolated — the six real keys all have them', () => {
    assert.equal(
      resolvePathFor(PENDING_PATH_FALLBACK, 'good girl s guide to murder 2'),
      '/api/series/pending/good%20girl%20s%20guide%20to%20murder%202',
    );
  });

  it('a path handed back by the API that is NOT a plain /api/ path is refused', () => {
    // A URL out of a response is a place a bearer token could be sent somewhere
    // it should not go.
    assert.equal(safePendingPath('https://evil.example/api/series/pending'), PENDING_PATH_FALLBACK);
    assert.equal(safePendingPath('//evil.example/x'), PENDING_PATH_FALLBACK);
    assert.equal(safePendingPath(null), PENDING_PATH_FALLBACK);
    assert.equal(safePendingPath('/api/series/pending'), '/api/series/pending');
  });

  it('🔴 one tap sends nothing, two taps merge (a merge has no undo)', async () => {
    const { el, calls } = card();
    const keep = el.button('Keep “A Good Girl’s Guide to Murder” (3 entries)');
    keep.click();
    assert.equal(calls.length, 0);
    assert.equal(keep.textContent, 'Merge? Can’t be undone.');
    assert.match(keep.getAttribute('aria-label'), /Can’t be undone/, 'a screen reader hears the same question');
    await keep.click();
    assert.equal(calls.length, 1);
  });

  it('arming the other name relaxes the first, so only one button ever asks', () => {
    const { el, calls } = card();
    const [a, b] = el.byClass('ser-pending-keep');
    a.click();
    b.click();
    assert.ok(a.textContent.startsWith('Keep “'), a.textContent);
    assert.equal(b.textContent, 'Merge? Can’t be undone.');
    assert.equal(calls.length, 0);
    a.click(); // and a tap on the relaxed one arms it again, it does not merge
    assert.equal(calls.length, 0);
    el.button('Keep both').click(); // stand down, so no timer outlives the test
  });

  it('“Keep this name” POSTs merge with THAT name’s slug as `into`', async () => {
    const { el, calls } = card();
    await merge(el, 'Keep “A Good Girl’s Guide to Murder” (3 entries)');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].fold, 'good girl s guide to murder 2');
    assert.deepEqual(calls[0].body, { action: 'merge', into: 'good-girl-s-guide-to-murder' });
  });

  it('🔴 the CANDIDATE side can be the survivor — the case a one-way control gets wrong', async () => {
    // `skyward`: the plain form wins and it is the CANDIDATE, not the closest.
    // A control that could only merge into `closest_slug` would silently make
    // the opposite decision here, and the queue never asks twice.
    const { el, calls } = card({
      candidate_fold: 'skyward',
      candidate_display: 'Skyward',
      candidate_slug: 'skyward',
      candidate_entries: 4,
      closest_slug: 'skyward-series',
      closest_display: 'The Skyward Series',
      closest_entries: 0,
      sources: ['library'],
    });
    await merge(el, 'Keep “Skyward” (4 entries)');
    assert.deepEqual(calls[0].body, { action: 'merge', into: 'skyward' });
  });

  it('“Keep both” POSTs separate and names no slug at all', async () => {
    const { el, calls } = card({}, { data: { resolved_as: 'separate', detail: 'they stay two series.' } });
    await el.button('Keep both').click();
    assert.deepEqual(calls[0].body, { action: 'separate' });
    assert.equal('into' in calls[0].body, false, 'separate takes no target — sending one would invent a decision');
  });

  it('the two body builders are the only shapes the route accepts', () => {
    assert.deepEqual(mergeBody('a-slug'), { action: 'merge', into: 'a-slug' });
    assert.deepEqual(separateBody(), { action: 'separate' });
  });
});

// ---------------------------------------------------------------------------
// 2. The render — the evidence beside the choice.
// ---------------------------------------------------------------------------

describe('the render', () => {
  it('both candidates get a control, CLOSEST first, each naming its own survivor', () => {
    const { el } = card();
    const keeps = el.byClass('ser-pending-keep');
    assert.equal(keeps.length, 2);
    assert.deepEqual(keeps.map((b) => b.dataset.slug), [
      'good-girl-s-guide-to-murder',
      'good-girl-s-guide-to-murder-2',
    ]);
  });

  it('🔴 the entry counts are ON the buttons — the evidence for the choice, not a separate line', () => {
    const { el } = card();
    const labels = el.byClass('ser-pending-keep').map((b) => b.textContent);
    assert.ok(labels[0].includes('(3 entries)'), labels[0]);
    assert.ok(labels[1].includes('(0 entries)'), labels[1]);
  });

  it('one entry is “1 entry”, not “1 entries”', () => {
    const { el } = card({ closest_entries: 1 });
    assert.ok(el.byClass('ser-pending-keep')[0].textContent.includes('(1 entry)'));
  });

  it('a row with NO counts still renders buttons — an older Worker must not produce a dead card', () => {
    const { el } = card({ candidate_entries: undefined, closest_entries: undefined });
    const labels = el.byClass('ser-pending-keep').map((b) => b.textContent);
    assert.deepEqual(labels, ['Keep “A Good Girl’s Guide to Murder”', 'Keep “A Good Girl’s Guide to Murder 2”']);
    assert.ok(!labels.join('').includes('undefined'));
    assert.ok(!labels.join('').includes('NaN'));
  });

  it('candidatesFor puts the closest first and keeps 0 as a number, not a blank', () => {
    const c = candidatesFor(row());
    assert.deepEqual(c.map((x) => x.side), ['closest', 'candidate']);
    assert.equal(c[1].entries, 0);
    assert.equal(candidatesFor(row({ closest_entries: 'three' }))[0].entries, null);
  });

  it('sample titles are objects on the wire — a plain join would print [object Object]', () => {
    const { el } = card();
    const meta = el.byClass('ser-pending-meta')[0].textContent;
    assert.ok(meta.includes('Good Girl, Bad Blood'), meta);
    assert.ok(!meta.includes('[object'), meta);
    assert.ok(meta.includes('Samantha’s library'), 'the source is named through the registry, never as a database id');
  });

  it('no button reads “merge left” or otherwise hides which name survives', () => {
    const { el } = card();
    for (const b of el.byTag('button')) {
      assert.ok(!/left|right|first|second/i.test(b.textContent), b.textContent);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Success — the row goes, the count comes down.
// ---------------------------------------------------------------------------

describe('a decision that lands', () => {
  it('removes the row and reports what actually moved', async () => {
    const { el, resolved } = card();
    assert.equal(el.parentElement, dom.body);
    await merge(el, 'Keep “A Good Girl’s Guide to Murder” (3 entries)');
    assert.equal(el.parentElement, null, 'the resolved row leaves the queue');
    assert.equal(resolved.length, 1);
    assert.equal(resolved[0].sentence, 'Merged into “A Good Girl’s Guide to Murder”.');
  });

  it('🔴 the row is removed only AFTER the write landed, never before', async () => {
    let seen = null;
    const { el } = card({}, async () => {
      seen = el.parentElement; // observed mid-flight
      return { data: { resolved_as: 'merged', rows_repointed: 3 } };
    });
    await merge(el, 'Keep “A Good Girl’s Guide to Murder” (3 entries)');
    assert.equal(seen, dom.body, 'a queue shown shorter than it is would be a lie, not optimism');
    assert.equal(el.parentElement, null);
  });

  it('separate never reads as a merge', () => {
    assert.equal(resolvedNote({ resolved_as: 'separate' }), 'Kept apart.');
  });

  it('the card’s count sentence decrements, and says the queue is empty at zero', () => {
    assert.equal(queueSentence(6), '6 name matches to decide');
    assert.equal(queueSentence(1), '1 name match to decide');
    assert.equal(queueSentence(0), 'Nothing waiting.');
  });
});

// ---------------------------------------------------------------------------
// 4. Failure — outage and permission kept apart, and never a bare status.
// ---------------------------------------------------------------------------

describe('a decision that is refused', () => {
  it('🔴 an OUTAGE is not dressed as a permissions problem', async () => {
    const { el } = card({}, { error: 'The index did not answer (network). Try again shortly.' });
    await merge(el, 'Keep “A Good Girl’s Guide to Murder” (3 entries)');
    const said = el.byClass('ser-pending-meta').map((p) => p.textContent).join(' ');
    assert.ok(said.includes('Could not connect. Nothing changed.'), said);
    assert.ok(!/Skylar|access|sign in/i.test(said), 'mislabelling an outage sends people asking for access they already have');
  });

  it('🔴 a PERMISSION refusal names the standing it needs, and never as an outage', () => {
    const s = resolveFailureNote({ status: 403, code: 'approver_only' });
    assert.ok(s.includes('Only Skylar can merge'), s);
    assert.ok(!/try again|connect/i.test(s), 'retrying will never fix standing');
  });

  it('a 409 already_resolved tells the person somebody else decided it', () => {
    const s = resolveFailureNote({ status: 409, code: 'already_resolved' });
    assert.equal(s, 'Already decided. Reload.');
  });

  it('🔴 no refusal shows a status or a code, and every one says what happened', () => {
    for (const c of ['approver_only', 'already_resolved', 'unknown_pending', 'invalid_target', 'unknown_series', 'unauthenticated', 'estate_unreachable', null, 'something_new']) {
      const s = resolveFailureNote({ status: 500, code: c });
      assert.ok(s.endsWith('.') && s.split(' ').length >= 3, `${c}: not a sentence: ${s}`);
      assert.ok(!/\d|_/.test(s), `${c}: a status or a code reached a person: ${s}`);
      assert.match(s, /Nothing changed|Already decided/, `${c}: does not say whether anything was written`);
    }
  });

  it('🔴 an unreachable directory is neither a refusal nor a lost connection', () => {
    assert.equal(resolveFailureNote({ code: 'estate_unreachable' }), 'Could not check your access. Nothing changed.');
  });

  it('the row STAYS and the buttons come back, so a refusal is retryable', async () => {
    const { el, resolved } = card({}, { status: 503, code: 'estate_unreachable' });
    await merge(el, 'Keep “A Good Girl’s Guide to Murder” (3 entries)');
    assert.equal(el.parentElement, dom.body, 'a refused decision must not remove the row');
    assert.equal(resolved.length, 0, 'and must not decrement the count');
    assert.deepEqual(el.byTag('button').map((b) => b.disabled), [false, false, false]);
  });

  it('a resolve() that THROWS is still words, and is called an outage', async () => {
    const { el } = card({}, () => {
      throw new Error('boom');
    });
    await el.button('Keep both').click();
    const said = el.byClass('ser-pending-meta').map((p) => p.textContent).join(' ');
    assert.ok(said.includes('Could not connect'), said);
    assert.ok(!said.includes('boom'), 'an exception message is not a sentence for a person');
  });

  it('a second click while one is in flight does not double-POST an irreversible write', async () => {
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const { el, calls } = card({}, async () => {
      await gate;
      return { data: { resolved_as: 'merged', rows_repointed: 3 } };
    });
    const keep = el.button('Keep “A Good Girl’s Guide to Murder” (3 entries)');
    keep.click();
    const first = keep.click();
    el.button('Keep both').click();
    release();
    await first;
    assert.equal(calls.length, 1, 'two POSTs would take two decisions on one row');
  });

  it('the non-approver line says who can act', () => {
    assert.equal(NOT_APPROVER_NOTE, 'Only Skylar can merge series.');
  });
});
