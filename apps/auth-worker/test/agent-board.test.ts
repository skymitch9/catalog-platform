/**
 * agent-board.test.ts — the conductor's push surface
 * (`GET`/`POST /api/estate/ops/agent-board`, 2026-08-18, the /status split's
 * Agents page).
 *
 * Its own file rather than more of ops.test.ts because it pins a different
 * KIND of thing again: ops.ts writes Firestore documents another repo consumes,
 * this owns a D1 row of its OWN and, uniquely in this Worker, carries a WRITE
 * door that is not a Firebase identity at all. Three of the failures below are
 * silent by construction and none of them would look wrong on screen:
 *
 *   1. a bearer check that passes when the secret is UNSET (an open write door
 *      that reads exactly like a working one);
 *   2. "never pushed" and "pushed but unreadable" collapsing into one answer
 *      (the page would say "no agents" for a corrupted blob);
 *   3. a validator that STRIPS what it does not understand instead of
 *      refusing, so a pusher believes it published something it did not — the
 *      estate has that bug on record and this file is where it is fenced out.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AGENT_BOARD_MAX_BYTES,
  AGENT_BOARD_ROW_ID,
  agentBoardRoutes,
  carryHomeSections,
  carryProjectSections,
  checkConductorAuth,
  isProjectSection,
  conductorRefusal,
  parseAgentBoard,
  parseDeclaredSections,
  parseSectionStamps,
  readAgentBoard,
  stampSections,
} from '../src/agent-board.js';

const SECRET = 'a'.repeat(64);
const NOW = '2026-08-18T21:04:00.000Z';

// ---------------------------------------------------------------------------
// The bearer door
// ---------------------------------------------------------------------------

test('checkConductorAuth: an UNSET secret never admits anyone', () => {
  // ⚠️ The failure this exists for: a `if (secret && secret !== given)` shape
  // passes every request while the secret is unset. A write door that is open
  // before it is configured is worse than one that refuses everything.
  assert.equal(checkConductorAuth(undefined, `Bearer ${SECRET}`), 'secret_unset');
  assert.equal(checkConductorAuth('', `Bearer ${SECRET}`), 'secret_unset');
  assert.equal(checkConductorAuth(undefined, null), 'secret_unset');
});

test('checkConductorAuth: the four causes stay four causes', () => {
  assert.equal(checkConductorAuth(SECRET, `Bearer ${SECRET}`), 'ok');
  assert.equal(checkConductorAuth(SECRET, null), 'no_header');
  assert.equal(checkConductorAuth(SECRET, '   '), 'no_header');
  assert.equal(checkConductorAuth(SECRET, SECRET), 'no_header'); // no "Bearer "
  assert.equal(checkConductorAuth(SECRET, `Bearer ${'b'.repeat(64)}`), 'bad_token');
  // A prefix of the real secret is a WRONG token, never a partial pass.
  assert.equal(checkConductorAuth(SECRET, `Bearer ${'a'.repeat(63)}`), 'bad_token');
});

test('checkConductorAuth: the scheme is case-insensitive and the value is trimmed', () => {
  // Real clients send "bearer"; a shell heredoc leaves a trailing newline.
  assert.equal(checkConductorAuth(SECRET, `bearer ${SECRET}`), 'ok');
  assert.equal(checkConductorAuth(SECRET, `Bearer  ${SECRET}  `), 'ok');
});

test('checkConductorAuth: a BOM’d STORED secret rejects a clean bearer — visibly', () => {
  // ⚠️ THE discord-bot.md §7 INCIDENT, pinned at the one end where it hides.
  // A PowerShell-piped `wrangler secret put` prepends an invisible UTF-8 BOM,
  // and the stored value is then wrong while LOOKING perfect in every place a
  // human can inspect it. This test does not fix that — nothing here can —
  // it records what the symptom looks like from this side (`bad_token` on a
  // bearer the operator knows is right), so the next person reads the doc
  // instead of re-deriving the night. The transport that avoids it is the
  // file-redirect method, written out in docs/access/agent-board.md.
  const bomd = `﻿${SECRET}`;
  assert.equal(checkConductorAuth(bomd, `Bearer ${SECRET}`), 'bad_token');
  // …and the header side is forgiving on purpose: a value pasted with a
  // stray BOM or a trailing newline still authenticates against a CLEAN
  // stored secret, so only the storage end can ever produce the failure.
  assert.equal(checkConductorAuth(SECRET, `Bearer ${bomd}\n`), 'ok');
});

test('conductorRefusal: every cause carries words and a fix, never a bare status', () => {
  const unset = conductorRefusal('secret_unset');
  assert.equal(unset.status, 503);
  assert.equal(unset.body.error, 'conductor_token_unset');
  assert.match(unset.body.fix ?? '', /ESTATE_CONDUCTOR_TOKEN/);

  const none = conductorRefusal('no_header');
  assert.equal(none.status, 401);
  assert.equal(none.body.error, 'unauthenticated');
  assert.match(none.body.detail, /Bearer/);
  assert.match(none.body.detail, /docs\/access\/agent-board\.md/);

  const bad = conductorRefusal('bad_token');
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error, 'bad_token');
  // ⚠️ "wrong token" and "no token" must stay distinguishable: one is a
  // rotation, the other is a missing header, and they are fixed differently.
  assert.notEqual(bad.body.error, none.body.error);
});

// ---------------------------------------------------------------------------
// The envelope validator
// ---------------------------------------------------------------------------

test('parseAgentBoard: accepts an object and hands it back UNTOUCHED', () => {
  // ⚠️ Pass-through is the contract, not laziness: the home-machine pipeline
  // that fills `processing` does not exist yet, so a validator that insisted
  // on today's field list would reject tomorrow's correct push.
  const blob = {
    agents: [{ name: 'status-split', model: 'opus', state: 'running' }],
    events: [{ at: NOW, kind: 'dispatched', agent: 'status-split' }],
    usage: { session_pct: 62, weekly_pct: 71, fable_pct: 40, read_at: NOW },
    a_field_nobody_has_invented_yet: { deep: [1, 2, 3] },
  };
  const out = parseAgentBoard(JSON.stringify(blob));
  assert.ok(!('error' in out));
  assert.deepEqual(out.board, blob);
});

test('parseAgentBoard: refuses, never strips', () => {
  // The estate's recorded bug: a validator that silently drops what it does
  // not understand leaves a pusher believing it published something it did not.
  for (const body of ['[]', '"a string"', '42', 'null', 'true']) {
    const out = parseAgentBoard(body);
    assert.ok('error' in out, `${body} should have been refused`);
    assert.equal(out.error, 'not_an_object');
    assert.match(out.detail, /agents/);
  }
});

test('parseAgentBoard: the three malformed cases each get their own word', () => {
  const empty = parseAgentBoard('');
  assert.ok('error' in empty && empty.error === 'empty_body');

  const bad = parseAgentBoard('{ not json');
  assert.ok('error' in bad && bad.error === 'invalid_json');

  const huge = parseAgentBoard(JSON.stringify({ pad: 'x'.repeat(AGENT_BOARD_MAX_BYTES) }));
  assert.ok('error' in huge && huge.error === 'board_too_large');
  // The refusal has to name the number and the fix, or a pusher retries blind.
  assert.match(huge.detail, new RegExp(String(AGENT_BOARD_MAX_BYTES)));
  assert.match(huge.detail, /event feed/);
});

test('parseAgentBoard: measures BYTES, not characters', () => {
  // A board full of book titles is not ASCII. A char-count cap would let a
  // multi-byte board through at up to 4× the intended size.
  const emoji = '🙂'; // 4 bytes, 2 UTF-16 code units
  const body = JSON.stringify({ pad: emoji.repeat(AGENT_BOARD_MAX_BYTES / 4) });
  const out = parseAgentBoard(body);
  assert.ok('error' in out && out.error === 'board_too_large');
});

// ---------------------------------------------------------------------------
// The read shape
// ---------------------------------------------------------------------------

test('readAgentBoard: nothing pushed is a STATE, not an error', () => {
  const answer = readAgentBoard(null, NOW);
  assert.equal(answer.exists, false);
  assert.equal(answer.pushed_at, null);
  assert.equal(answer.board, null);
  assert.equal(answer.now, NOW);
});

test('readAgentBoard: a stored row round-trips whole', () => {
  const board = { agents: [], events: [], usage: { session_pct: 3 } };
  const answer = readAgentBoard(
    { board: JSON.stringify(board), pushed_at: '2026-08-18T20:00:00.000Z', pushed_by: 'conductor@home-pc' },
    NOW,
  );
  assert.equal(answer.exists, true);
  assert.equal(answer.pushed_at, '2026-08-18T20:00:00.000Z');
  assert.equal(answer.pushed_by, 'conductor@home-pc');
  assert.deepEqual(answer.board, board);
});

test('readAgentBoard: an UNREADABLE row keeps its pushed_at — the two silences stay apart', () => {
  // ⚠️ THE POINT OF THIS TEST. "Nothing has ever been pushed" and "a push
  // landed and cannot be read" are different sentences with different fixes,
  // and collapsing them would make a corrupted blob render as a quiet night.
  const answer = readAgentBoard(
    { board: '{ truncated', pushed_at: '2026-08-18T20:00:00.000Z', pushed_by: null },
    NOW,
  );
  assert.equal(answer.exists, true);
  assert.equal(answer.board, null);
  assert.equal(answer.pushed_at, '2026-08-18T20:00:00.000Z');
});

test('AGENT_BOARD_ROW_ID: one row, and the schema is what enforces it', () => {
  // Paired with migrations/0012_agent_board.sql's `CHECK (id = 1)`. If this
  // constant ever moves, that CHECK makes every push fail loudly rather than
  // quietly starting a second, competing board.
  assert.equal(AGENT_BOARD_ROW_ID, 1);
});

// ---------------------------------------------------------------------------
// PER-SECTION FRESHNESS (2026-08-18, migration 0013)
//
// ⚠️ THE WRINKLE THESE CLOSE, recorded in the contract's §9 on the day the
// second pusher shipped: the board is ONE row written WHOLE by TWO pushers, so
// `pushed_at` only ever said when SOMEBODY last pushed. The processing pusher
// fires every 15 minutes, so /status/agents' freshness strip read "as of 2
// minutes ago" over agent rows the conductor had not touched for hours. A
// freshness display that says fresh when it is stale is worse than none — it is
// the silent-staleness trap with a timestamp on it.
//
// Every test below is about ONE property: the clock is the SERVER'S, and a
// section only gets a new one when it actually moved.
// ---------------------------------------------------------------------------

const T1 = '2026-08-18T09:00:00.000Z';
const T2 = '2026-08-18T21:00:00.000Z';

test('⚠️ THE BUG: a processing-only push does NOT restamp agents', () => {
  // The exact 15-minute cadence that produced the wrinkle. `agents` is
  // byte-identical and undeclared, so it keeps the stamp it earned this morning
  // while `processing` moves to now.
  const before = { agents: [{ id: 'a1', state: 'running' }], processing: { packs: { packed: 157 } } };
  const after = { agents: [{ id: 'a1', state: 'running' }], processing: { packs: { packed: 158 } } };
  const stamps = stampSections(before, after, { agents: T1, processing: T1 }, T2);
  assert.equal(stamps.agents, T1, 'agents must keep its own age, not inherit the pusher’s');
  assert.equal(stamps.processing, T2);
});

test('a section that CHANGED is restamped, with no header needed', () => {
  // This is what makes the fix work today without touching either pusher —
  // both already read-modify-write the shared draft and push it whole.
  const stamps = stampSections({ agents: [] }, { agents: [{ id: 'a1' }] }, { agents: T1 }, T2);
  assert.equal(stamps.agents, T2);
});

test('a DECLARED section is restamped even when its content is identical', () => {
  // "I am authoritative for this and I just wrote it" — the conductor saying
  // "still true, as of now". The optional X-Estate-Sections seam.
  const board = { agents: [{ id: 'a1' }], processing: { packs: {} } };
  const stamps = stampSections(board, board, { agents: T1, processing: T1 }, T2, ['agents']);
  assert.equal(stamps.agents, T2);
  assert.equal(stamps.processing, T1, 'declaring one section must not move the others');
});

test('⚠️ key ORDER is not a change — a reserialised section keeps its stamp', () => {
  // Without a stable comparison, a pusher that emitted the same data with keys
  // in another order would restamp a section that did not move: the same false
  // freshness in a new place.
  const before = { usage: { session_pct: 40, weekly_pct: 60, read_at: T1 } };
  const after = { usage: { read_at: T1, weekly_pct: 60, session_pct: 40 } };
  const stamps = stampSections(before, after, { usage: T1 }, T2);
  assert.equal(stamps.usage, T1);
});

test('a NEW section, and a first-ever push, stamp now', () => {
  assert.equal(stampSections(null, { agents: [] }, {}, T2).agents, T2);
  assert.equal(stampSections({ agents: [] }, { agents: [], usage: {} }, { agents: T1 }, T2).usage, T2);
});

test('a section with content but NO carried stamp is stamped now, never left blank', () => {
  // The migration boundary: a row written before 0013 has no stamps at all. The
  // first push after it must give every section a real one rather than leaving
  // holes the page would have to invent a value for.
  const stamps = stampSections({ agents: [{ id: 'a' }] }, { agents: [{ id: 'a' }] }, {}, T2);
  assert.equal(stamps.agents, T2);
});

test('a section that DISAPPEARS loses its stamp', () => {
  const stamps = stampSections({ agents: [], usage: {} }, { agents: [] }, { agents: T1, usage: T1 }, T2);
  assert.deepEqual(Object.keys(stamps), ['agents']);
});

test('⚠️ parseSectionStamps: an unreadable map is EMPTY, never invented', () => {
  // Returning `now` for a missing stamp would be the original bug wearing the
  // fix's clothes — a section nobody had written for hours reading as fresh.
  assert.deepEqual(parseSectionStamps(null), {});
  assert.deepEqual(parseSectionStamps(undefined), {});
  assert.deepEqual(parseSectionStamps('{ truncated'), {});
  assert.deepEqual(parseSectionStamps('[]'), {}, 'an array is not a stamp map');
  assert.deepEqual(parseSectionStamps('"a string"'), {});
  // A value that is not a readable instant is dropped: a stamp nobody can parse
  // is not better than no stamp, it is one that renders as an age.
  assert.deepEqual(parseSectionStamps('{"agents":"not a date","usage":123}'), {});
  assert.deepEqual(parseSectionStamps(`{"agents":"${T1}"}`), { agents: T1 });
});

test('readAgentBoard: a pre-0013 row answers with NO section stamps, not fabricated ones', () => {
  const answer = readAgentBoard(
    { board: '{"agents":[]}', pushed_at: T1, pushed_by: null },
    NOW,
  );
  assert.deepEqual(answer.section_pushed_at, {}, 'the page must fall back to pushed_at and say so');
});

test('readAgentBoard: section stamps round-trip when the column is populated', () => {
  const answer = readAgentBoard(
    { board: '{"agents":[]}', pushed_at: T2, pushed_by: null, section_pushed_at: `{"agents":"${T1}"}` },
    NOW,
  );
  assert.deepEqual(answer.section_pushed_at, { agents: T1 });
  // ⚠️ The whole point, in one assertion: the section is OLDER than the push.
  assert.ok(Date.parse(answer.section_pushed_at.agents!) < Date.parse(answer.pushed_at!));
});

test('parseDeclaredSections: tolerant of spacing, bounded, and empty when absent', () => {
  assert.deepEqual(parseDeclaredSections('agents, events,usage'), ['agents', 'events', 'usage']);
  assert.deepEqual(parseDeclaredSections(null), []);
  assert.deepEqual(parseDeclaredSections(''), []);
  assert.deepEqual(parseDeclaredSections('  ,  '), []);
  assert.equal(parseDeclaredSections(Array.from({ length: 100 }, (_, i) => `s${i}`).join(',')).length, 32);
  assert.deepEqual(parseDeclaredSections(`${'x'.repeat(65)},ok`), ['ok'], 'an absurd name is dropped, not stored');
});

test('the stamps and the board move TOGETHER — a section is never aged by another’s clock', () => {
  // A three-push sequence over one row, which is what actually happens in a
  // day: conductor, then processing twice. `agents` must age.
  let board: Record<string, unknown> = { agents: [{ id: 'a1' }], usage: { session_pct: 10 } };
  let stamps = stampSections(null, board, {}, T1);
  assert.equal(stamps.agents, T1);

  const next = { ...board, processing: { packs: { packed: 1 } } };
  stamps = stampSections(board, next, stamps, '2026-08-18T12:00:00.000Z');
  board = next;
  assert.equal(stamps.agents, T1, 'still this morning');

  const later = { ...board, processing: { packs: { packed: 2 } } };
  stamps = stampSections(board, later, stamps, T2);
  assert.equal(stamps.agents, T1, 'STILL this morning, twelve hours on');
  assert.equal(stamps.processing, T2);
});

// ---------------------------------------------------------------------------
// Per-project sections (contract §11, owner ask 2026-09-26: every project's
// agents on one page). Many projects share ONE row; a `project_<slug>` section
// changes only on a push that DECLARES it, so no pusher can roll another
// project's card back from a stale draft.
// ---------------------------------------------------------------------------

test('isProjectSection: project_<slug>, slug [a-z0-9-]{1,40}, nothing else', () => {
  assert.ok(isProjectSection('project_black-bloc'));
  assert.ok(isProjectSection('project_a'));
  assert.ok(isProjectSection(`project_${'a'.repeat(40)}`));
  assert.ok(!isProjectSection(`project_${'a'.repeat(41)}`));
  assert.ok(!isProjectSection('project_'));
  assert.ok(!isProjectSection('project_Black'));
  assert.ok(!isProjectSection('project_a b'));
  assert.ok(!isProjectSection('agents'));
  assert.ok(!isProjectSection('projects'));
});

test('carryProjectSections: an undeclared project is kept from the STORED board, not the body', () => {
  const prev = { agents: [1], project_a: { phase: 'new' } };
  const body = { agents: [2], project_a: { phase: 'stale draft copy' } };
  const out = carryProjectSections(prev, body, ['agents']);
  assert.deepEqual(out.board, { agents: [2], project_a: { phase: 'new' } });
  assert.deepEqual(out.carried, ['project_a']);
});

test('carryProjectSections: a whole-board push that lacks a project does not delete it', () => {
  // ⚠️ THE BUG THIS EXISTS FOR: the processing pusher writes the draft whole
  // every 15 minutes, and a draft that never saw project_b would have wiped it.
  const prev = { processing: { a: 1 }, project_b: { name: 'B' } };
  const out = carryProjectSections(prev, { processing: { a: 2 } }, ['processing']);
  assert.deepEqual(out.board, { processing: { a: 2 }, project_b: { name: 'B' } });
});

test('carryProjectSections: a declared project absent from the body is REMOVED (the retire path)', () => {
  const out = carryProjectSections({ project_a: { name: 'A' }, agents: [] }, { agents: [] }, ['project_a']);
  assert.deepEqual(out.board, { agents: [] });
});

test('carryProjectSections: a project only the body knows is kept (a draft healing a lost race)', () => {
  const out = carryProjectSections({ agents: [] }, { agents: [], project_c: { name: 'C' } }, []);
  assert.deepEqual(out.board, { agents: [], project_c: { name: 'C' } });
});

test('carryProjectSections: non-project sections keep whole-board last-write-wins', () => {
  // The rule is scoped to project_* and must not become a general partial
  // update — contract §9 still holds for agents/events/usage/processing.
  const out = carryProjectSections({ agents: [1], events: [1] }, { agents: [2] }, []);
  assert.deepEqual(out.board, { agents: [2] });
});

/** A one-row D1 double that speaks the two statements the route uses. */
function fakeD1() {
  let row: { board: string; pushed_at: string; pushed_by: string | null; section_pushed_at: string | null } | null = null;
  return {
    get row() { return row; },
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...a: unknown[]) { args = a; return stmt; },
        async first() { return /^SELECT/i.test(sql) && row ? { ...row } : null; },
        async run() {
          if (/^INSERT/i.test(sql)) {
            row = {
              board: String(args[1]),
              pushed_at: String(args[2]),
              pushed_by: (args[3] as string | null) ?? null,
              section_pushed_at: (args[4] as string | null) ?? null,
            };
          }
          return { success: true };
        },
      };
      return stmt;
    },
  };
}

