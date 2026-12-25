/**
 * `book_summary`: how much of a book a recap may tell.
 *
 * The case it was built for is Diva's (#gabi-test, 2026-12-17): "I am trying to
 * start Eight: Saint of Water book 5". Books 1 to 4 whole, and not one word of
 * book 5. Her sentences are used as she typed them, through the real mention
 * path, with a model that asks for every book it can.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  identifyBook,
  recapContext,
  seriesProgress,
  summaryScope,
  summaryToolOn,
  SUMMARY_TOOL_MSG,
} from '../src/book-summary.js';
import {
  BOOKS_BYTES_PER_TURN,
  boundFromQuestion,
  boundForBook,
  deriveBound,
  makeBooksBudget,
  pendingScopeAsk,
  type BooksCallResult,
  type BooksPort,
  type BooksReadState,
  type BooksToolContext,
} from '../src/book-knowledge.js';
import { makeBooksPort } from '../src/book-knowledge-exec.js';
import { parseCatalogCsv, resetCatalogCache } from '../src/catalog-data.js';
import type { Env } from '../src/env.js';
import { GABI_BOOKS_TOOL_NAMES, isGroqEligibleToolName } from '../src/gabi-tools.js';
import { handleMention } from '../src/mention-flow.js';
import { bookIdFromTitle } from '../src/shelf.js';
import { summariesPosture } from '../src/summaries.js';
import { runTool } from '../src/tool-exec.js';

const START = 'I am trying to start Eight: Saint of Water book 5.';
const SYNOPSIS = 'what i need is a good synopsis of Eight by Samer Rabadi books 1-4 so i am prepared';

// The five titles as the live catalogue spells them (read 2026-12-25).
const TITLES = [
  'Eight - Eight, Book 1',
  'The Way of the Hunter - Eight, Book 2',
  'Eight: Undaunted - Eight, Book 3',
  'Eight: New Blood, Old Bones - Eight, Book 4',
  'Eight: The Saint of Water: Eight, Book 5',
];
const CSV = [
  'title,series,series_index_display,series_index_sort,author,narrator,year,genre,duration_hhmm,cover_href,companion_files,desc,library_work_id,library_formats,universe,series_gap',
  ...TITLES.map((t, i) => `"${t}",Eight,${i + 1},${i + 1},Samer Rabadi,N,2024,Fantasy,10:00,,,"blurb",,,,`),
  '"Storm Front","The Dresden Files",1,1,Jim Butcher,N,2000,Fantasy,8:00,,,"blurb",,,,',
  '"Fool Moon","The Dresden Files",2,2,Jim Butcher,N,2001,Fantasy,8:00,,,"blurb",,,,',
].join('\n');
const ROWS = parseCatalogCsv(CSV);
const EIGHT = TITLES.map(bookIdFromTitle);
const OK = (body: Record<string, unknown>): BooksCallResult => ({ ok: true, status: 200, body });

/** Answers the way the real route does: no text at all without a bound. */
function port(asked: [string, Record<string, string>][], over: Partial<BooksPort> = {}): BooksPort {
  return {
    askerEmail: async () => ({ ok: true, email: 'reader@example.test' }),
    available: async () => OK({ count: 5, matched: 5, books: EIGHT.map((id) => ({ book_id: id })) }),
    summary: async (_e, id, params) => {
      asked.push([id, params]);
      const n = EIGHT.indexOf(id) + 1;
      return OK({
        ok: true, ingested: true, summarised: true, book_id: id,
        whole_book: params.scope === 'whole_book' ? `PLOT-${n}` : null,
        sections:
          params.scope === 'through_chapter'
            ? [{ first_chapter: 1, last_chapter: 9, first_chapter_title: 'One', last_chapter_title: 'Nine', summary: `PART-${n}` }]
            : [],
        hidden_by_scope: params.scope === 'through_chapter' ? 3 : 0,
      });
    },
    ...over,
  } as BooksPort;
}

// ── what they said ──────────────────────────────────────────────────────────

