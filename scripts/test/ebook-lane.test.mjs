/**
 * ebook-lane.test.mjs — the /status ebook row's verdict, pinned.
 *
 * ⚠️ THIS FILE EXISTS BECAUSE THE ROW WAS WRONG THREE TIMES AND SHIPPED EACH
 * TIME. Every previous fix was reasoned about in a comment and verified by
 * looking at the page later; the owner reported the same false amber on
 * 2026-08-16 (twice) and again on 2026-08-18. The rule this pins is his,
 * verbatim (docs/TODO.md, "Status-page expansion" item 0):
 *
 *   "A completed run with zero changes needed is GREEN. Yellow/amber is
 *    reserved for a run that TRIED to apply a change and could not (or partial
 *    failure); red for a failed run. No change is not a bug unless a change was
 *    trying to come through."
 *
 * ⚠️ THE FIXTURES ARE NOT INVENTED. They are the LIVE payload measured on
 * 2026-08-18: run 20260818T150021 out of pipeline_status/current, and the
 * heartbeat audiobooks.heygabi.ai was actually serving that minute.
 *
 * ⚠️ AND THAT PAYLOAD IS AMBER, ON PURPOSE. The first pass of this fix read the
 * identical counts (168 built, 168 published) as "nothing changed, so green".
 * It was the wrong lesson: the pipeline had gated its publish steps on
 * `uploaded_count > 0` and was silently skipping them, so the row had found a
 * REAL defect (since fixed at source). Since the 2026-12-31 text cut the row
 * says one short line; what these tests hold is the colour, and that two
 * verdicts needing different actions never print the same words.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EBOOK_PRODUCING_TRIGGERS,
  ebookLaneVerdict,
  ebookRunKind,
} from '../../sites/heygabi-home/public/status/lib/ebook-lane.js';
import { formatAge } from '../../sites/heygabi-home/public/status/lib/core.js';

const NOW = Date.parse('2026-08-18T19:52:48Z');

/** Measured off https://audiobooks.heygabi.ai/dev/ebooks_status.json, 2026-08-18. */
const LIVE_HEARTBEAT = {
  generated_at: '2026-08-17T16:21:03.871226Z',
  count: 168,
  needs_human_cover_count: 0,
  note: 'freshness only — the shelf itself is gated',
};

/** Measured off pipeline_status/current the same minute — a QUIET run: trigger
 *  `scheduled`, every step `done`, `uploaded: 0`, and an ebook count that
 *  matches the published heartbeat exactly. Nothing changed and nothing failed. */
const LIVE_QUIET_RUN = {
  trigger: 'scheduled',
  state: 'success',
  startedAt: '2026-08-18T15:00:21.957279+00:00',
  finishedAt: '2026-08-18T15:01:39.990757+00:00',
  steps: [
    { key: 'audit', state: 'done', detail: '' },
    { key: 'sort', state: 'done', detail: '0 sorted, 0 companions filed' },
    { key: 'detect', state: 'done', detail: '12 to upload' },
    { key: 'folders', state: 'done', detail: '412 folders' },
    { key: 'upload', state: 'done', detail: '0 uploaded, 0 already there, 12 misplaced, 0 failed' },
    { key: 'catalog', state: 'done', detail: '' },
    { key: 'publish', state: 'done', detail: 'index 1246 rows (1078 audiobook + 168 ebook)' },
  ],
  summary: {
    ebookManifestAt: '2026-08-18T15:00:53.106407Z',
    ebookCount: 168,
    uploaded: 0,
    toUpload: 12,
    misplaced: 12,
    failed: 0,
  },
};

const verdict = (over = {}) =>
  ebookLaneVerdict({
    heartbeat: LIVE_HEARTBEAT,
    pipeStatus: LIVE_QUIET_RUN,
    now: NOW,
    formatAge,
    ...over,
  });

// ---------------------------------------------------------------------------
// The owner's rule
// ---------------------------------------------------------------------------

test('⚠️ THE READING THAT FOUND A REAL PIPELINE DEFECT stays AMBER', () => {
  // The live payload of 2026-08-18. The counts are identical (168 published,
  // 168 built) and it is STILL amber, deliberately: sync_to_drive.py gated its
  // publish steps on `uploaded_count > 0`, so this run built a manifest and
  // silently skipped publishing it. The row was right and the pipeline was
  // wrong. An earlier pass of this fix turned this green on the "nothing
  // changed" reasoning and would have hidden the defect the row had found.
  const v = verdict();
  assert.equal(v.state, 'warn');
  assert.equal(v.detail, 'New list not published');
  assert.equal(v.note, null);
});