async function push(db: ReturnType<typeof fakeD1>, board: unknown, sections: string) {
  const res = await agentBoardRoutes.request(
    '/estate/ops/agent-board',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json', 'X-Estate-Sections': sections },
      body: JSON.stringify(board),
    },
    { DB: db, ESTATE_CONDUCTOR_TOKEN: SECRET } as never,
  );
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()) as { section_pushed_at: Record<string, string>; project_sections_carried: string[] };
}

test('⚠️ THE MERGE, end to end through the route: two projects push, both survive; a third push replaces only its own', async () => {
  const db = fakeD1();
  await push(db, { agents: [{ name: 'conductor' }] }, 'agents');

  // Project A pushes from a draft that knows only itself and the conductor.
  await push(db, { agents: [{ name: 'conductor' }], project_a: { name: 'A', phase: 'one' } }, 'project_a');
  // Project B pushes from a draft that never saw A.
  const b = await push(db, { agents: [{ name: 'conductor' }], project_b: { name: 'B', phase: 'one' } }, 'project_b');
  assert.deepEqual(b.project_sections_carried, ['project_a']);

  let stored = JSON.parse(db.row!.board);
  assert.deepEqual(stored.project_a, { name: 'A', phase: 'one' });
  assert.deepEqual(stored.project_b, { name: 'B', phase: 'one' });
  assert.deepEqual(stored.agents, [{ name: 'conductor' }]);

  // A pushes again, carrying a STALE copy of B in its body: only A moves.
  const stampsBefore = JSON.parse(db.row!.section_pushed_at!);
  await new Promise((r) => setTimeout(r, 5));
  const a2 = await push(
    db,
    { agents: [{ name: 'conductor' }], project_a: { name: 'A', phase: 'two' }, project_b: { name: 'B', phase: 'STALE' } },
    'project_a',
  );
  stored = JSON.parse(db.row!.board);
  assert.deepEqual(stored.project_a, { name: 'A', phase: 'two' });
  assert.deepEqual(stored.project_b, { name: 'B', phase: 'one' }, 'an undeclared project is never rewritten');
  assert.notEqual(a2.section_pushed_at.project_a, stampsBefore.project_a, 'the declared project is restamped');
  assert.equal(a2.section_pushed_at.project_b, stampsBefore.project_b, 'the carried project keeps its own age');

  // A processing push of a draft holding NO projects deletes nothing.
  await push(db, { agents: [{ name: 'conductor' }], processing: { packs: {} } }, 'processing');
  stored = JSON.parse(db.row!.board);
  assert.deepEqual(Object.keys(stored).sort(), ['agents', 'processing', 'project_a', 'project_b']);
});