describe('⚠️ where somebody says they are', () => {
  const cases: [string, string | null][] = [
    [START, 'starting 5'],
    [SYNOPSIS, 'starting 5'],
    ["I'm about to start book 5, catch me up", 'starting 5'],
    ['I’m starting book three of Cradle', 'starting 3'],
    ['what happened before book 5?', 'starting 5'],
    ['get me ready for book 5', 'starting 5'],
    ["I just finished book 4 and I'm about to start book 5", 'starting 5'],
    ["I'm starting books 5 and 6 this week", 'starting 5'],
    ["I'm on book 3 of Eight, recap please", 'on 3'],
    ["I'm halfway through book 3", 'on 3'],
    ['recap up to chapter 12 of book 3', 'on 3'],
    ['I just finished book 2, remind me how it ended', 'finished 2'],
    ["I've read books 1-4", 'finished 4'],
    ["I've read books 1 and 3", 'finished 1'],
    // Naming a book is not saying you have read it, and neither is any of this.
    ['recap book 4 for me', null],
    ['summarize books 1-4', null],
    ["I haven't finished book 3 yet", null],
    ["I haven't even started book 3", null],
    ['have you finished book 3?', null],
    ['should I start with book 3?', null],
    ["I'm interested in book 5", null],
    ['once I have read book 5 I will tell you', null],
    ['start me off. what is book 5 about?', null],
    ['', null],
  ];
  for (const [said, want] of cases) {
    it(`${JSON.stringify(said)} → ${want}`, () => {
      const p = seriesProgress(said);
      assert.equal(p && `${p.kind} ${p.volume}`, want);
    });
  }
});

describe('⚠️ which turns are offered it', () => {
  it('a recap is, and ordinary book talk is not', () => {
    for (const q of [START, SYNOPSIS, 'recap book 2', 'what happened in Undaunted?', 'remind me who died']) {
      assert.ok(recapContext(q, []), q);
    }
    for (const q of ["what's Jake's stat sheet at the end of book 9", 'how often does Carl say goddammit', 'who narrates Eight?', 'morning!']) {
      assert.equal(recapContext(q, []), undefined, q);
    }
  });

  it('an earlier message gives the volume, this one always wins, and a stated scope is not overruled', () => {
    const history = [{ role: 'user', text: START }, { role: 'assistant', text: "I'm on book 9 myself" }];
    assert.equal(recapContext('ok give me the recap', history)?.progress?.volume, 5);
    assert.equal(recapContext("recap please, I'm on book 3", history)?.progress?.volume, 3);
    assert.equal(recapContext("I've finished it, recap the lot", history)?.progress, null);
    assert.equal(recapContext('recap please', [{ role: 'assistant', text: START }])?.progress, null, 'her own words are not theirs');
  });
});

// ── the decision ────────────────────────────────────────────────────────────