test('⚠️ THE OWNER’S RULE: a run that DID publish and changed nothing is GREEN', () => {
  // The state the pipeline now reaches every run since the source fix: the
  // manifest published, and the shelf happened not to change.
  const v = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, generated_at: LIVE_QUIET_RUN.summary.ebookManifestAt },
  });
  assert.equal(v.state, 'ok');
  assert.equal(v.detail, '168 ebooks · up to date');
});

test('a run that published a real change is green', () => {
  const v = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, generated_at: LIVE_QUIET_RUN.summary.ebookManifestAt, count: 170 },
    pipeStatus: { ...LIVE_QUIET_RUN, summary: { ...LIVE_QUIET_RUN.summary, ebookCount: 170, uploaded: 2 } },
  });
  assert.equal(v.state, 'ok');
  assert.equal(v.detail, '170 ebooks · up to date');
});

test('⚠️ when the stamps differ AND the counts differ, the words say readers are missing books', () => {
  const v = verdict({
    pipeStatus: { ...LIVE_QUIET_RUN, summary: { ...LIVE_QUIET_RUN.summary, ebookCount: 170 } },
  });
  assert.equal(v.state, 'warn');
  assert.equal(v.detail, '2 ebooks missing from the site');
});

test('the missing-books wording counts singular/plural, and is never said when the site has MORE', () => {
  const up = verdict({ pipeStatus: { ...LIVE_QUIET_RUN, summary: { ...LIVE_QUIET_RUN.summary, ebookCount: 169 } } });
  assert.equal(up.state, 'warn');
  assert.equal(up.detail, '1 ebook missing from the site');
  // Fewer built than published: nothing is missing, the new list just never landed.
  const down = verdict({ pipeStatus: { ...LIVE_QUIET_RUN, summary: { ...LIVE_QUIET_RUN.summary, ebookCount: 160 } } });
  assert.equal(down.state, 'warn');
  assert.equal(down.detail, 'New list not published');
});

// ---------------------------------------------------------------------------
// Unknowns stay unknown — no colour invented, and never a zero
// ---------------------------------------------------------------------------

test('⚠️ no recorded BUILD TIME on a producing run is GREY, never amber', () => {
  // The pre-2026-08-16 pipeline, or a run that never reached STEP 1b. Without
  // summary.ebookManifestAt there is nothing to compare the published heartbeat
  // against. The OLD code aged the heartbeat against the run's START TIME here
  // and painted amber — a guess dressed as a measurement, and the one false
  // alarm on this lane that was genuinely the page's own fault.
  const { ebookManifestAt, ...noStamp } = LIVE_QUIET_RUN.summary;
  const v = verdict({ pipeStatus: { ...LIVE_QUIET_RUN, summary: noStamp } });
  assert.equal(v.state, 'nodata');
  assert.match(v.detail, /cannot check/);
});

test('⚠️ a missing COUNT does not stop the stamp check — that check stands alone', () => {
  // Losing `ebookCount` costs the sharper wording, not the verdict: whether the
  // built manifest reached the site is answerable from the stamps by
  // themselves, and this row must not go quiet just because one field is gone.
  const { ebookCount, ...noCount } = LIVE_QUIET_RUN.summary;
  const stale = verdict({ pipeStatus: { ...LIVE_QUIET_RUN, summary: noCount } });
  assert.equal(stale.state, 'warn');
  const published = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, generated_at: LIVE_QUIET_RUN.summary.ebookManifestAt },
    pipeStatus: { ...LIVE_QUIET_RUN, summary: noCount },
  });
  assert.equal(published.state, 'ok');
});

test('a run shape that skips the ebook step by design is GREEN', () => {
  const { ebookCount, ebookManifestAt, ...bare } = LIVE_QUIET_RUN.summary;
  const v = verdict({
    pipeStatus: { ...LIVE_QUIET_RUN, trigger: 'manual-rebuild', summary: bare },
  });
  assert.equal(v.state, 'ok');
  assert.match(v.detail, /^168 ebooks · /);
});

test('an unreadable pipeline doc is GREY, not green and not a second red', () => {
  // renderPipelineAudioRow already reports the outage. Two red rows for one
  // dead Firestore reads as two outages; green would assert health this row
  // cannot see.
  const v = verdict({ pipeStatus: null });
  assert.equal(v.state, 'nodata');
  assert.match(v.detail, /cannot compare/);
});