// ---------------------------------------------------------------------------
// Home sections (2026-12-01): processing / storage / logs — contract §9.
//
// They are written by a container on a server, while project cards are still
// pushed from the PC with a draft that holds an OLD copy of the three. All of
// these go through the route: a rule nobody calls is not a rule.
// ---------------------------------------------------------------------------

const HOME = ['processing', 'storage', 'logs'] as const;
const OLD_STAMP = '2026-12-01T00:00:00.000Z';

type HomePushAnswer = {
  section_pushed_at: Record<string, string>;
  sections_moved: string[];
  project_sections_carried: string[];
  home_sections_carried: string[];
  home_sections_dropped: string[];
};

/** A row as the container left it: every section stored, every stamp old. */
function seededD1(board: Record<string, unknown>, stamps?: Record<string, string> | null) {
  const db = fakeD1();
  const map = stamps === undefined ? Object.fromEntries(Object.keys(board).map((k) => [k, OLD_STAMP])) : stamps;
  void db.prepare('INSERT').bind(1, JSON.stringify(board), OLD_STAMP, 'container', map && JSON.stringify(map)).run();
  return db;
}

/** `sections: null` sends NO X-Estate-Sections header at all. */
async function homePush(db: ReturnType<typeof fakeD1>, board: unknown, sections: string | null) {
  const res = await agentBoardRoutes.request(
    '/estate/ops/agent-board',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${SECRET}`,
        'Content-Type': 'application/json',
        ...(sections === null ? {} : { 'X-Estate-Sections': sections }),
      },
      body: JSON.stringify(board),
    },
    { DB: db, ESTATE_CONDUCTOR_TOKEN: SECRET } as never,
  );
  assert.equal(res.status, 200, await res.clone().text());
  const answer = (await res.json()) as HomePushAnswer;
  return {
    answer,
    stored: JSON.parse(db.row!.board) as Record<string, unknown>,
    stamps: JSON.parse(db.row!.section_pushed_at!) as Record<string, string>,
  };
}

const container = (): Record<string, unknown> => ({
  agents: ['a-old'],
  processing: { from: 'container', n: 1 },
  storage: { from: 'container', n: 2 },
  logs: { from: 'container', n: 3 },
});
const pcDraft = (): Record<string, unknown> => ({
  agents: ['a-new'],
  processing: { from: 'pc-draft' },
  storage: { from: 'pc-draft' },
  logs: { from: 'pc-draft' },
});

for (const name of HOME) {
  test(`⚠️ home sections: a project push cannot roll "${name}" back to the PC draft's old copy`, async () => {
    const db = seededD1(container());
    const { stored, stamps } = await homePush(db, { ...pcDraft(), project_x: { name: 'X' } }, 'project_x');
    assert.deepEqual(stored[name], container()[name], 'the stored copy must win');
    assert.equal(stamps[name], OLD_STAMP, 'and its stamp must not move');
    assert.deepEqual(stored.project_x, { name: 'X' });
    assert.deepEqual(stored.agents, ['a-new'], 'agents are not a home section: the body wins');
    assert.notEqual(stamps.project_x, OLD_STAMP);
  });

  test(`home sections: a stored "${name}" stays when a declaring push's body lacks it`, async () => {
    const db = seededD1(container());
    const body: Record<string, unknown> = { ...pcDraft(), project_x: {} };
    delete body[name];
    const { stored, stamps } = await homePush(db, body, 'project_x');
    assert.deepEqual(stored[name], container()[name]);
    assert.equal(stamps[name], OLD_STAMP);
  });

  test(`home sections: "${name}" declared takes the body's copy, and only it moves`, async () => {
    const db = seededD1(container());
    const { answer, stored, stamps } = await homePush(db, pcDraft(), name);
    assert.deepEqual(stored[name], { from: 'pc-draft' });
    assert.notEqual(stamps[name], OLD_STAMP);
    const others = HOME.filter((h) => h !== name);
    for (const other of others) {
      assert.deepEqual(stored[other], container()[other]);
      assert.equal(stamps[other], OLD_STAMP);
    }
    assert.deepEqual(answer.home_sections_carried, [...others].sort());
    assert.deepEqual(answer.project_sections_carried, []);
    assert.ok(!answer.sections_moved.some((s) => (others as readonly string[]).includes(s)));
  });

  test(`home sections: "${name}" declared but absent from the body is REMOVED, stamp and all`, async () => {
    const db = seededD1(container());
    const body = pcDraft();
    delete body[name];
    const { answer, stored, stamps } = await homePush(db, body, name);
    assert.ok(!(name in stored));
    assert.ok(!(name in stamps));
    assert.ok(!answer.home_sections_carried.includes(name));
  });

  test(`⚠️ home sections: "${name}" undeclared and only in the body (nothing stored) is DROPPED, never stamped`, async () => {
    // A-3 (2026-12-03): this used to take the body's copy, and stampSections()
    // stamped it "now" because it was new — an old draft's copy came back
    // looking freshly measured. Only its own (declaring) pusher brings it back.
    const before = container();
    delete before[name];
    const db = seededD1(before);
    const { answer, stored, stamps } = await homePush(db, { ...pcDraft(), project_x: {} }, 'project_x');
    assert.ok(!(name in stored), 'an undeclared section nobody stored must not arrive from a draft');
    assert.ok(!(name in stamps), 'and must not be stamped');
    assert.ok(!answer.sections_moved.includes(name));
    assert.ok(!answer.home_sections_carried.includes(name));
    assert.deepEqual(answer.home_sections_dropped, [name]);
  });

  test(`home sections: "${name}" not stored comes back only from a push that DECLARES it`, async () => {
    const before = container();
    delete before[name];
    const db = seededD1(before);
    const { answer, stored, stamps } = await homePush(db, pcDraft(), name);
    assert.deepEqual(stored[name], { from: 'pc-draft' });
    assert.notEqual(stamps[name], OLD_STAMP);
    assert.deepEqual(answer.home_sections_dropped, []);
  });
}

