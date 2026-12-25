/**
 * **`book_summary`: which summary a reader may have, decided in code**
 * (design: `docs/info/gabi-book-summaries-design.md` §4).
 *
 * | The book is | They get |
 * |---|---|
 * | an earlier volume than the one they say they are on or about to start | the whole-book summary |
 * | one they say they finished, or have rated | the whole-book summary |
 * | the one they are in | only the sections inside the chapter they named |
 * | the one they are about to start, or a later one | nothing |
 * | anything else | nothing, and a question: how far have you got? |
 *
 * ⚠️ The model chooses which books to ask about. It never chooses how much of one
 * to see: a model asked to pick a spoiler scope picks the generous one. A summary
 * is worse than a passage here, because it is nothing but the plot.
 *
 * ⚠️ A volume NUMBER is safe to take from an earlier message in the same
 * conversation, where a chunk position is not: "book 5" means the same thing
 * whatever happens to the text. It is still read again from their own words every
 * turn, never stored, and this turn's words always win.
 */

import {
  boundParams,
  boundFromQuestion,
  BOOKS_MSG,
  type BooksCallResult,
  type BooksToolContext,
  type QuestionBound,
} from './book-knowledge.js';
import { fold, foldNoArticle, seriesNamedIn, type CatalogRow } from './catalog-data.js';
import { reachedVolume } from './series-brief.js';
import { bookIdFromTitle } from './shelf.js';

/** ⚠️ Affirmative-only, and its own lever: the job that WRITES summaries spends
 *  money, reading them does not, so neither switch may move the other. */
export function summaryToolOn(env: { GABI_SUMMARY_TOOL?: string }): boolean {
  return (env.GABI_SUMMARY_TOOL ?? '').trim().toLowerCase() === 'on';
}

/** Books per call. A series arc, and it matches the other multi-book tools. */
export const BOOK_SUMMARY_MAX = 6;

// ---------------------------------------------------------------------------
// Where they say they are in a series
// ---------------------------------------------------------------------------