describe('⚠️ how much of each book', () => {
  /** One question against all five books, as `1:whole 2:… `. */
  const plan = (
    question: string,
    opts: { history?: string[]; rated?: number[]; rows?: typeof ROWS; ids?: string[] } = {},
  ) => {
    const rows = opts.rows ?? ROWS;
    const recap = recapContext(question, (opts.history ?? []).map((text) => ({ role: 'user', text })));
    const turn = boundFromQuestion(question);
    const state: BooksReadState = {
      ok: true, displayName: 'Diva',
      reviews: (opts.rated ?? []).map((n) => ({ bookId: EIGHT[n - 1]!, displayName: 'diva', rating: '5' })),
    };
    return (opts.ids ?? EIGHT).map((bookId) => {
      const s = summaryScope({
        rows, book: identifyBook(rows, bookId), question,
        progress: recap?.progress ?? null, about: recap?.about ?? [], turn, ladder: boundForBook(turn, state, bookId),
      });
      if (s.serve === 'ask') return 'ask';
      if (s.serve === 'nothing') return s.why;
      return s.bound.scope === 'through_chapter' ? `ch${s.bound.chapter}` : s.bound.scope;
    }).join(' ');
  };
  const W = 'whole_book';

  it('Diva: books 1-4 whole, and nothing of book 5', () => {
    assert.equal(plan(START), `${W} ${W} ${W} ${W} not_started`);
    assert.equal(plan(SYNOPSIS), `${W} ${W} ${W} ${W} not_started`);
    assert.equal(plan('give me the recap then', { history: [START] }), `${W} ${W} ${W} ${W} not_started`);
  });

  it('even if she also says she finished them, or once rated book 5', () => {
    assert.equal(plan("I've finished them all so far and I'm about to start Eight book 5, recap", { rated: [5] }), `${W} ${W} ${W} ${W} not_started`);
  });

  it('in the middle of a book: earlier ones whole, that one to the chapter before, later ones nothing', () => {
    assert.equal(plan("I'm on chapter 12 of book 3 of Eight, catch me up"), `${W} ${W} ch11 ahead ahead`);
    assert.equal(plan("I'm on book 3 of Eight, catch me up"), `${W} ${W} ask ahead ahead`);
  });

  it('having finished one says nothing about the next', () => {
    assert.equal(plan('I just finished book 2 of Eight, recap it'), `${W} ${W} ahead ahead ahead`);
  });

  it('with nothing said it asks, except for a book they rated', () => {
    assert.equal(plan('recap Eight for me', { rated: [1, 2] }), `${W} ${W} ask ask ask`);
    assert.equal(plan('recap book 4 of Eight'), 'ask ask ask ask ask');
  });

  it('an endpoint is about the book it names, not the ones after it', () => {
    assert.equal(plan('recap Eight up to the end of book 4'), `${W} ${W} ${W} ${W} ahead`);
    assert.equal(plan("I've finished the series, recap it"), Array(5).fill(W).join(' '));
  });

  it('⚠️ a volume number about ANOTHER series unlocks nothing here', () => {
    assert.equal(plan("I'm about to start the Dresden Files book 5, recap"), 'ask ask ask ask ask');
  });

  // The Expanse, as it would be catalogued.
  const WITH_EXPANSE = parseCatalogCsv(
    [CSV, ...[1, 2, 3, 4, 5].map((n) => `"Expanse Title ${n}","The Expanse",${n},${n},J,N,2011,SF,9:00,,,"b",,,,`)].join('\n'),
  );
  const EXPANSE = [1, 2, 3, 4, 5].map((n) => `expanse-title-${n}`);
  const START5 = "I'm about to start book 5, catch me up";
  const NONE = 'ask ask ask ask ask';
  const FOUR = `${W} ${W} ${W} ${W} not_started`;

  it('⚠️ a number with no series named anywhere unlocks no series at all', () => {
    assert.equal(plan(START5, { rows: WITH_EXPANSE }), NONE);
    assert.equal(plan(START5, { rows: WITH_EXPANSE, ids: EXPANSE }), NONE);
    // An earlier turn that is about it without naming it is not a naming.
    const history = ['who is the captain of the Rocinante?'];
    assert.equal(plan(START5, { rows: WITH_EXPANSE, ids: EXPANSE, history }), NONE);
    // A rating is still evidence of its own.
    assert.equal(plan(START5, { rated: [1] }), `${W} ask ask ask ask`);
  });

  it('⚠️ the number belongs to the series last named before it, and to no other', () => {
    const history = ['tell me about The Expanse'];
    assert.equal(plan(START5, { rows: WITH_EXPANSE, ids: EXPANSE, history }), FOUR);
    assert.equal(plan(START5, { rows: WITH_EXPANSE, history }), NONE, 'Eight was never mentioned');
    const moved = ['tell me about The Expanse', 'and now what about Eight, is it good?'];
    assert.equal(plan(START5, { rows: WITH_EXPANSE, ids: EXPANSE, history: moved }), NONE);
    assert.equal(plan(START5, { rows: WITH_EXPANSE, history: moved }), FOUR);
  });

  it('⚠️ a series named AFTER the number does not inherit it', () => {
    const history = [START5];
    assert.equal(plan('recap The Expanse for me', { rows: WITH_EXPANSE, ids: EXPANSE, history }), NONE);
    assert.equal(plan('recap The Expanse for me', { rows: WITH_EXPANSE, ids: EXPANSE, history: [START] }), NONE);
  });

  it('⚠️ two series in one sentence: it asks, because the number could be either’s', () => {
    const q = "I finished The Expanse book 2 and I'm about to start Eight book 5, recap";
    assert.equal(plan(q, { rows: WITH_EXPANSE, ids: EXPANSE }), NONE);
    assert.equal(plan(q, { rows: WITH_EXPANSE }), NONE);
  });

  it('⚠️ a series whose name contains another’s does not unlock the other', () => {
    const rows = parseCatalogCsv(
      [CSV, '"The Final Empire",Mistborn,1,1,B,N,2006,F,9:00,,,"b",,,,', '"The Alloy of Law","Mistborn: The Wax and Wayne Series",1,1,B,N,2011,F,9:00,,,"b",,,,'].join('\n'),
    );
    const q = "I'm about to start Mistborn: The Wax and Wayne Series book 2, recap";
    assert.equal(plan(q, { rows, ids: ['the-final-empire', 'the-alloy-of-law'] }), `ask ${W}`);
  });

  it('⚠️ with no catalogue it can only ask', () => {
    assert.equal(plan(START, { rows: [] }), 'ask ask ask ask ask');
  });
});