test('a heartbeat with a broken shape is RED — that is a fault in what this row reads', () => {
  assert.equal(verdict({ heartbeat: { count: 168 } }).state, 'danger');
  assert.equal(verdict({ heartbeat: { generated_at: LIVE_HEARTBEAT.generated_at } }).state, 'danger');
  // ⚠️ A count of 0 is a NUMBER and must be JUDGED, not treated as a missing
  // field. An empty shelf that published correctly is green.
  const zero = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, count: 0, generated_at: LIVE_QUIET_RUN.summary.ebookManifestAt },
    pipeStatus: { ...LIVE_QUIET_RUN, summary: { ...LIVE_QUIET_RUN.summary, ebookCount: 0 } },
  });
  assert.equal(zero.state, 'ok');
  assert.match(zero.detail, /^0 ebooks /);
});

// ---------------------------------------------------------------------------
// ebookRunKind — kept from the third fix, the fallback for old documents
// ---------------------------------------------------------------------------

test('ebookRunKind: what the run DID beats what it WAS', () => {
  const skipped = ebookRunKind('scheduled', [
    { key: 'detect', state: 'done', detail: '0 to upload' },
    { key: 'publish', state: 'skipped' },
  ]);
  assert.equal(skipped.produces, false);
});

test('ebookRunKind: an unrecognised trigger says NOTHING rather than guessing', () => {
  assert.equal(ebookRunKind('something-new-upstream', []).produces, null);
  assert.equal(ebookRunKind('', []).produces, null);
  assert.equal(ebookRunKind('manual-step:catalog', []).produces, false);
  for (const t of EBOOK_PRODUCING_TRIGGERS) assert.equal(ebookRunKind(t, []).produces, true);
});

test('⚠️ DIRECTION: a published manifest NEWER than the recorded build accuses nobody', () => {
  // Measured live 2026-08-18: a publish ran outside the run the status doc
  // describes, so the heartbeat was NEWER than summary.ebookManifestAt. The
  // first wording of this branch said "the last run built a NEWER manifest than
  // the one published", which in that direction is flatly false — the same
  // class of error as the wrong colours, just in a sentence.
  const v = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, generated_at: '2026-08-18T18:00:00.000Z' },
  });
  // ⚠️ GREY, not amber (corrected 2026-08-18). The old shape painted this amber
  // while its own note said "what is unreliable is the record, not the shelf" —
  // a colour contradicting its own words. If the shelf is fine, amber is wrong.
  assert.equal(v.state, 'nodata');
  assert.doesNotMatch(v.detail, /missing|not published/);
});

test('the other direction still reads the other way round', () => {
  const v = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, generated_at: '2026-08-18T09:00:00.000Z' },
  });
  assert.equal(v.state, 'warn');
  assert.equal(v.detail, 'New list not published');
});

// ---------------------------------------------------------------------------
// THE THIRD VERDICT — the library shrank between builds
// ---------------------------------------------------------------------------

test('⚠️ THE LIVE CASE: 156 published vs 168 built, publish NEWER — nobody is missing anything', () => {
  // Measured 2026-08-18 and pasted by the owner. The row said "readers are
  // missing books... a publish that did not land". Nobody was missing anything:
  // twelve stray epubs were deleted from disk at 13:06, the 20:23 publish
  // correctly re-measured the shelf at 156, and the 168 was a build record from
  // 15:00 that PREDATED the deletion. The library shrank; the published shelf
  // was right and the record was stale.
  const v = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, generated_at: '2026-08-18T20:23:52.230Z', count: 156 },
    pipeStatus: {
      ...LIVE_QUIET_RUN,
      summary: { ...LIVE_QUIET_RUN.summary, ebookCount: 168, ebookManifestAt: '2026-08-18T15:00:53.106Z' },
    },
  });
  // ⚠️ NOT AMBER. The serve side is correct; the stale side is a record, and a
  // record is not a reader-facing artifact.
  assert.equal(v.state, 'nodata');
  assert.equal(v.detail, '156 ebooks · library changed since');
  // It must NOT accuse the site of losing books.
  assert.doesNotMatch(v.detail, /missing/);
});