test('home sections: a push that declares NOTHING behaves as before — the body wins, and an absent one goes', async () => {
  // An undeclaring pusher (push-agent-board.mjs without --sections) is whole-board last-write-wins.
  for (const header of [null, '', ' , ,']) {
    const db = seededD1(container());
    const body: Record<string, unknown> = { ...pcDraft(), storage: container().storage };
    delete body.logs;
    const { answer, stored, stamps } = await homePush(db, body, header);
    assert.deepEqual(stored.processing, { from: 'pc-draft' }, `header ${JSON.stringify(header)}`);
    assert.notEqual(stamps.processing, OLD_STAMP);
    assert.deepEqual(stored.storage, container().storage);
    assert.equal(stamps.storage, OLD_STAMP, 'undeclared and unchanged keeps its stamp, as before');
    assert.ok(!('logs' in stored), 'whole-board last-write-wins, as before');
    assert.deepEqual(answer.home_sections_carried, []);
  }
});

test('home sections: an undeclared push onto a row with no stamps still stamps now, as before', async () => {
  const db = seededD1(container(), null);
  const { stamps } = await homePush(db, container(), null);
  for (const name of HOME) assert.ok(Number.isFinite(Date.parse(stamps[name]!)));
});

test('⚠️ home sections: a carried section with NO stored stamp stays without one — never "just now"', async () => {
  const db = seededD1(container(), { agents: OLD_STAMP, storage: OLD_STAMP });
  const { answer, stamps } = await homePush(db, { ...pcDraft(), project_x: {} }, 'project_x');
  assert.ok(!('processing' in stamps), 'a carried section must not be stamped fresh');
  assert.ok(!('logs' in stamps));
  assert.equal(stamps.storage, OLD_STAMP);
  assert.ok(!answer.sections_moved.includes('processing'));
});

