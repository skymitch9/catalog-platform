/**
 * ⚠️ OWNER ASK 2026-12-24 — "I want to be able to ask about any series and it
 * be able to help me with info given".
 *
 * Measured that day: most series questions went to the general chat lane with
 * a shelf-search grounding and left the facts to the model's three tool
 * rounds. A question naming a catalogued series now carries a SERIES BRIEF,
 * fetched before the model is asked. These tests pin:
 *   1. recognition: the catalogue's own series names, not a word list;
 *   2. the brief: order, read status from THIS turn, blurbs inside the bound;
 *   3. the flow: lane `chat_series`, the brief reaches the model, and a read
 *      claim made from a fully checked brief is not sent back.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCatalogCsv, resetCatalogCache, seriesNamedIn, seriesVolumes, BLURB_MAX } from '../src/catalog-data.js';
import { reachedVolume, seriesBrief, statusFromTitles, titleMatch, type SeriesReadState } from '../src/series-brief.js';
import { handleMention, NO_MEMORY } from '../src/mention-flow.js';
import { newTurnTrace } from '../src/turnlog.js';
import { READ_CLAIM_NUDGE } from '../src/gabi-chat.js';
import type { BooksCallResult, BooksPort } from '../src/book-knowledge.js';

const HEADER =
  'title,series,series_index_display,series_index_sort,author,narrator,year,genre,duration_hhmm,cover_href,companion_files,desc,library_work_id,library_formats,universe,series_gap';
const row = (title: string, series: string, n: number, desc: string) =>
  `"${title}","${series}",${n},${n},"Samer Rabadi","N. Reader",2024,Fantasy,10:00,,,"${desc}",,,,`;

const CSV = [
  HEADER,
  row('Eight', 'Eight', 1, 'Book one blurb: a boy and a blade.'),
  row('The Way of the Hunter', 'Eight', 2, 'Book two blurb: after the siege of the city.'),
  row('Undaunted', 'Eight', 3, 'Book three blurb: the betrayal at the gate.'),
  row('New Blood, Old Bones', 'Eight', 4, 'Book four blurb: the death of the mentor.'),
  row('The Saint of Water', 'Eight', 5, 'Book five blurb: everything is revealed.'),
  row('Storm Front', 'The Dresden Files', 1, 'A wizard in Chicago.'),
  row('Fool Moon', 'The Dresden Files', 2, 'Werewolves.'),
  row('The Final Empire', 'Mistborn', 1, 'Ash falls.'),
  row('The Alloy of Law', 'Mistborn: The Wax and Wayne Series', 1, 'A lawman returns.'),
  row('Unsouled', 'Cradle', 1, 'A boy with no future.'),
].join('\n');

const ROWS = parseCatalogCsv(CSV);

describe('⚠️ seriesNamedIn: the catalogue is the vocabulary', () => {
  const cases: [string, string | null][] = [
    ['which Eight books have you read?', 'Eight'],
    ['tell me about the Dresden Files', 'The Dresden Files'],
    ['help me with the dresden files series', 'The Dresden Files'],
    ['where do I start with Mistborn?', 'Mistborn'],
    ['what is the Mistborn: The Wax and Wayne Series about', 'Mistborn: The Wax and Wayne Series'],
    ['is the cradle series any good', 'Cradle'], // lower-case one-word name, but "series" is said
    // controls
    ["I've got eight books on my list", null], // the ordinary word
    ['rock the cradle gently', null],
    ['Cradle was great, thanks', null], // first word of the message
    ['I liked it. Cradle next?', null], // first word of a sentence
    ['have you read Cradle?', 'Cradle'], // capitalised mid-sentence
    ['morning! how are you', null],
    ['', null],
  ];
  for (const [q, want] of cases) {
    it(`${JSON.stringify(q)} → ${want}`, () => assert.equal(seriesNamedIn(ROWS, q), want));
  }
});

describe('the catalogue row keeps a CLIPPED blurb', () => {
  it('desc is kept and clipped to BLURB_MAX', () => {
    const long = parseCatalogCsv([HEADER, row('Long', 'Long Series', 1, 'x'.repeat(BLURB_MAX * 3))].join('\n'));
    assert.equal(long[0]!.blurb.length, BLURB_MAX);
    assert.equal(ROWS[0]!.blurb, 'Book one blurb: a boy and a blade.');
  });
});

describe('⚠️ the brief: order, read status, and blurbs only inside the bound', () => {
  const eight = seriesVolumes(ROWS, 'Eight')!;
  const read: SeriesReadState = {
    ok: true,
    statusOf: (t) => (t === 'The Saint of Water' ? 'not_read' : t === 'Undaunted' ? 'unchecked' : 'read'),
  };

  it('lists every volume in order with this turn\'s read status', () => {
    const b = seriesBrief(eight, read, 'which Eight books have you read?');
    const order = ['Eight', 'The Way of the Hunter', 'Undaunted', 'New Blood, Old Bones', 'The Saint of Water'];
    let at = -1;
    for (const t of order) {
      const i = b.indexOf(`. ${t} —`);
      assert.ok(i > at, `${t} out of order`);
      at = i;
    }
    assert.match(b, /1\. Eight — Samer Rabadi · READ/);
    assert.match(b, /5\. The Saint of Water — Samer Rabadi · NOT read yet/);
    assert.match(b, /3\. Undaunted — Samer Rabadi · not checked/, 'an unchecked volume must never read as unread');
  });

  it('⚠️ SPOILERS: with no position named, only the first blurb is shown', () => {
    const b = seriesBrief(eight, read, 'tell me about the Eight series');
    assert.match(b, /a boy and a blade/);
    for (const later of ['after the siege', 'betrayal at the gate', 'death of the mentor', 'everything is revealed']) {
      assert.ok(!b.includes(later), `a later blurb leaked: ${later}`);
    }
    assert.match(b, /Ask which book they are on/);
  });

  it('⚠️ SPOILERS: "about to start book 5" shows blurbs 1-5, and a "book 2" ask shows only 1-2', () => {
    const five = seriesBrief(eight, read, 'I am about to start Eight book 5, catch me up');
    assert.match(five, /everything is revealed/);
    const two = seriesBrief(eight, read, 'I am on Eight book 2');
    assert.match(two, /after the siege/);
    assert.ok(!two.includes('betrayal at the gate'));
  });

  it('a reading list that could not be read is said, never guessed', () => {
    const b = seriesBrief(eight, { ok: false, why: 'unavailable' }, 'which Eight books have you read?');
    assert.ok(!/· READ|NOT read yet/.test(b));
    assert.match(b, /could not be read just now/);
  });

  it('reachedVolume', () => {
    assert.equal(reachedVolume('about to start book 5'), 5);
    assert.equal(reachedVolume('what is it about'), null);
  });

  it('⚠️ titleMatch: a series name inside ANOTHER volume\'s title is never a match', () => {
    assert.equal(titleMatch('Storm Front', 'Storm Front: The Dresden Files, Book 1'), 'same');
    assert.equal(titleMatch('Eight', 'Eight'), 'same');
    assert.equal(titleMatch('Eight', 'The Way of the Hunter: Eight, Book 2'), 'maybe');
    assert.equal(titleMatch('Fool Moon', 'Storm Front'), 'none');
    // book 2 read must not make book 1 read, and must not make it UNREAD either
    assert.equal(statusFromTitles('Eight', ['The Way of the Hunter: Eight, Book 2']), 'unchecked');
    assert.equal(statusFromTitles('Eight', ['Eight', 'The Way of the Hunter: Eight, Book 2']), 'read');
    assert.equal(statusFromTitles('The Saint of Water', ['Storm Front']), 'not_read');
  });
});

// ── the flow, through handleMention ─────────────────────────────────────────

const OK = (body: Record<string, unknown>): BooksCallResult => ({ ok: true, status: 200, body });

/** Knowledge base: Eight 1-4 read, 5 not. The series-name query returns only
 *  the two whose titles carry the series name, like the real fuzzy route can. */