test('the same shape upward: files ADDED after the last recorded build', () => {
  const v = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, generated_at: '2026-08-18T20:23:52.230Z', count: 175 },
    pipeStatus: {
      ...LIVE_QUIET_RUN,
      summary: { ...LIVE_QUIET_RUN.summary, ebookCount: 168, ebookManifestAt: '2026-08-18T15:00:53.106Z' },
    },
  });
  assert.equal(v.state, 'nodata');
  assert.equal(v.detail, '175 ebooks · library changed since');
});

test('⚠️ THE OTHER DIRECTION IS UNCHANGED AND STILL AMBER — that one is a real fault', () => {
  // Built NEWER than published, counts apart: the pipeline produced a shelf the
  // site never received. Readers ARE missing books here, and this must not be
  // softened by the fix above.
  const v = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, generated_at: '2026-08-18T09:00:00.000Z', count: 156 },
    pipeStatus: {
      ...LIVE_QUIET_RUN,
      summary: { ...LIVE_QUIET_RUN.summary, ebookCount: 168, ebookManifestAt: '2026-08-18T15:00:53.106Z' },
    },
  });
  assert.equal(v.state, 'warn');
  assert.equal(v.detail, '12 ebooks missing from the site');
});

test('⚠️ direction is decided BEFORE the counts — the bug was the branch order', () => {
  // The previous shape checked "counts differ" first and reached the
  // missing-books sentence from BOTH directions. These two differ only in which
  // stamp is newer, and they must land on different verdicts.
  const base = { ...LIVE_QUIET_RUN, summary: { ...LIVE_QUIET_RUN.summary, ebookCount: 168, ebookManifestAt: '2026-08-18T15:00:00.000Z' } };
  const publishedNewer = verdict({ heartbeat: { ...LIVE_HEARTBEAT, generated_at: '2026-08-18T20:00:00.000Z', count: 156 }, pipeStatus: base });
  const builtNewer = verdict({ heartbeat: { ...LIVE_HEARTBEAT, generated_at: '2026-08-18T10:00:00.000Z', count: 156 }, pipeStatus: base });
  assert.notEqual(publishedNewer.state, builtNewer.state);
  assert.equal(publishedNewer.state, 'nodata');
  assert.equal(builtNewer.state, 'warn');
});

// ---------------------------------------------------------------------------
// B18 (2026-09-07) — the row READS what STEP 1b did instead of guessing
//
// ⚠️ EVERY FIXTURE ABOVE THIS LINE IS A PRE-B18 DOCUMENT (no
// `ebookManifestState`), which is deliberate: they now exercise the FALLBACK
// path, so the 19 tests above are the regression guarantee that turning the
// measurement on did not change any verdict for a run that predates it.
//
// The pipeline writes the field from `app/pipeline_status.ebook_manifest()` in
// audiobook_catalog. Its own half is pinned by
// `tests/test_ebook_manifest_state.py` there — a field written correctly and
// read wrongly is exactly the class of bug this row keeps producing, so each
// side of the contract gets a test.
// ---------------------------------------------------------------------------

/** A post-B18 run: same live payload, plus the verdict the pipeline recorded. */
const withState = (state, extra = {}) => ({
  ...LIVE_QUIET_RUN,
  summary: { ...LIVE_QUIET_RUN.summary, ebookManifestState: state, ...extra },
});

test('⚠️ B18: `built` REPLACES the trigger-string gate as the primary signal', () => {
  // THE ITEM ITSELF. The old gate was `Number.isFinite(builtAt) && kind.produces
  // === true` — so an UNRECOGNISED trigger threw away a measurement the row was
  // already holding. Here the trigger is nonsense and the verdict is still the
  // real stamp comparison, because the pipeline SAID the step ran.
  const v = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, generated_at: LIVE_QUIET_RUN.summary.ebookManifestAt },
    pipeStatus: { ...withState('built'), trigger: 'some-trigger-renamed-next-year' },
  });
  assert.equal(v.state, 'ok');
  assert.match(v.detail, /up to date/);
});

test('⚠️ B18: the same nonsense trigger WITHOUT the state field still says nothing', () => {
  // The fallback, unchanged — and the proof that the test above is measuring
  // the new field rather than an accident of the fixture.
  const v = verdict({
    heartbeat: { ...LIVE_HEARTBEAT, generated_at: LIVE_QUIET_RUN.summary.ebookManifestAt },
    pipeStatus: { ...LIVE_QUIET_RUN, trigger: 'some-trigger-renamed-next-year' },
  });
  assert.equal(v.state, 'nodata');
});

