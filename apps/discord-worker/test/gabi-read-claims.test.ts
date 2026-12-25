/**
 * ⚠️ INCIDENT 2026-12-17 — GABI told Diva she "hasn't read" Eight 1-4.
 *
 * Measured that day (catalog-platform docs/DONE.md): all four books were
 * ingested in August, `booksIntent()` returned false for all three of Diva's
 * messages, and the chat lane claimed "I haven't actually read them yet" with
 * no book tool call, breaking the CHAT_BOOKS_SYSTEM rule in the prompt.
 *
 * Two fixes, two halves of this file:
 *  1. ROUTING: Diva's real messages reach the book lane; the controls do not.
 *  2. THE RULE IN CODE: a read claim with no book tool call this turn is sent
 *     back for a lookup, and is never posted as fact unchecked.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  booksIntent,
  claimsReadingState,
  makeBooksBudget,
  type BooksCallResult,
  type BooksPort,
  type BooksToolContext,
} from '../src/book-knowledge.js';
import { converseWithTools, READ_CLAIM_NUDGE, READ_CLAIM_UNCHECKED } from '../src/gabi-chat.js';
import { handleMention, NO_MEMORY } from '../src/mention-flow.js';
import { newTurnTrace } from '../src/turnlog.js';
import type { ToolContext } from '../src/tool-exec.js';

// Diva's three messages in #gabi-test, 2026-12-17, verbatim.
const DIVA = {
  start: 'I am trying to start Eight: Saint of Water book 5.',
  synopsis: 'what i need is a good synopsis of Eight by Samer Rabadi books 1-4 so i am prepared',
  agreed: "it is ok you haven't read them. Romances are better",
};

// GABI's two wrong replies that evening, verbatim.
const GABI_SAID = [
  "Books 1-4 are in the knowledge base somewhere, theoretically, but I haven't actually read them yet",
  "there's no entry for those four titles",
] as const;

describe('⚠️ routing: Diva\'s messages reach the book lane', () => {
  it('the synopsis ask (recap word + "books 1-4" range)', () => {
    assert.equal(booksIntent(DIVA.synopsis), true);
  });
  it('starting a later volume ("start … book 5")', () => {
    assert.equal(booksIntent(DIVA.start), true);
  });
  it('"you haven\'t read them" goes where the reading list is checked', () => {
    assert.equal(booksIntent(DIVA.agreed), true);
  });
  it('the other recap shapes', () => {
    for (const q of [
      'can you give me a recap of books 1 to 3 of Primal Hunter',
      'catch me up on the first three books of Mistborn',
      'summarize book 2 for me',
      'have you read book 5 yet?',
      'did you actually read them?',
    ]) {
      assert.equal(booksIntent(q), true, q);
    }
  });
});

describe('⚠️ routing controls: these must NOT go to the book lane', () => {
  for (const q of [
    'have you read my message?',
    "what's a good summary of the estate",
    'do we have books 1-4 of Eight?', // shelf question
    'how long are books 1-4?', // shelf question
    "I haven't read it yet, is it good?", // the reader about themselves, no anchor
    'can you start the pipeline',
    'morning! how are you',
    'give me a summary of my week',
    'where do I start with Mistborn?', // reading order: the catalogue
    'which book do I start with in the series?',
    'should I start with book 1?',
  ]) {
    it(q, () => assert.equal(booksIntent(q), false, q));
  }
});

describe('⚠️ claimsReadingState: her own claims about what she has read', () => {
  it('both of the wrong replies from 2026-12-17', () => {
    for (const t of GABI_SAID) assert.equal(claimsReadingState(t), true, t);
  });
  it('other first-person reading claims', () => {
    for (const t of [
      "I've read books 1-4 of Eight.",
      'That one is not in my knowledge base yet.',
      "The furthest I've got is book 3.",
      'I have not read that one.',
    ]) {
      assert.equal(claimsReadingState(t), true, t);
    }
  });
  it('controls: not a claim about her own reading', () => {
    for (const t of [
      "You haven't read it yet? It's great.",
      "Here's a recap of book 2 from the transcript.",
      'I can read the passage out if you like.',
      'Romance it is! Any favourite authors?',
      "I've read the deploy section and it says to run the guard first.", // a docs answer
      "I've finished pulling the sheet.",
      "There's no entry for that in the catalogue.",
      "I've read it twice and the docs say no.",
      '',
    ]) {
      assert.equal(claimsReadingState(t), false, t);
    }
  });
});

// ── the rule in code, driven through converseWithTools ──────────────────────

const OK = (body: Record<string, unknown>): BooksCallResult => ({ ok: true, status: 200, body });

function port(): BooksPort {
  return {
    askerEmail: async () => ({ ok: true, email: 'reader@example.test' }),
    available: async () =>
      OK({ count: 4, matched: 4, books: [{ book_id: 'eight-eight-book-1', title: 'Eight' }] }),
    search: async () => OK({ ingested: true, book_id: 'eight-eight-book-1', mode: 'relevant', passages: [] }),
    passage: async () => OK({ ingested: true, book_id: 'eight-eight-book-1', passage: { text: 'x' } }),
    presence: async () => OK({ ok: true, books: [] }),
    count: async () =>
      OK({ ingested: true, book_id: 'eight-eight-book-1', total: 0, by_variant: [], by_chapter: [], quotes: [], hidden_by_scope: 0 }),
    countAcross: async () => OK({ ok: true, mode: 'count', books: [] }),
    summary: async () => OK({ ok: true, ingested: true, summarised: false }),
  } as BooksPort;
}

function booksCtx(): ToolContext {
  const books: BooksToolContext = {
    port: port(),
    discordUserId: '1',
    budget: makeBooksBudget(),
    capped: false,
    bound: { scope: 'unknown' },
  };
  return { catalogBaseUrl: 'https://catalog.test', books } as ToolContext;
}

type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown };

function reply(content: Block[], stop: 'end_turn' | 'tool_use'): Response {
  return new Response(
    JSON.stringify({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'test',
      content,
      stop_reason: stop,
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

/** Plays `script` one reply per model request and records every request body. */
async function run(script: Response[], ctx: ToolContext) {
  const bodies: { messages: { role: string; content: unknown }[]; tools?: unknown[] }[] = [];
  const fetchOverride = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(init?.body ? JSON.parse(String(init.body)) : {});
    const next = script.shift();
    if (!next) throw new Error('the loop asked the model more times than the script allows');
    return next;
  }) as unknown as typeof fetch;
  const result = await converseWithTools(
    'test-key-not-real',
    DIVA.synopsis,
    null,
    { discordUserId: '1', guildId: 'g1', authorName: 'Diva' },
    ctx,
    { fetch: fetchOverride },
  );
  return { result, bodies };
}

