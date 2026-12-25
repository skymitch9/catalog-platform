/**
 * ⚠️ **THE SERIES BRIEF — owner ask 2026-12-24:** *"I want to be able to ask
 * about any series and it be able to help me with info given"*.
 *
 * Measured that day (catalog-platform docs/DONE.md): most series questions
 * ("tell me about the Dresden Files", "which Eight books have you read?") went
 * to the general chat lane, which OFFERS the catalogue and book tools but
 * leaves using them to the model inside three tool rounds — the shape of the
 * 2026-12-17 Diva incident. So when a message names a catalogued series, the
 * facts are fetched BEFORE the model is asked, and handed to it as grounding:
 *
 *   - every catalogued volume in reading order, and the pipeline's gap note;
 *   - the publisher's blurb, only INSIDE the asker's spoiler bound;
 *   - which volumes GABI has read, from the asker's own `available` listing
 *     this turn (the per-person check is the port's, unchanged).
 *
 * ⚠️ **SPOILERS — the decision.** A later volume's blurb names events of the
 * earlier ones. Blurbs are shown for volumes up to the one the asker names
 * ("about to start book 5" → 1-5); when they name none, only volume 1's, and the
 * brief tells the model to ask where they are before describing later volumes.
 * Titles, order, ownership and read status are never spoilers and are always
 * shown. A recap of a volume's EVENTS still comes only from the book tools,
 * inside the bound those tools already enforce.
 */

import { foldNoArticle, type CatalogRow, type SeriesAnswer } from './catalog-data.js';

/** One volume's reading status, as THIS turn's lookups established it.
 *  ⚠️ `unchecked` is not `not_read`: a volume no lookup covered is never
 *  reported as unread, because that false negative is the 2026-12-17 incident. */
export type VolumeRead = 'read' | 'not_read' | 'unchecked';

/** What the asker's reading-list lookups returned this turn. */
export type SeriesReadState =
  | { ok: true; statusOf: (title: string) => VolumeRead }
  | { ok: false; why: 'not_configured' | 'unavailable' };

/** The volume the asker names as where they are, or `null`. "start book 5",
 *  "on book 3", "finished book 2", "before book 7". */
export function reachedVolume(question: string): number | null {
  const m = /\b(?:book|volume|vol\.?|part)\s*#?(\d{1,2})\b/i.exec(question ?? '');
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function volumeNumber(row: CatalogRow, position: number): number {
  if (row.seriesSort !== null) return row.seriesSort;
  const n = Number(row.seriesIndex);
  return Number.isFinite(n) ? n : position + 1;
}

/** Fold a knowledge-base title the same way a catalogue title is folded. */
export function readKey(title: string): string {
  return foldNoArticle(title ?? '');
}

/**
 * How confidently a knowledge-base title names this catalogue volume.
 *
 *  - `same`: equal folds, or a title of TWO OR MORE words that starts the
 *    other, as in "Storm Front" → "Storm Front: The Dresden Files, Book 1".
 *  - `maybe`: some other containment. ⚠️ "Eight" sits inside "The Way of the
 *    Hunter: Eight, Book 2", and treating that as `same` would claim book 1 is
 *    read because book 2 is. A `maybe` is reported `unchecked`, never either way.
 *  - `none`: nothing in common.
 */
export type TitleMatch = 'same' | 'maybe' | 'none';

export function titleMatch(catalogTitle: string, knowledgeTitle: string): TitleMatch {
  const a = readKey(catalogTitle);
  const b = readKey(knowledgeTitle);
  if (!a || !b) return 'none';
  if (a === b) return 'same';
  const multi = (t: string) => t.includes(' ');
  if ((multi(a) && b.startsWith(`${a} `)) || (multi(b) && a.startsWith(`${b} `))) return 'same';
  if (` ${b} `.includes(` ${a} `) || ` ${a} `.includes(` ${b} `)) return 'maybe';
  return 'none';
}

/** One volume's status from the titles a lookup returned. */
export function statusFromTitles(catalogTitle: string, titles: readonly string[]): VolumeRead {
  const kinds = titles.map((t) => titleMatch(catalogTitle, t));
  if (kinds.includes('same')) return 'read';
  if (kinds.includes('maybe')) return 'unchecked';
  return 'not_read';
}

export function seriesBrief(answer: SeriesAnswer, read: SeriesReadState, question: string): string {
  const reached = reachedVolume(question);
  const lines: string[] = [];
  lines.push(
    `SERIES BRIEF for "${answer.series}" — fetched this turn from the estate's audiobook catalogue` +
      (read.ok ? ' and your own reading list.' : '.'),
  );
  if (answer.gap) lines.push(`What the estate holds: ${answer.gap}.`);
  lines.push(`Catalogued volumes, in reading order (all ${answer.volumes.length} are on the audiobook shelf):`);
  answer.volumes.forEach((v, i) => {
    const n = volumeNumber(v, i);
    const label = v.seriesIndex || String(n);
    const status = read.ok ? read.statusOf(v.title) : null;
    const readMark =
      status === 'read' ? 'READ' : status === 'not_read' ? 'NOT read yet' : status === 'unchecked' ? 'not checked' : '';
    const showBlurb = v.blurb && (reached !== null ? n <= reached : i === 0);
    lines.push(
      `${label}. ${v.title}${v.author ? ` — ${v.author}` : ''}${readMark ? ` · ${readMark}` : ''}` +
        (showBlurb ? `\n   Publisher's blurb: ${v.blurb}` : ''),
    );
  });
  if (read.ok) {
    lines.push(
      'READ / NOT read yet above came from your reading list THIS turn: they are your evidence for what you ' +
        'have read, so state them plainly and do not contradict them. A volume marked "not checked" was not ' +
        'covered: call list_book_knowledge with its title before saying anything about whether you have read it.',
    );
  } else {
    lines.push(
      read.why === 'not_configured'
        ? 'Your reading list is not available on this surface, so say nothing about which of these you have read.'
        : 'Your reading list could not be read just now. Do not say what you have or have not read; call ' +
            'list_book_knowledge if you need it.',
    );
  }
  lines.push(
    reached !== null
      ? `They named book ${reached}: blurbs are shown up to it. Do not describe any later volume.`
      : 'They did not say where they are, so only the first blurb is shown. Ask which book they are on before ' +
          'describing later volumes.',
  );
  lines.push(
    'Answer from this brief. The catalogue lists only what the estate owns: a volume missing here may exist ' +
      'but is not on the shelf, so say that rather than inventing it. For what HAPPENS in a volume you have ' +
      'read, use book_summary if you have it this turn, otherwise search_book_text; for one you have not read, say so by title.',
  );
  return lines.join('\n');
}