test('⚠️ B18: a recorded `built` still goes AMBER when the publish did not land', () => {
  // The measurement must not soften the one reading that found a real defect.
  const v = verdict({ pipeStatus: withState('built') });
  assert.equal(v.state, 'warn');
  assert.equal(v.detail, 'New list not published');
});

test('B18: `skipped` is GREEN', () => {
  const { ebookCount, ebookManifestAt, ...bare } = LIVE_QUIET_RUN.summary;
  const v = verdict({
    pipeStatus: {
      ...LIVE_QUIET_RUN,
      trigger: 'manual-rebuild',
      summary: { ...bare, ebookManifestState: 'skipped', ebookManifestDetail: '--rebuild-only: STEP 1b is excluded by design' },
    },
  });
  assert.equal(v.state, 'ok');
  assert.match(v.detail, /^168 ebooks · /);
});

test('B18: `skipped` is green even when the trigger says the opposite', () => {
  // A `scheduled` run that nonetheless skipped 1b would previously have been
  // judged as a producer and gone amber. The record outranks the inference.
  const { ebookCount, ebookManifestAt, ...bare } = LIVE_QUIET_RUN.summary;
  const v = verdict({
    pipeStatus: { ...LIVE_QUIET_RUN, trigger: 'scheduled', summary: { ...bare, ebookManifestState: 'skipped' } },
  });
  assert.equal(v.state, 'ok');
});

test('🔴 B18: `failed` is AMBER — a signal this row has never had', () => {
  // Before B18 a failed manifest build left exactly what a deliberate skip
  // left: no ebook fields at all. So a real fault rendered GREEN.
  const { ebookCount, ebookManifestAt, ...bare } = LIVE_QUIET_RUN.summary;
  const failed = {
    ...LIVE_QUIET_RUN,
    summary: { ...bare, ebookManifestState: 'failed', ebookManifestDetail: 'build_manifest returned 2' },
  };
  const v = verdict({ pipeStatus: failed });
  assert.equal(v.state, 'warn');
  assert.match(v.detail, /Ebook step FAILED/);
  assert.equal(v.note, 'build_manifest returned 2', 'the pipeline’s own reason is the one thing worth reading here');

  // ...and it is a DIFFERENT verdict from the skip that used to look identical.
  const skipped = verdict({
    pipeStatus: { ...LIVE_QUIET_RUN, summary: { ...bare, ebookManifestState: 'skipped' } },
  });
  assert.notEqual(v.state, skipped.state, 'failed and skipped must not render alike');
});

test('B18: `built` with no recorded stamp is GREY — it ran, so green would lie', () => {
  // The build succeeded and reading site/ebooks.json back failed. Not green
  // ("not expected to have moved" is false — it WAS expected to move and did),
  // not amber (nothing is known to be wrong).
  const { ebookManifestAt, ...noStamp } = LIVE_QUIET_RUN.summary;
  const v = verdict({
    pipeStatus: {
      ...LIVE_QUIET_RUN,
      summary: { ...noStamp, ebookManifestState: 'built', ebookManifestDetail: 'built, but site/ebooks.json could not be read back: boom' },
    },
  });
  assert.equal(v.state, 'nodata');
  assert.match(v.detail, /build date missing/);
});

test('⚠️ B18: an UNKNOWN state fails toward saying nothing, never toward green', () => {
  // The same rule ebookRunKind follows for an unrecognised trigger. Falling
  // through to the legacy branches would have answered GREEN for a value that
  // might mean the opposite — which is how this row invented three colours.
  const { ebookCount, ebookManifestAt, ...bare } = LIVE_QUIET_RUN.summary;
  const v = verdict({
    pipeStatus: { ...LIVE_QUIET_RUN, trigger: 'manual-rebuild', summary: { ...bare, ebookManifestState: 'partially-armed' } },
  });
  assert.equal(v.state, 'nodata');
  assert.match(v.detail, /Unknown state: partially-armed/);
});

test('B18: a non-string state is ignored rather than trusted', () => {
  // Firestore decoding is not this module's job, and `{}` or `null` arriving
  // where a string was expected must not become an unknown-state grey.
  for (const junk of [null, 42, {}, []]) {
    const v = verdict({
      heartbeat: { ...LIVE_HEARTBEAT, generated_at: LIVE_QUIET_RUN.summary.ebookManifestAt },
      pipeStatus: withState(junk),
    });
    assert.equal(v.state, 'ok', `junk state ${JSON.stringify(junk)} should fall back cleanly`);
  }
});