test('home sections: project and home sections are carried side by side, under their own names', async () => {
  const db = seededD1({ ...container(), project_a: { phase: 'stored' } });
  const { answer, stored, stamps } = await homePush(
    db,
    { ...pcDraft(), project_a: { phase: 'STALE' }, project_b: { phase: 'new' } },
    'project_b',
  );
  assert.deepEqual(answer.project_sections_carried, ['project_a']);
  assert.deepEqual(answer.home_sections_carried, ['logs', 'processing', 'storage']);
  assert.deepEqual(stored.project_a, { phase: 'stored' });
  assert.equal(stamps.project_a, OLD_STAMP);
  assert.deepEqual(stored.project_b, { phase: 'new' });
});

test('home sections: a project carried onto a row with no stamps is stamped now, exactly as before', async () => {
  // The stamp rule for a carried HOME section must not leak into projects.
  const db = seededD1({ ...container(), project_a: { phase: 'stored' } }, null);
  const { stamps } = await homePush(db, { project_b: {} }, 'project_b');
  assert.ok(Number.isFinite(Date.parse(stamps.project_a!)));
});

test('home sections: a conductor push that declares agents, events and usage carries all three', async () => {
  const db = seededD1({ ...container(), events: ['e-old'], usage: { pct: 1 } });
  const { stored } = await homePush(db, { agents: [], events: ['e-new'], usage: { pct: 2 } }, 'agents, events,usage');
  assert.deepEqual(stored, {
    agents: [],
    events: ['e-new'],
    usage: { pct: 2 },
    processing: container().processing,
    storage: container().storage,
    logs: container().logs,
  });
});