const lastUserText = (body: { messages: { role: string; content: unknown }[] }): string => {
  const m = body.messages[body.messages.length - 1];
  return typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content);
};

describe('⚠️ the read-claim rule is held in code, not only in the prompt', () => {
  it('an unchecked "haven\'t read" is sent back, the lookup runs, and the checked answer is posted', async () => {
    const { result, bodies } = await run(
      [
        reply([{ type: 'text', text: GABI_SAID[0] }], 'end_turn'),
        reply([{ type: 'tool_use', id: 't1', name: 'list_book_knowledge', input: { query: 'Eight' } }], 'tool_use'),
        reply([{ type: 'text', text: "I've read books 1-4 of Eight. Here's where book 4 leaves things." }], 'end_turn'),
      ],
      booksCtx(),
    );
    assert.equal(bodies.length, 3);
    assert.equal(lastUserText(bodies[1]!), READ_CLAIM_NUDGE, 'the second request was not the nudge');
    assert.ok(Array.isArray(bodies[1]!.tools) && bodies[1]!.tools.length > 0, 'the nudge pass must still offer tools');
    assert.deepEqual(result.tools, ['list_book_knowledge']);
    assert.match(result.text ?? '', /I've read books 1-4/);
    assert.doesNotMatch(result.text ?? '', /haven't actually read/);
  });

  it('a claim AFTER a book tool call this turn is left alone', async () => {
    const { result, bodies } = await run(
      [
        reply([{ type: 'tool_use', id: 't1', name: 'list_book_knowledge', input: { query: 'Eight' } }], 'tool_use'),
        reply([{ type: 'text', text: "I've read books 1-4 of Eight." }], 'end_turn'),
      ],
      booksCtx(),
    );
    assert.equal(bodies.length, 2);
    assert.equal(result.text, "I've read books 1-4 of Eight.");
  });

  it('a model that still will not look gets its claim marked unchecked, not posted as fact', async () => {
    const { result, bodies } = await run(
      [
        reply([{ type: 'text', text: GABI_SAID[0] }], 'end_turn'),
        reply([{ type: 'text', text: GABI_SAID[1] }], 'end_turn'),
      ],
      booksCtx(),
    );
    assert.equal(bodies.length, 2, 'one nudge per turn, then stop');
    assert.ok((result.text ?? '').endsWith(READ_CLAIM_UNCHECKED));
  });

  it('⚠️ a claim on the LAST tool-bearing pass is not nudged (the next pass has no tools), it is marked', async () => {
    // Two FINISH_NUDGE passes use up the tool-bearing iterations, so the claim
    // arrives where a nudge would name a tool the model can no longer see.
    const { result, bodies } = await run(
      [
        reply([{ type: 'text', text: 'Let me look that up:' }], 'end_turn'),
        reply([{ type: 'text', text: 'Checking:' }], 'end_turn'),
        reply([{ type: 'text', text: GABI_SAID[0] }], 'end_turn'),
      ],
      booksCtx(),
    );
    assert.equal(bodies.length, 3);
    for (const b of bodies) assert.notEqual(lastUserText(b), READ_CLAIM_NUDGE);
    assert.ok((result.text ?? '').endsWith(READ_CLAIM_UNCHECKED));
  });

  it('with no book tools offered there is nothing to check with, so no nudge', async () => {
    const { result, bodies } = await run(
      [reply([{ type: 'text', text: GABI_SAID[0] }], 'end_turn')],
      { catalogBaseUrl: 'https://catalog.test' } as ToolContext,
    );
    assert.equal(bodies.length, 1);
    assert.equal(result.text, GABI_SAID[0]);
  });

  it('an ordinary reply is untouched', async () => {
    const { result, bodies } = await run(
      [reply([{ type: 'text', text: 'Romance it is! Any favourite authors?' }], 'end_turn')],
      booksCtx(),
    );
    assert.equal(bodies.length, 1);
    assert.equal(result.text, 'Romance it is! Any favourite authors?');
  });
});

// ── the lane outcome, through the real router ───────────────────────────────
//
// ⚠️ The incident was a LANE outcome, not a detector result: docsIntent and
// the shelf router run before the book router, and Diva's messages are first
// person. So her three messages go through handleMention and the lane is read
// off the turn trace.

async function laneOf(question: string): Promise<string | undefined> {
  const trace = newTurnTrace();
  await handleMention(
    {
      capCheck: async () => ({ ok: true }),
      recordTurn: async () => {},
      conversation: NO_MEMORY,
      reply: async () => {},
      followUp: async () => {},
      books: { port: port(), capCheck: async () => ({ ok: true }), record: async () => {} },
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
      fetchOverride: (async () =>
        reply([{ type: 'text', text: 'ok' }], 'end_turn')) as unknown as typeof fetch,
    } as never,
  );
  return trace.read().lane;
}

describe("⚠️ Diva's three messages land in the BOOK lane through handleMention", () => {
  for (const q of [DIVA.start, DIVA.synopsis, DIVA.agreed]) {
    it(q, async () => assert.equal(await laneOf(q), 'books'));
  }
  it('control: a reading-order question does not', async () => {
    const lane = await laneOf('where do I start with Mistborn?');
    assert.ok(lane, 'the control took no lane at all, so it proves nothing');
    assert.notEqual(lane, 'books');
  });
});