// ── the tool, and the whole path ────────────────────────────────────────────

const csvFetch = (async () => new Response(CSV, { headers: { 'content-type': 'text/csv' } })) as unknown as typeof fetch;

function ctx(question: string, p: BooksPort, over: Partial<BooksToolContext> = {}) {
  resetCatalogCache();
  const recap = recapContext(question, []);
  const books: BooksToolContext = {
    port: p, discordUserId: '1', budget: makeBooksBudget(), capped: false, bound: deriveBound(question),
    ...(recap ? { recap } : {}), ...over,
  };
  return { catalogBaseUrl: 'https://catalog.test', fetchOverride: csvFetch, books };
}
type Out = { books: { book_id: string; status: string; summary?: string; sections?: unknown[]; say?: string }[]; note: string; say?: string; error?: string };
const run = async (question: string, ids: string[], p: BooksPort, over: Partial<BooksToolContext> = {}) => {
  const c = ctx(question, p, over);
  const out = await runTool('book_summary', { bookIds: ids }, c);
  return { out, result: out.result as Out, budget: c.books.budget };
};

describe('the tool', () => {
  it('is a books tool, read-only, and kept off Groq', () => {
    assert.ok((GABI_BOOKS_TOOL_NAMES as readonly string[]).includes('book_summary'));
    assert.equal(isGroqEligibleToolName('book_summary'), false);
  });

  it('⚠️ never even asks the shelf for a book it may not tell', async () => {
    const asked: [string, Record<string, string>][] = [];
    const { result } = await run(START, EIGHT, port(asked));
    assert.deepEqual(asked.map(([id, p]) => [EIGHT.indexOf(id) + 1, p]), [1, 2, 3, 4].map((n) => [n, { scope: 'whole_book' }]));
    assert.deepEqual(result.books.map((b) => b.summary ?? b.status), ['PLOT-1', 'PLOT-2', 'PLOT-3', 'PLOT-4', 'not_started']);
    assert.match(result.note, /NOTHING about what happens in a book marked not_started/);
  });

  it('the book they are in comes back in parts, and says something was held back', async () => {
    const { result } = await run("I'm on chapter 12 of book 3 of Eight, recap", [EIGHT[2]!], port([]));
    assert.equal(result.books[0]!.status, 'up_to_where_they_are');
    assert.match(JSON.stringify(result.books[0]), /PART-3.*"more_was_held_back":true/);
    assert.match(result.note, /Say where your recap stops/);
  });

  it('⚠️ its question is one she recognises the answer to', async () => {
    const { result } = await run('recap Eight for me', [EIGHT[0]!], port([]));
    assert.equal(result.books[0]!.say, SUMMARY_TOOL_MSG.ask);
    const carry = pendingScopeAsk([
      { role: 'user', text: 'recap book 1 of Eight for me' },
      { role: 'assistant', text: SUMMARY_TOOL_MSG.ask },
    ]);
    assert.equal(carry?.question, 'recap book 1 of Eight for me');
  });

  it('a rating counts as finished, and she says so', async () => {
    const readState = async (): Promise<BooksReadState> => ({
      ok: true, displayName: 'Diva', reviews: [{ bookId: EIGHT[0]!, displayName: 'Diva', rating: 4 }],
    });
    const { result } = await run('recap Eight for me', [EIGHT[0]!], port([]), { readState });
    assert.equal(result.books[0]!.summary, 'PLOT-1');
    assert.match(result.note, /you rated this one/);
  });

  it('no summary yet, and a stale one, both send her to the text and never to "I have not read it"', async () => {
    const p = port([], {
      summary: async (_e, id) =>
        id === EIGHT[0]
          ? OK({ ok: true, ingested: true, summarised: false, detail: 'nobody has written it' })
          : { ok: false, status: 409, body: { error: 'summary_version_mismatch' }, message: 'older copy' },
    });
    const { out, result } = await run(START, EIGHT.slice(0, 2), p);
    assert.equal(out.isError, false);
    assert.deepEqual(result.books.map((b) => b.status), ['no_summary_yet', 'no_usable_summary']);
    assert.match(result.note, /use search_book_text.*Never say you have not read it/);
  });

  it('a refused reader hears the estate’s own sentence', async () => {
    const p = port([], { summary: async () => ({ ok: false, status: 403, body: null, message: 'No ebooks grant.' }) });
    const { out, result } = await run(START, EIGHT, p);
    assert.equal(out.isError, true);
    assert.equal(result.say, 'No ebooks grant.');
  });

  it('four full-size summaries fit one turn; what does not fit is said, not cut', async () => {
    const sized = (n: number) =>
      port([], { summary: async () => OK({ ingested: true, summarised: true, whole_book: 'x'.repeat(n) }) });
    const normal = await run(START, EIGHT, sized(9000));
    assert.equal(normal.result.books.filter((b) => b.summary).length, 4);
    const huge = await run(START, EIGHT, sized(20_000));
    assert.deepEqual(huge.result.books.map((b) => b.status), ['whole_book', 'whole_book', 'did_not_fit', 'did_not_fit', 'not_started']);
    assert.ok(huge.budget.spent().bytes <= BOOKS_BYTES_PER_TURN);
  });

  it('is refused in words when it was not offered, or is asked for nothing or too much', async () => {
    assert.equal((await run('morning', EIGHT, port([]))).result.error, 'not_offered');
    assert.equal((await run(START, [], port([]))).result.error, 'no_books');
    assert.equal((await run(START, Array.from({ length: 7 }, (_, i) => `b${i}`), port([]))).result.error, 'too_many_books');
  });

  it('⚠️ the read goes out as the ASKER, on the books token, to the reader’s route', async () => {
    const original = globalThis.fetch;
    const seen: { url: string; headers: Headers }[] = [];
    globalThis.fetch = (async (u: string, init: RequestInit) => {
      seen.push({ url: String(u), headers: new Headers(init.headers) });
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;
    try {
      const p = makeBooksPort({ FIREBASE_SERVICE_ACCOUNT: '{}', ESTATE_APP_TOKEN_BOOKS: 'books', ESTATE_APP_TOKEN_SUMMARIES: 'job' } as Env)!;
      await p.summary('reader@example.test', 'a-book', { scope: 'whole_book' });
    } finally {
      globalThis.fetch = original;
    }
    assert.equal(seen[0]!.url, 'https://audiobook-api.heygabi.ai/api/book/a-book/summary?scope=whole_book');
    assert.equal(seen[0]!.headers.get('authorization'), 'Bearer books');
    assert.equal(seen[0]!.headers.get('x-estate-on-behalf-of'), 'reader@example.test');
  });
});

describe('⚠️ the whole path: a typed message, a greedy model, and what reaches it', () => {
  async function mention(question: string, summaryToolEnabled: boolean, history: { role: 'user' | 'assistant'; text: string }[] = []) {
    resetCatalogCache();
    const bodies: string[] = [];
    const reply = (content: unknown[], stop: string) =>
      Response.json({ id: 'm', type: 'message', role: 'assistant', model: 't', content, stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 } });
    const fetchOverride = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('catalog.csv')) return csvFetch(url);
      const body = String(init?.body ?? '');
      bodies.push(body);
      if (!body.includes('"tools"') || body.includes('tool_result')) return reply([{ type: 'text', text: 'Here you go.' }], 'end_turn');
      return reply([{ type: 'tool_use', id: 't1', name: 'book_summary', input: { bookIds: EIGHT } }], 'tool_use');
    }) as unknown as typeof fetch;
    await handleMention(
      {
        capCheck: async () => ({ ok: true }),
        recordTurn: async () => {},
        conversation: { load: async () => ({ turns: history.map((h) => ({ ...h, at: Date.now() })), pending: null }), save: async () => {} },
        reply: async () => {},
        followUp: async () => {},
        books: { port: port([]), capCheck: async () => ({ ok: true }), record: async () => {} },
      } as never,
      { kind: 'ask', question, authorId: '1', authorName: 'Diva', guildId: 'g', channelId: 'c', messageId: 'm', surface: 'discord_channel', via: 'mention' } as never,
      {
        indexBaseUrl: 'https://index.test', panelUrl: 'https://p.test/', catalogBaseUrl: 'https://catalog.test',
        anthropicKey: 'test-key-not-real', booksEnabled: true, summaryToolEnabled, fetchOverride,
      } as never,
    );
    return { bodies, offered: bodies.some((b) => b.includes('"name":"book_summary","description"')) };
  }

  for (const q of [START, SYNOPSIS]) {
    it(JSON.stringify(q), async () => {
      const { bodies, offered } = await mention(q, true);
      assert.ok(offered);
      const answered = bodies.find((b) => b.includes('tool_result')) ?? '';
      for (const n of [1, 2, 3, 4]) assert.ok(answered.includes(`PLOT-${n}`), `book ${n} is missing`);
      assert.ok(!answered.includes('PLOT-5') && !answered.includes('PART-5'), 'book 5 leaked');
    });
  }

  it('the volume carries from her last message to this one', async () => {
    const { bodies } = await mention('yes please, a recap of the earlier books', true, [
      { role: 'user', text: START },
      { role: 'assistant', text: 'Exciting! Want a recap first?' },
    ]);
    const answered = bodies.find((b) => b.includes('tool_result')) ?? '';
    assert.ok(answered.includes('PLOT-4') && !answered.includes('PLOT-5'));
  });

  it('⚠️ with GABI_SUMMARY_TOOL not on, nothing about her turns changes', async () => {
    const { bodies, offered } = await mention(START, false);
    assert.equal(offered, false);
    assert.ok(!bodies.some((b) => b.includes('You also have book_summary this turn')));
  });
});

describe('⚠️ using summaries and writing them are two switches', () => {
  it('neither moves the other, in either direction', () => {
    assert.equal(summaryToolOn({ GABI_SUMMARY_TOOL: 'on', GABI_SUMMARIES: 'off' } as Env), true, 'the job is off');
    assert.equal(summaryToolOn({ GABI_SUMMARY_TOOL: 'off', GABI_SUMMARIES: 'on' } as Env), false, 'the job is on');
    assert.equal(summariesPosture({ GABI_SUMMARY_TOOL: 'on' } as Env), 'off', 'the tool cannot start the spending');
    for (const v of [undefined, '', 'true', '1', 'shadow']) assert.equal(summaryToolOn({ GABI_SUMMARY_TOOL: v }), false);
  });

  it('both ways into a turn read the tool’s own switch', () => {
    for (const f of ['gateway.ts', 'conversation-flow.ts']) {
      const source = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
      assert.match(source, /summaryToolEnabled: summaryToolOn\((?:this\.)?env\)/, f);
    }
    const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
    // Turned on by the owner 2026-12-25 ("Just run it").
    assert.match(toml, /^GABI_SUMMARY_TOOL = "on"\r?$/m);
  });
});