test('⚠️ home sections: agents, events and usage get NO protection — a declaring push that lacks them drops them', async () => {
  // Pinned because it is the sharp edge: three names are protected and this is
  // still not a partial update. A pusher without the conductor's draft deletes
  // the conductor's sections (contract §9).
  const db = seededD1({ ...container(), events: ['e'], usage: { pct: 1 } });
  const { stored } = await homePush(db, { processing: { from: 'container', n: 9 } }, 'processing');
  assert.deepEqual(stored, {
    processing: { from: 'container', n: 9 },
    storage: container().storage,
    logs: container().logs,
  });
});

test('home sections: the names are exact — processing2 and Logs are ordinary sections', async () => {
  const db = seededD1({ processing2: 'old', Logs: 'old' });
  const { answer, stored } = await homePush(db, { processing2: 'new', Logs: 'new', project_x: {} }, 'project_x');
  assert.equal(stored.processing2, 'new');
  assert.equal(stored.Logs, 'new');
  assert.deepEqual(answer.home_sections_carried, []);
});

test('home sections: a stored null is a stored copy, and is carried like any other', async () => {
  const db = seededD1({ ...container(), processing: null });
  const { answer, stored } = await homePush(db, { ...pcDraft(), project_x: {} }, 'project_x');
  assert.equal(stored.processing, null);
  assert.ok(answer.home_sections_carried.includes('processing'));
});