export interface SeriesProgress {
  kind: 'starting' | 'on' | 'finished';
  volume: number;
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const NUM = `(?:\\d{1,2}|${WORDS.slice(1).join('|')})`;
/** "book 5", "books 1-4". Stays inside one clause: a number in the next one is
 *  usually about something else. */
const VOLUMES = `[^,;.?!]{0,60}?\\b(?:books?|volumes?|vols?\\.?|parts?)\\s*#?\\s*(${NUM})\\b(?:\\s*(-|–|—|to|through|thru|and|&)\\s*(${NUM})\\b)?`;

const STARTING = [
  `\\b(?:trying\\s+to|about\\s+to|going\\s+to|gonna|getting\\s+ready\\s+to|ready\\s+to|want\\s+to|wanna|planning\\s+to|before\\s+i|i'm(?:\\s+just|\\s+now)?|i\\s+am(?:\\s+just|\\s+now)?|i'll|before)\\s+(?:start|starting|begin|beginning|read|get\\s+into|jump\\s+into|dive\\s+into|move\\s+on\\s+to|pick\\s+up)\\b${VOLUMES}`,
  `\\b(?:before|(?:ready|prepared?|preparing|prep|prepping)\\s+for)\\b${VOLUMES}`,
];
const ON = [
  `\\b(?:i'm|i\\s+am)\\s+(?:(?:currently|now|still|just|only|about|halfway|partway|midway|\\d{1,3}%)\\s+)*(?:on|in|into|through|reading|in\\s+the\\s+middle\\s+of)\\b${VOLUMES}`,
  `\\bi(?:'ve|\\s+have)?\\s+(?:just\\s+)?started\\b${VOLUMES}`,
  `\\bchapter\\s+\\d{1,3}\\s+(?:of|in)\\b${VOLUMES}`,
];
const FINISHED = [
  `\\b(?:just\\s+|already\\s+)?finished\\b${VOLUMES}`,
  `\\bi(?:'ve|\\s+have)?\\s+(?:just\\s+|already\\s+)?(?:read|completed)\\b${VOLUMES}`,
];

/** "I haven't finished book 3", "should I start with book 3", "have you finished
 *  book 3": the words are there and the claim is not. */
const NOT_A_CLAIM = /\b(?:not|never|\w+n't|if|should|once|when|until|you|unless)\b[^,;.?!]{0,30}$/i;

const toNumber = (s: string): number => (/^\d/.test(s) ? Number(s) : WORDS.indexOf(s.toLowerCase()));

function volumeIn(text: string, patterns: readonly string[], take: 'first' | 'last'): number | null {
  for (const p of patterns) {
    for (const m of text.matchAll(new RegExp(p, 'gi'))) {
      if (NOT_A_CLAIM.test(text.slice(0, m.index))) continue;
      const a = toNumber(m[1] as string);
      const b = m[3] ? toNumber(m[3]) : a;
      // "books 1 and 3" is two books, not a run of three.
      const run = b > a && (!/^(?:and|&)$/i.test(m[2] ?? '') || b === a + 1);
      return take === 'last' && run ? b : a;
    }
  }
  return null;
}

/** The volume they say they are at, or `null`. ⚠️ A volume merely MENTIONED
 *  ("recap book 4") says nothing about what they have read. */
export function seriesProgress(raw: string): SeriesProgress | null {
  const text = (raw ?? '').replace(/[’‘]/g, "'");
  const starting = volumeIn(text, STARTING, 'first');
  if (starting) return { kind: 'starting', volume: starting };
  // "a synopsis of books 1-4 so I am prepared": prepared for the next one.
  if (/\bso\s+(?:that\s+)?i(?:'m|\s+am|'ll\s+be|\s+will\s+be|\s+can\s+be)\s+(?:prepared|ready|caught\s+up)\b/i.test(text)) {
    const upTo = volumeIn(text, [`\\bof\\b${VOLUMES}`, `^${VOLUMES}`], 'last');
    if (upTo) return { kind: 'starting', volume: upTo + 1 };
  }
  const on = volumeIn(text, ON, 'first');
  if (on) return { kind: 'on', volume: on };
  const finished = volumeIn(text, FINISHED, 'last');
  if (finished) return { kind: 'finished', volume: finished };
  return null;
}

// ---------------------------------------------------------------------------
// Is this turn a recap?
// ---------------------------------------------------------------------------

const RECAP =
  /\b(?:synops[ie]s|recaps?|summar(?:y|ies|i[sz]e|i[sz]ing)|refresher|refresh\s+my\s+memory|catch(?:ing)?\s+(?:me\s+)?up|caught\s+up|story\s+so\s+far|what(?:'s|\s+has|\s+have)?\s+happen(?:s|ed)|need\s+to\s+(?:know|remember)\s+before|remind\s+me)\b/i;

/** Present on a turn where `book_summary` is offered. */
export interface RecapContext {
  question: string;
  progress: SeriesProgress | null;
  /** The message that said it, then their earlier ones, newest first: where to
   *  look for the series the number is about. ⚠️ Never a LATER message. "I'm
   *  about to start book 5" and then "recap The Expanse" is two subjects. */
  about: readonly string[];
}

/**
 * Whether to offer `book_summary` this turn, and what they said about where they
 * are. ⚠️ Offered on recap questions only, because the tool is kept off the Groq
 * allowlist and ONE such tool takes the whole turn off Groq: offered always, it
 * would move every conversation to the dearer model, as `count_phrase` did for a
 * few hours on 2026-09-03.
 */
export function recapContext(
  question: string,
  history: readonly { role: string; text: string }[],
): RecapContext | undefined {
  const earlier = history.filter((t) => t.role === 'user').map((t) => t.text).slice(-4).reverse();
  const now = seriesProgress(question);
  const isRecap = (t: string) => RECAP.test(t.replace(/[’‘]/g, "'")) || seriesProgress(t)?.kind === 'starting';
  // The last two, so "book 4 please" after a recap ask still counts as one.
  if (!isRecap(question) && !earlier.slice(0, 2).some(isRecap)) return undefined;
  if (now) return { question, progress: now, about: [question, ...earlier] };
  // This message said how far they are in some other way; do not overrule it.
  if (boundFromQuestion(question).scope !== 'unknown') return { question, progress: null, about: [] };
  for (const [i, t] of earlier.entries()) {
    const p = seriesProgress(t);
    if (p) return { question, progress: p, about: earlier.slice(i) };
  }
  return { question, progress: null, about: [] };
}

// ---------------------------------------------------------------------------
// One book against what they said
// ---------------------------------------------------------------------------

export interface VolumeIdentity {
  title: string | null;
  series: string | null;
  volume: number | null;
}

/** The pack's id is the catalogue title's slug. Where the catalogue has no such
 *  row, the id's own ending is the only clue to the volume. */
export function identifyBook(rows: readonly CatalogRow[], bookId: string): VolumeIdentity {
  const row = rows.find((r) => bookIdFromTitle(r.title) === bookId);
  if (row) {
    const n = row.seriesSort ?? Number(row.seriesIndex || NaN);
    return { title: row.title, series: row.series || null, volume: Number.isFinite(n) ? n : null };
  }
  const tail = /-(?:book|volume|vol)-(\d{1,2})$/.exec(bookId);
  return { title: null, series: null, volume: tail?.[1] ? Number(tail[1]) : null };
}

/**
 * ⚠️ **Is the number they gave about THIS book's series?** Only when they named
 * it: in the message with the number, or failing that in the nearest one before
 * it. A number with no series near it says nothing about any book, and neither
 * does a book the catalogue cannot place. Both fall through to asking, and so
 * does a message naming two series, where the number could belong to either.
 */
function sameSeries(rows: readonly CatalogRow[], book: VolumeIdentity, about: readonly string[]): boolean {
  if (!book.series) return false;
  for (const said of about) {
    const named = seriesNamedIn(rows, said);
    if (named === null) continue;
    const same = (series: string) => foldNoArticle(series) === foldNoArticle(named);
    if (!same(book.series)) return false;
    const other = seriesNamedIn(rows.filter((r) => !same(r.series)), said);
    // "Mistborn" inside "Mistborn: The Wax and Wayne Series" is not a second one.
    return other === null || fold(named).includes(fold(other));
  }
  return false;
}

export type SummaryScope =
  | { serve: 'bound'; bound: QuestionBound }
  | { serve: 'nothing'; why: 'not_started' | 'ahead' }
  | { serve: 'ask' };

export function summaryScope(input: {
  rows: readonly CatalogRow[];
  book: VolumeIdentity;
  question: string;
  progress: SeriesProgress | null;
  about: readonly string[];
  /** The turn's own bound: a chapter, an endpoint, or nothing said. */
  turn: QuestionBound;
  /** The turn's bound with this book's rating consulted. */
  ladder: QuestionBound;
}): SummaryScope {
  const { rows, book, progress, turn, ladder } = input;
  const vol = book.volume;
  if (progress && vol !== null && sameSeries(rows, book, input.about)) {
    if (vol < progress.volume) return { serve: 'bound', bound: { scope: 'whole_book' } };
    if (vol > progress.volume) return { serve: 'nothing', why: 'ahead' };
    if (progress.kind === 'starting') return { serve: 'nothing', why: 'not_started' };
    if (progress.kind === 'finished') return { serve: 'bound', bound: { scope: 'whole_book' } };
    return turn.scope === 'through_chapter' ? { serve: 'bound', bound: turn } : { serve: 'ask' };
  }
  // "What happens at the end of book 4" is an endpoint for book 4, not for 5.
  const mentioned = reachedVolume(input.question);
  if (turn.scope === 'whole_book' && mentioned !== null && vol !== null && vol > mentioned) {
    return { serve: 'nothing', why: 'ahead' };
  }
  return ladder.scope === 'unknown' ? { serve: 'ask' } : { serve: 'bound', bound: ladder };
}

// ---------------------------------------------------------------------------
// The tool
// ---------------------------------------------------------------------------

export const SUMMARY_TOOL_MSG = {
  /** ⚠️ Worded so that her question is recognised when they answer it. */
  ask:
    "A summary gives everything away, so I need to know how far you've got first: which book you are " +
    'on, and the chapter if you are partway through it.',
  notStarted: 'They have not started this one, so nothing in it is told to them.',
  ahead: 'This one is past where they said they are, so nothing in it is told to them.',
  nothingFinished: 'They have not reached the end of the first summarised part of this one yet.',
} as const;

export interface SummaryToolDeps {
  books: BooksToolContext;
  email: string;
  rows: () => Promise<readonly CatalogRow[]>;
  ladder: (bookId: string) => Promise<QuestionBound>;
}

type Row = Record<string, unknown> & { book_id: string; status: string };

export async function bookSummaries(
  deps: SummaryToolDeps,
  recap: RecapContext,
  bookIds: readonly string[],
): Promise<{ ok: true; books: Row[]; note: string } | { ok: false; failure: BooksCallResult }> {
  const { books, email } = deps;
  const rows = await deps.rows();
  const failures: BooksCallResult[] = [];
  let rated = false;

  const answers = await Promise.all(
    bookIds.map(async (bookId): Promise<Row> => {
      const book = identifyBook(rows, bookId);
      const head = { book_id: bookId, ...(book.title ? { title: book.title } : {}), ...(book.volume !== null ? { volume: book.volume } : {}) };
      const scope = summaryScope({
        rows,
        book,
        question: recap.question,
        progress: recap.progress,
        about: recap.about,
        turn: books.bound,
        ladder: await deps.ladder(bookId),
      });
      if (scope.serve === 'nothing') {
        return {
          ...head,
          status: scope.why,
          say: scope.why === 'ahead' ? SUMMARY_TOOL_MSG.ahead : SUMMARY_TOOL_MSG.notStarted,
        };
      }
      if (scope.serve === 'ask') return { ...head, status: 'ask_where_they_are', say: SUMMARY_TOOL_MSG.ask };

      const call = await books.port.summary(email, bookId, boundParams(scope.bound));
      const body = call.body ?? {};
      if (!call.ok) {
        // A stale or damaged summary is about one book. Anything else is about
        // the person or the estate, and is said once for all of them.
        if (call.status === 409 || body.error === 'summary_unreadable') {
          return { ...head, status: 'no_usable_summary', say: call.message };
        }
        failures.push(call);
        return { ...head, status: 'not_read' };
      }
      if (body.ingested === false) return { ...head, status: 'not_ingested', say: BOOKS_MSG.notIngested };
      if (body.summarised === false) return { ...head, status: 'no_summary_yet', say: body.detail };

      if (scope.bound.scope === 'whole_book' && typeof body.whole_book === 'string') {
        if (scope.bound.how === 'rating') rated = true;
        return { ...head, status: 'whole_book', summary: body.whole_book };
      }
      const sections = (Array.isArray(body.sections) ? body.sections : []) as Record<string, unknown>[];
      if (sections.length === 0) return { ...head, status: 'nothing_finished', say: SUMMARY_TOOL_MSG.nothingFinished };
      return {
        ...head,
        status: 'up_to_where_they_are',
        sections: sections.map((s) => ({
          from: s.first_chapter_title || s.first_chapter,
          to: s.last_chapter_title || s.last_chapter,
          summary: s.summary,
        })),
        more_was_held_back: Number(body.hidden_by_scope ?? 0) > 0,
      };
    }),
  );
  if (failures[0]) return { ok: false, failure: failures[0] };

  // Charged in the order asked, so what does not fit is the end of the list.
  const out = answers.map((a): Row => {
    if (!('summary' in a) && !('sections' in a)) return a;
    if (books.budget.take(new TextEncoder().encode(JSON.stringify(a)).length, 0)) return a;
    return { book_id: a.book_id, ...(a.title ? { title: a.title } : {}), status: 'did_not_fit', say: BOOKS_MSG.turnBudgetSpent };
  });
  return { ok: true, books: out, note: noteFor(out, rated) };
}

function noteFor(rows: readonly Row[], rated: boolean): string {
  const has = (s: string) => rows.some((r) => r.status === s);
  const parts = [
    'These summaries were written from the household’s own copies. Retell them in your own voice, book by ' +
      'book, as long as the person asked for, and add nothing that is not in them. For an exact quote, a ' +
      'number or a detail they do not hold, use search_book_text.',
  ];
  if (has('up_to_where_they_are')) {
    parts.push('⚠️ For the book they are in, you have only the part they have read. Say where your recap stops.');
  }
  if (has('not_started') || has('ahead')) {
    parts.push('⚠️ Say NOTHING about what happens in a book marked not_started or ahead, not even from your own memory of it.');
  }
  if (has('ask_where_they_are')) {
    parts.push(`⚠️ For a book marked ask_where_they_are, tell nothing and ask: "${SUMMARY_TOOL_MSG.ask}"`);
  }
  if (has('no_summary_yet') || has('no_usable_summary') || has('did_not_fit')) {
    parts.push(
      'Where a book has no summary to give, you HAVE still read it if it is in list_book_knowledge: use ' +
        'search_book_text for it, or offer to do it next. Never say you have not read it.',
    );
  }
  if (rated) parts.push(`Nobody said how far they had got; their own rating did. Say once: "${BOOKS_MSG.ratingBound}"`);
  return parts.join(' ');
}