function eightPort(calls: string[]): BooksPort {
  const KB = ['Eight', 'The Way of the Hunter', 'Undaunted', 'New Blood, Old Bones'];
  return {
    askerEmail: async () => ({ ok: true, email: 'reader@example.test' }),
    available: async (_email: string, q: string) => {
      calls.push(q);
      const hits = q === 'Eight' ? ['Eight'] : KB.filter((t) => t === q);
      return OK({ count: 1450, matched: hits.length, books: hits.map((t) => ({ book_id: t, title: t })) });
    },
    search: async () => OK({ ingested: true, passages: [] }),
    passage: async () => OK({ ingested: true, passage: { text: 'x' } }),
    presence: async () => OK({ ok: true, books: [] }),
    count: async () => OK({ ingested: true, total: 0 }),
    countAcross: async () => OK({ ok: true, books: [] }),
  } as unknown as BooksPort;
}

function modelReply(text: string): Response {
  return new Response(
    JSON.stringify({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'test',
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

async function ask(question: string, modelSays: string) {
  resetCatalogCache();
  const trace = newTurnTrace();
  const calls: string[] = [];
  const modelBodies: string[] = [];
  const said: string[] = [];
  const fetchOverride = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('catalog.csv')) return new Response(CSV, { status: 200, headers: { 'content-type': 'text/csv' } });
    const body = init?.body ? String(init.body) : '';
    modelBodies.push(body);
    // classifyIntent asks first; answer it as a question.
    if (body.includes('"tools"') || modelBodies.length > 1) return modelReply(modelSays);
    return modelReply('question');
  }) as unknown as typeof fetch;
  await handleMention(
    {
      capCheck: async () => ({ ok: true }),
      recordTurn: async () => {},
      conversation: NO_MEMORY,
      reply: async (c: string) => {
        said.push(c);
      },
      followUp: async (c: string) => {
        said.push(c);
      },
      books: { port: eightPort(calls), capCheck: async () => ({ ok: true }), record: async () => {} },
    } as never,
    {
      kind: 'ask',
      question,
      authorId: '1234',
      authorName: 'Diva',
      guildId: 'g1',
      channelId: 'c1',
      messageId: 'm1',
      surface: 'discord_channel',
      via: 'mention',
    } as never,
    {
      indexBaseUrl: 'https://index.test',
      panelUrl: 'https://padhard.heygabi.ai/',
      catalogBaseUrl: 'https://catalog.test',
      anthropicKey: 'test-key-not-real',
      booksEnabled: true,
      trace,
      fetchOverride,
    } as never,
  );
  return { lane: trace.read().lane, calls, modelBodies, said };
}

describe('⚠️ the flow: a series question is grounded with the brief', () => {
  it('"which Eight books have you read?" → chat_series, every volume checked, the brief reaches the model', async () => {
    const r = await ask('which Eight books have you read?', "I've read books 1-4 of Eight; book 5 not yet.");
    assert.equal(r.lane, 'chat_series');
    // one series query, then a title query for each volume it missed
    assert.equal(r.calls[0], 'Eight');
    assert.deepEqual(new Set(r.calls.slice(1)), new Set(['The Way of the Hunter', 'Undaunted', 'New Blood, Old Bones', 'The Saint of Water']));
    const toModel = r.modelBodies.find((b) => b.includes('SERIES BRIEF')) ?? '';
    assert.ok(toModel, 'the brief never reached the model');
    assert.match(toModel, /New Blood, Old Bones — Samer Rabadi · READ/);
    assert.match(toModel, /The Saint of Water — Samer Rabadi · NOT read yet/);
    // ⚠️ a read claim made from a FULLY checked brief is not sent back
    assert.ok(!r.modelBodies.some((b) => b.includes(READ_CLAIM_NUDGE)));
    assert.ok(r.said.some((m) => m.includes("I've read books 1-4")));
  });

  it('a question naming no catalogued series is untouched', async () => {
    const r = await ask('what is The Expanse series about', 'That one is not on the shelf.');
    assert.notEqual(r.lane, 'chat_series');
    assert.deepEqual(r.calls, []);
  });
});