test('home sections: an unreadable stored board carries nothing, keeps the declared section, and drops undeclared home ones', async () => {
  const db = fakeD1();
  void db.prepare('INSERT').bind(1, 'not json', OLD_STAMP, 'x', null).run();
  const { answer, stored } = await homePush(db, { ...pcDraft(), project_x: {} }, 'project_x');
  assert.deepEqual(stored.project_x, {});
  assert.deepEqual(stored.agents, ['a-new']);
  assert.ok(!('processing' in stored), 'unparseable counts as nothing stored, so the draft copy is not believed');
  assert.deepEqual(answer.home_sections_carried, []);
  assert.deepEqual(answer.home_sections_dropped, ['logs', 'processing', 'storage']);
});

test('carryHomeSections: nothing declared drops nothing', () => {
  const out = carryHomeSections({}, { processing: 1, storage: 2 }, []);
  assert.deepEqual(out, { board: { processing: 1, storage: 2 }, carried: [], dropped: [] });
});

test('a stored board that cannot be READ refuses the push, and nothing is overwritten', async () => {
  for (const sections of ['', 'project_x', 'storage']) {
    const db = seededD1({ ...container(), project_other: { card: 1 } });
    const before = JSON.stringify(db.row);
    const broken = {
      ...db,
      prepare(sql: string) {
        if (/^SELECT/i.test(sql)) throw new Error('D1_ERROR: internal error');
        return db.prepare(sql);
      },
    };
    const res = await agentBoardRoutes.request(
      '/estate/ops/agent-board',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${SECRET}`, ...(sections ? { 'X-Estate-Sections': sections } : {}) },
        body: JSON.stringify({ processing: { from: 'container' } }),
      },
      { DB: broken, ESTATE_CONDUCTOR_TOKEN: SECRET } as never,
    );
    assert.equal(res.status, 503);
    const body = (await res.json()) as { error: string; detail: string };
    assert.equal(body.error, 'agent_board_read_failed');
    assert.match(body.detail, /Nothing was stored/);
    assert.equal(JSON.stringify(db.row), before);
  }
});

test('a missing table keeps its own answer, which names the migration', async () => {
  const gone = { prepare() { throw new Error('D1_ERROR: no such table: agent_board'); } };
  const res = await agentBoardRoutes.request(
    '/estate/ops/agent-board',
    { method: 'POST', headers: { Authorization: `Bearer ${SECRET}` }, body: JSON.stringify({ processing: {} }) },
    { DB: gone, ESTATE_CONDUCTOR_TOKEN: SECRET } as never,
  );
  assert.equal(res.status, 503);
  assert.equal(((await res.json()) as { error: string }).error, 'agent_board_table_missing');
});

test('home sections: a carried section counts toward the size cap, and the refusal stores nothing', async () => {
  const db = seededD1({ logs: 'x'.repeat(AGENT_BOARD_MAX_BYTES - 1000) });
  const before = db.row!.board;
  const res = await agentBoardRoutes.request(
    '/estate/ops/agent-board',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${SECRET}`, 'X-Estate-Sections': 'project_x' },
      body: JSON.stringify({ project_x: 'y'.repeat(2000) }),
    },
    { DB: db, ESTATE_CONDUCTOR_TOKEN: SECRET } as never,
  );
  assert.equal(res.status, 400);
  const body = (await res.json()) as { error: string; detail: string };
  assert.equal(body.error, 'board_too_large');
  assert.match(body.detail, /home section/);
  assert.equal(db.row!.board, before);
});
