/**
 * What happens between "somebody spoke to GABI" and "GABI replied" — for all
 * four ways that can now happen: an `@mention`, a `reply` to one of her
 * messages, a `DM`, and a **click on a component she attached to an earlier
 * answer**.
 *
 * Split out of `gateway.ts` on purpose: the Durable Object's job is holding a
 * WebSocket open and healthy, and that job is untestable without a socket. This
 * one is a function of its inputs with every side effect injected, so the
 * ladder — with a key and without, with a memory and without — is exercised by
 * `test/mentions.test.ts` rather than reasoned about.
 *
 * ## ⚠️ CONTINUITY, AND WHY THE STORE IS A DEPENDENCY RATHER THAN AN IMPORT
 *
 * The owner: *"I don't want to message GABI and then message her again and she
 * has no recollection."* The memory itself lives in the gateway Durable
 * Object's storage (`gateway.ts`), which is the only always-on thing on this
 * account — but this file must never know that. Two callers reach it from
 * completely different places:
 *
 *  - the **gateway**, holding the object's storage directly, and
 *  - the **HTTP interactions endpoint**, which reaches the same object over a
 *    stub `fetch` after somebody pressed a button.
 *
 * Injecting `ConversationDeps` is what lets one implementation of the answer
 * serve both, and it is what lets a test drive a whole ten-turn conversation
 * with an in-memory Map and no Durable Object at all.
 *
 * ## ⚠️ THE SUBREQUEST BUDGET, RECOUNTED WITH CONTINUITY
 *
 * A Worker invocation got **50 subrequests on Workers Free, and going over
 * TERMINATES the invocation rather than throwing** — the failure mode the
 * library's design calls out twice and this estate has been bitten by.
 * ⚠️ `docs/TODO.md` records the account moving to **Workers Paid 2026-08-17**,
 * which raises that to 10,000; this build did not measure it and did not spend
 * it. Bounded steps remain the design either way, because the number that
 * matters is "does this loop" and the answer must stay no.
 *
 * One turn spends **at most four**, unchanged by the memory:
 *
 *   1. the classifier (skipped entirely with no key),
 *   2. the public-shelf lookup (skipped for `smalltalk`),
 *   3. the conversational turn (skipped with no key, and for `have_lookup` /
 *      `fix_request`, which are worded from templates),
 *   4. the reply.
 *
 * ⚠️ **The conversation load and save are NOT subrequests on the gateway path**
 * — they are direct Durable Object storage reads inside the object that already
 * holds them. On the *component* path they are two stub fetches, and that path
 * makes no reply subrequest of its own (it edits the deferred interaction
 * response instead), so it lands in the same place. Nothing here loops, so
 * there is no path where either number grows.
 *
 * ## What it can do, and the shape of the proof
 *
 * Exactly `GABI_MENTION_ACTIONS` (`mentions.ts`) — eight entries now, four of
 * them added deliberately with continuity. ⚠️ **No write path to the estate
 * exists to be guarded**: there is no Firestore write, no catalogue call, no
 * moderation verb and no admin verb anywhere in this file, and a test pins the
 * allowlist so one cannot arrive quietly. The one thing this file persists is a
 * half-hour of chat text in the bot's own storage, and it deletes it.
 * A fix request is still answered the way `/gabi` answers one: say plainly that
 * she cannot change it from here, and hand over the deep link.
 */

import { lookupHave, renderHit, truncate, type SearchBookHit } from './have.js';
import { searchTermFor } from './gabi.js';
import { panelLinkFor, type PanelLink } from './panel.js';
import { classifyIntent, converse, converseWithTools } from './gabi-chat.js';
import type { GroqRung, ModelOverrides } from './gabi-groq.js';
import {
  CATALOG_MSG,
  DEFAULT_CATALOG_BASE,
  genreLeaf,
  loadCatalog,
  metadataAsk,
  renderRow,
  searchCatalog,
  seriesNamedIn,
  seriesVolumes,
  yearOf,
  type CatalogRow,
  type MetadataAsk,
} from './catalog-data.js';
import { seriesBrief, statusFromTitles, type SeriesReadState, type VolumeRead } from './series-brief.js';
import type { ToolContext } from './tool-exec.js';
import {
  buildChoiceComponents,
  CONV_MSG,
  MAX_CHOICE_OPTIONS,
  newNonce,
  type ConversationTurn,
  type PendingChoice,
  type PendingOption,
} from './conversation.js';
import {
  capDecision,
  classifyByKeyword,
  MENTION_MSG,
  type CapVerdict,
  type MentionIntent,
  type MentionTrigger,
  type MentionVia,
} from './mentions.js';
import {
  DELEGATE_MSG,
  delegatedIntent,
  type DelegatePort,
  type LibraryInstance,
} from './delegated.js';
import {
  DOCS_MSG,
  docsIntent,
  identityMessage,
  makeDocsBudget,
  type DocsCapVerdict,
  type DocsPort,
  type DocsToolContext,
} from './estate-docs.js';
import { recapContext } from './book-summary.js';
import {
  BOOKS_MAX_REPLY_PARTS,
  BOOKS_MSG,
  booksIdentityMessage,
  booksFollowUp,
  booksIntent,
  booksScopeResume,
  deriveBound,
  pendingScopeAsk,
  continuationShape,
  thematicAsk,
  BOOKS_FRESH_ASK_NOTE,
  BOOKS_SCOPE_RESUMED_NOTE,
  BOOKS_THEMATIC_NOTE,
  makeBooksBudget,
  type BooksCapVerdict,
  type BooksPort,
  type BooksReadState,
  type BooksToolContext,
} from './book-knowledge.js';
import {
  MEMORY_MSG,
  memoryCommand,
  personKey,
  profileForDisplay,
  profileIsEmpty,
  profilePromptBlock,
  type MemoryPort,
  type MemoryProfile,
  type MemoryCommand,
} from './memory.js';
import {
  devopsWriter,
  personaAdminCommand,
  personaCommand,
  personaQuery,
  personaSelfAnswer,
  renderPersonaRoster,
  PERSONA_ACK,
  PERSONA_ADMIN_MSG,
  PERSONA_VISIBILITY_MSG,
  TROPE_VOICES,
  type PersonaRosterRow,
  type PersonaState,
  type PersonaWriter,
  type Trope,
} from './personality.js';
import { checkDevops, type DevopsVerdict } from './devops-gate.js';
import type { TurnTrace } from './turnlog.js';
import { PROFILE_READ_MS, withDeadline } from './deadline.js';
import { ARCHIVE_TURN_CHARS, RECALL_MSG, recallIntent, type ArchivePort, type ArchiveTurn } from './archive.js';
import { gatherRecall } from './recall-flow.js';
import {
  formatAsked,
  formatFromProfileNotes,
  physicalShelfUrl,
  PHYSICAL_SOURCE_INSTANCE,
  renderSuggestions,
  suggestFollowUp,
  suggestIntent,
  suggestMoodHints,
  suggestOfferAccepted,
  SUGGEST_ASSUMED_NOTE,
  SUGGEST_MSG,
  SUGGEST_NO_FABRICATION_NOTE,
  SUGGEST_NOTE,
  type SuggestFormat,
  type SuggestShelves,
} from './suggest.js';
import { gatherSuggestions, suggestGate } from './suggest-flow.js';
import {
  SHELF_DELIVER_NOTE,
  SHELF_MSG,
  SHELF_NO_INTERVIEW_NOTE,
  SHELF_SOFT_CLAIM_NOTE,
  shelfFollowUp,
  shelfIdentityMessage,
  shelfLaneIntent,
  shelfPublicIntent,
  UNREAD_NOTE,
  unreadAsk,
  type ShelfAsker,
  type ShelfPort,
} from './shelf.js';
import { gatherNotReviewed, renderNotReviewed } from './shelf-flow.js';
import {
  runDelegated,
  resumeDelegated,
  type DelegatedDeps,
  type DelegatedOutcome,
} from './delegated-flow.js';
import type { ConfirmProposer } from './confirm-propose.js';
import type { ConfirmChangePending } from './conversation.js';

/** Discord's own ceiling on a message body. Truncating here rather than
 * discovering it as a 400 that loses the whole answer. */
export const DISCORD_CONTENT_MAX = 2000;

/** Narrow a loaded pending slot to a live T2 confirm, or `null`. ⚠️ Only a prior
 *  CONFIRM is "the change I offered a moment ago" (design §2.1 cost 1); a
 *  `book_pick`/`instance_pick` being displaced is not, so it is dropped silently
 *  as it always was. */
function confirmPendingOf(pending: PendingChoice | null): ConfirmChangePending | null {
  return pending && pending.kind === 'confirm_change' ? pending : null;
}

/** The reply's `extra`, built so ABSENT stays `undefined` (the pre-confirm
 *  behaviour a dozen tests assert) and a confirm card carries its `embeds`
 *  alongside the button `components`. */
function replyExtra(
  components?: unknown[] | null,
  embeds?: unknown[] | null,
): { components?: unknown[]; embeds?: unknown[] } | undefined {
  const extra: { components?: unknown[]; embeds?: unknown[] } = {};
  if (components) extra.components = components;
  if (embeds) extra.embeds = embeds;
  return components || embeds ? extra : undefined;
}

/**
 * ⚠️ **DISCORD'S 2,000-CHARACTER CEILING, AND WHAT USED TO HAPPEN AT IT.**
 *
 * Every reply was `truncate(content, 2000)` — a hard cut at 1,999 characters
 * plus an ellipsis. For a book answer that is fine; for a RUNBOOK answer it is
 * not, because the half that gets cut is the half with the last three steps in
 * it, and nothing tells the reader that anything is missing beyond a single `…`.
 *
 * A docs answer legitimately runs long: it quotes commands, paths and tables.
 * So it is SPLIT rather than cut — on paragraph boundaries where possible, then
 * lines, and only as a last resort mid-text.
 *
 * ⚠️ Splitting needs a second channel to post into. Where the surface has none
 * (`followUp` absent — a test, or a lane whose only channel is one interaction
 * response) the first chunk is returned alone and the caller says so IN WORDS,
 * rather than silently dropping the rest.
 */
export function splitForDiscord(content: string, max = DISCORD_CONTENT_MAX): string[] {
  const text = content.trim();
  if (text.length <= max) return [text];

  const chunks: string[] = [];
  let rest = text;
  while (rest.length > max) {
    // Prefer a paragraph break, then a line break, then a space — anything
    // rather than guillotining a command in half.
    const window = rest.slice(0, max);
    let cut = window.lastIndexOf('\n\n');
    if (cut < max * 0.5) cut = window.lastIndexOf('\n');
    if (cut < max * 0.5) cut = window.lastIndexOf(' ');
    if (cut < max * 0.5) cut = max;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.length > 0) chunks.push(rest);
  return chunks;
}

/** ⚠️ Said when a long answer cannot be split because the surface has nowhere
 *  to put the rest. Never a bare `…`: the reader is told the answer was cut and
 *  where the whole thing lives. */
/** ⚠️ Room reserved for a `**(2/3)** ` prefix. Twelve characters covers up to
 *  a 99-part answer, and the parts bound is four. */
export const PART_LABEL_ROOM = 12;

export const CUT_FOR_LENGTH =
  '\n\n…that is as much as fits in one Discord message. The whole thing is at ' +
  'https://heygabi.ai/docs/ , or ask me for the part you need.';

/** Fewer than `/have`'s five: a chat reply that is mostly list is a reply
 * nobody reads. Overflow is COUNTED and stated, never dropped silently. */
export const MAX_MENTION_HITS = 3;

/**
 * ⚠️ **ONE PLACE THAT BUILDS THE MODEL BAG.** Before the Groq rung this was the
 * expression `cfg.fetchOverride ? { fetch: … } : undefined`, written out at each
 * of three call sites — and a rung added to two of them and forgotten at the
 * third would be a posture that silently did not apply to one lane. It is a
 * function now for exactly that reason.
 *
 * ⚠️ Returns `undefined` when there is nothing to inject, so a caller with
 * neither a test fetch nor a rung passes the same `undefined` it always did.
 */
function modelOverrides(cfg: Pick<MentionConfig, 'fetchOverride' | 'groq'>): ModelOverrides | undefined {
  if (!cfg.fetchOverride && !cfg.groq) return undefined;
  return {
    ...(cfg.fetchOverride ? { fetch: cfg.fetchOverride } : {}),
    ...(cfg.groq ? { groq: cfg.groq } : {}),
  };
}

// ---------------------------------------------------------------------------
// The injected world
// ---------------------------------------------------------------------------

/** What she remembers, and where it is written back. ⚠️ `load()` must NEVER
 * write — it is called on every turn including the ones the cap refuses. */
export interface ConversationDeps {
  load(): Promise<{ turns: ConversationTurn[]; pending: PendingChoice | null }>;
  save(entry: {
    user: string;
    assistant: string;
    /** `null` CLEARS a pending clarifying question. Passing it explicitly on
     * every save is what stops a stale menu outliving the answer it belonged
     * to — an omitted field would have meant "leave it", which is the bug. */
    pending: PendingChoice | null;
    ref?: Record<string, string>;
  }): Promise<void>;
}

export interface MentionDeps {
  /** Rolling caps, read from wherever they live (the DO's storage, in production). */
  capCheck(userId: string): Promise<CapVerdict>;
  /** Called once, only when an answer was actually produced. */
  recordTurn(userId: string): Promise<void>;
  /** Post the reply. Returns nothing useful — a failed post is logged, not retried.
   *  ⚠️ `embeds` rides the T2 confirm card (design §5.3 — an embed with before→
   *  after fields); every other lane leaves it absent, so the surface is
   *  unchanged for them. */
  reply(content: string, extra?: { components?: unknown[]; embeds?: unknown[] }): Promise<void>;
  /** ⚠️ REQUIRED, not optional. A memoryless surface is a real thing (a test,
   * a future one-shot lane) but it must be an explicit no-op that somebody
   * wrote down, never a dependency somebody forgot to pass. */
  conversation: ConversationDeps;
  /**
   * ⚠️ **TIER 1 (2026-08-18): the write port, and it is OPTIONAL BY DESIGN.**
   *
   * Absent means this surface cannot write at all — which is the state of every
   * caller that has not been given one, and the state of production while the
   * app token is unset. It is an injected port rather than an import so that
   * THIS FILE holds no credential: the implementation
   * (`delegated-exec.ts`) is the only module that names a service account or an
   * app bearer, and `test/delegated.test.ts` reads these sources and fails the
   * build if that changes. See `delegated.ts`'s header for the property this
   * replaced and the owner decision that ended it.
   */
  delegated?: DelegatedDeps;
  /**
   * ⚠️ **TIER 2 CONFIRM — the propose trigger, OPTIONAL BY DESIGN and DARK.**
   *
   * Absent means the surface cannot propose a catalog fix — the state of every
   * caller not given one, and of production while `GABI_CONFIRM_T2` is off or the
   * app token / service account is unset. An injected port so THIS FILE holds no
   * credential (`confirm-propose.ts` is the module that names them). ⚠️ It is
   * consulted ONLY when `cfg.confirmT2` is also true (the affirmative flag), so
   * the flag OFF is byte-for-byte the pre-confirm fix path. See `delegated.ts`'s
   * header for the seam this mirrors.
   */
  confirm?: ConfirmProposer;
  /**
   * Post a SECOND, later message — the async report after a sweep. Absent means
   * the surface has no way to speak again (a test, or a lane where the only
   * channel is an interaction response), and the flow then simply does not
   * offer the slow verb's follow-up rather than silently dropping it.
   */
  followUp?(content: string): Promise<void>;
  /**
   * ⚠️ **TIER 0b (2026-08-18): the estate docs corpus, OPTIONAL BY DESIGN.**
   *
   * Absent means this surface cannot read the docs — the state of every caller
   * that has not been given one, and of production while `GABI_DOCS` is off or
   * the app token is unset. Like `delegated`, it is an injected port rather than
   * an import so THIS FILE holds no credential.
   *
   * ⚠️ Its `capCheck`/`record` pair is the THIRD fuse, kept deliberately apart
   * from `capCheck`/`recordTurn` (turns, rolling hour) and the delegated write
   * cap (writes, UTC day). A docs turn is ≈6k input tokens of retrieved runbook;
   * folding it into the turn cap would either make forty answers cost the docs
   * budget or make forty docs questions cheap, and both are wrong.
   */
  docs?: DocsDeps;
  /**
   * ⚠️ **TIER 0c (2026-08-18): the household's own book TEXT, OPTIONAL BY
   * DESIGN.**
   *
   * Absent means this surface cannot read a book's text — the state of every
   * caller that has not been given one, and of production while `GABI_BOOKS` is
   * off or the book app token is unset. Like `delegated` and `docs`, an injected
   * port rather than an import so THIS FILE holds no credential.
   *
   * ⚠️ Its `capCheck`/`record` pair is the FOURTH fuse, kept apart from the other
   * three on purpose. A turn is fractions of a cent; a write is a row in a
   * catalog; a docs turn is ~6k tokens of runbook; a book turn is ~6k tokens of
   * somebody's NOVEL. One shared counter would price all four wrongly, and the
   * cost this one protects is the one the owner's *"I don't want people scraping
   * my books"* is about.
   */
  books?: BooksDeps;
  /**
   * ⚠️ **TIER 2 (2026-08-18): the durable per-person profile, OPTIONAL BY
   * DESIGN.** Absent means she is exactly the bot she was before memory existed
   * — the 30-minute window still works and nothing is written or read. An
   * injected port for the fourth time, so THIS FILE holds no credential.
   *
   * ⚠️ It has NO fuse of its own, and that is deliberate rather than an
   * oversight: a profile read is one Firestore GET and the write happens once
   * per CONVERSATION on the cron, not per turn. There is nothing here for a
   * per-person daily counter to protect.
   */
  memory?: MemoryPort;
  /**
   * ⚠️ **TIER 3 + 4 — the 90-day conversation archive, OPTIONAL BY DESIGN.**
   *
   * Absent means nothing is written and nothing can be recalled — the state of
   * every caller not given one, and of production with no service account. An
   * injected port for the sixth time, so THIS FILE holds no credential.
   *
   * ⚠️ **It has no fuse of its own, and that is deliberate.** A recall costs
   * something only on a turn that asked about the past, and the WRITE is bounded
   * by the same `GLOBAL_TURNS_PER_DAY` fuse that bounds answers — there is
   * nothing here for a per-person daily counter to protect that is not already
   * protected upstream.
   */
  archive?: ArchivePort;
  /**
   * ⚠️ **TIER 0d — the asker's own shelf, OPTIONAL BY DESIGN.** An injected port
   * for the fifth time, so THIS FILE holds no credential. Absent while
   * `GABI_SHELF` is off or the service account is unset.
   */
  shelf?: ShelfPort;
  /**
   * ⚠️ **PERSONALITY — the hidden pin's two levers, and nothing else.** The
   * per-turn trope is resolved by the composition root (only it has storage) and
   * arrives as `persona.block`; this pair exists solely so the DETECTOR can
   * change it. Absent means the pin cannot be set, which is the state with the
   * posture off.
   */
  persona?: {
    /** ⚠️ `writer` records WHO pinned it — absent means the person themselves.
     *  Optional so no existing caller breaks; the roster prints "writer not
     *  recorded" rather than guessing when it is missing. */
    pin(userId: string, trope: Trope, writer?: PersonaWriter): Promise<void>;
    clear(userId: string, writer?: PersonaWriter): Promise<void>;
    /**
     * ⚠️ **READ LIVE, IN THE TURN THAT ANSWERS.** Added 2026-08-18 with the
     * visibility feature. She must never say what she is being from what she
     * said earlier in the conversation — her own previous message is not
     * evidence, which is the same availability-grounding rule the book listing
     * carries in capitals.
     */
    read?(userId: string): Promise<PersonaState | null>;
    /** ⚠️ Every persona on record, read from state that turn. Devops-gated by the
     *  caller; this port performs NO authority check of its own, because a check
     *  performed by the thing being protected is a check that can be skipped. */
    roster?(): Promise<PersonaRosterRow[]>;
  };
}

/** The docs port plus its own fuse. ⚠️ `record()` is called ONLY when a turn
 *  actually reached the corpus — charging a turn that never did would make the
 *  fuse lie about what it is protecting. */
export interface DocsDeps {
  port: DocsPort;
  capCheck(userId: string): Promise<DocsCapVerdict>;
  record(userId: string): Promise<void>;
}

/** The book port plus its own fuse. ⚠️ `record()` is called ONLY when a turn
 *  actually opened a book — most turns in a book channel are about narrators and
 *  running times, and charging those would burn a forty-a-day allowance on
 *  conversations that never touched the text. */
export interface BooksDeps {
  port: BooksPort;
  capCheck(userId: string): Promise<BooksCapVerdict>;
  record(userId: string): Promise<void>;
}

export interface MentionConfig {
  indexBaseUrl: string;
  /**
   * ⚠️ **THE STATIC FALLBACK, no longer the destination.** Until 2026-08-18
   * this was where every fixer link went, which is the bug the owner hit:
   * *"why is it showing padhard and not the generic site"*. It is now used
   * only when the asker cannot be placed — unlinked, or nothing resolved — and
   * `panel.ts` decides the rest from their own `whoami`. It doubles as a base
   * (`panelDeepLink` normalises the trailing slash) so the two cannot drift.
   */
  panelUrl: string;
  /** ⚠️ ADDED 2026-08-18 with the Tier-0 catalogue tools. The audiobook site
   * that publishes `catalog.csv` — the ONLY estate surface that records a
   * narrator, a running time or a genre (`catalog-data.ts` has the measurement
   * and the scope argument). Optional so an older caller cannot be broken by
   * the addition; it defaults to the live public host. */
  catalogBaseUrl?: string;
  anthropicKey?: string;
  /**
   * ⚠️ TIER 1. The catalogs a delegated verb may be routed to, and the
   * affirmative-only kill switch. Both default to "no writes": an empty
   * instance list or `delegatedWrites: false` behaves as the surface did before
   * Tier 1 existed, except that a detected ISBN is answered in words rather
   * than searched for on a shelf.
   */
  instances?: readonly LibraryInstance[];
  delegatedWrites?: boolean;
  /**
   * ⚠️ **WHAT THE THREE SHELVES ARE CALLED** — resolved from the estate
   * directory at the composition root (the half that holds `env`), because this
   * file must stay pure of it. Absent → `DEFAULT_SUGGEST_SHELVES`, which names
   * no owner rather than naming the wrong one, which is what
   * *"the library, as an ebook"* was doing to a shared digital pool
   * (`multi-library-survey-2026-09-05.md` §6).
   */
  shelves?: SuggestShelves;
  /**
   * ⚠️ **TIER 2 CONFIRM — the `GABI_CONFIRM_T2` posture, affirmative-only, read
   * at the composition root.** Defaults to FALSE so a caller that predates the
   * confirm lane — or forgets the flag — never proposes. ⚠️ Both this AND
   * `deps.confirm` must be true before a single fix message is parsed for a
   * proposal; either alone leaves the fix path exactly as it was.
   */
  confirmT2?: boolean;
  /**
   * ⚠️ TIER 0b. The `GABI_DOCS` posture, affirmative-only and read at the
   * composition root. Defaults to FALSE here so a caller that predates the docs
   * feature — or forgets the flag — cannot accidentally offer a model the
   * estate's gated corpus. Both this AND `deps.docs` must be present before a
   * single docs tool is described to the model.
   */
  docsEnabled?: boolean;
  /**
   * ⚠️ TIER 0c. The `GABI_BOOKS` posture, affirmative-only and read at the
   * composition root. Defaults to FALSE here so a caller that predates the book
   * feature — or forgets the flag — cannot accidentally offer a model the
   * household's own book text. Both this AND `deps.books` must be present before
   * a single book tool is described to the model.
   */
  booksEnabled?: boolean;
  /** `GABI_SUMMARY_TOOL` is on, so a recap may be offered `book_summary`. */
  summaryToolEnabled?: boolean;
  /**
   * ⚠️ TIER 2. The `GABI_MEMORY` posture, affirmative-only and read at the
   * composition root. Defaults to FALSE so a caller that predates memory — or
   * forgets the flag — cannot start writing notes about people.
   */
  memoryEnabled?: boolean;
  /**
   * ⚠️ **TIER 3 + 4. The archive and recall posture.**
   *
   * The memory design shares ONE posture across tiers 2–4 (§9: each phase "dark
   * behind `GABI_MEMORY`"), so this is `memoryEnabled` in practice — but it is
   * its OWN field because the two can differ for a reason that is not a
   * configuration mistake: a surface may hold a profile port and no archive port,
   * or the switchboard may want them separable later. Defaults FALSE so a caller
   * that predates the archive writes nothing.
   */
  archiveEnabled?: boolean;
  /** ⚠️ TIER 0d. The `GABI_SHELF` posture, read at the composition root.
   *  Defaults to FALSE so a caller that predates the feature cannot start
   *  reading people's reading lists. */
  shelfEnabled?: boolean;
  /**
   * ⚠️ **THE RENDERED VOICE FOR THIS TURN**, resolved by the composition root.
   *
   * A STRING rather than a trope name, deliberately and for the same reason the
   * memory block is one: only the root has the storage that picks and drifts it,
   * and handing this file a trope would put the selection logic in two places.
   * Absent means the posture is off, and she is exactly the bot she was before.
   */
  personaBlock?: string;
  /**
   * ⚠️ **PERSONALITY, the posture itself** — needed here as well as the rendered
   * block, because the VISIBILITY lane has to answer *"I'm not running
   * personalities at the moment"* when it is off. `personaBlock` cannot carry
   * that: its absence is ambiguous between "switched off" and "this surface
   * never had one".
   */
  personalityEnabled?: boolean;
  /**
   * ⚠️ **THE INTENSITY DIAL, ALREADY RENDERED** (owner ask 2026-09-01) — a
   * STRING for the same reason `personaBlock` is one: only the composition root
   * reads env, and handing this file a mode word would put the posture's
   * coercion in a second place.
   *
   * ⚠️ **Absent means `GABI_EDGE = "standard"`, and absent means the prompt is
   * byte-for-byte the pre-dial one.** There is deliberately no "the dial is off"
   * sentence anywhere: like the personality posture, off is silent, because
   * nobody asks a question only a register could answer.
   *
   * ⚠️ It is NOT a licence to change a fact. It rides in the same appended block
   * as memory and persona and is placed BEFORE the persona block, so the
   * register ceiling and the invariance clause stay the last words the model
   * reads.
   */
  edgeBlock?: string;
  /** ⚠️ The `GABI_SUGGEST` posture, affirmative-only, read at the composition
   *  root. Defaults to FALSE so a caller that predates the feature falls through
   *  unchanged rather than being handed a sentence about a lane it never had. */
  suggestEnabled?: boolean;
  /** Test seam: counts the model calls without spending. */
  fetchOverride?: typeof fetch;
  /**
   * ⚠️ **THE GROQ FIRST-LINE RUNG (2026-09-01)**, built at the composition root
   * and passed through opaque — this file names no secret, exactly as it names
   * none for `anthropicKey`. Absent, or `{ mode: 'off' }`, and every model call
   * below is byte-for-byte the pre-Groq one.
   *
   * ⚠️ **SINCE PHASE 2 (2026-09-02) IT REACHES `converseWithTools` TOO** — but
   * under a stricter gate this file deliberately knows nothing about: the
   * posture must be exactly `first` (a tool loop is never shadowed, because
   * shadowing one would execute its tools twice) and every tool offered on the
   * loop must be on `GROQ_READ_ONLY_TOOL_NAMES`. The gate lives in
   * `gabi-chat.ts` beside the loop it guards, and the translation in
   * `gabi-groq-tools.ts`.
   */
  groq?: GroqRung;
  /**
   * ⚠️ **THE TURN TRACE, and it is OPTIONAL ON PURPOSE.** Added 2026-08-18 after
   * a real person got no answer at all and nothing in the estate could say why
   * (`turnlog.ts`'s header carries the incident and the five instruments that
   * each correctly knew nothing).
   *
   * It rides the config because the config already reaches every lane; a return
   * value would have been a signature change in a dozen places with no way for a
   * reviewer to see which one forgot. ⚠️ Absent means every behaviour is
   * byte-identical to before it existed — every call site is `cfg.trace?.…`.
   */
  trace?: TurnTrace;
}

/**
 * ⚠️ **THE ASKER'S OWN PANEL, built once per turn** (2026-08-18, the owner's
 * *"why is it showing padhard and not the generic site"*).
 *
 * It reuses the Tier-1 identity port READ-ONLY — `whoami` mutates nothing and
 * needs no capability — and is therefore **not gated on `delegatedWrites`**:
 * switching writes off must not send everybody back to the pilot host. When
 * this surface has no port at all (a test, or a Worker whose Tier-1 wiring is
 * absent) the returned function is a pure string builder over `cfg.panelUrl`
 * and costs nothing.
 *
 * ⚠️ It is a FUNCTION rather than a resolved string because the resolution
 * costs three subrequests and most turns emit no link at all. Nothing is dialled
 * until a message is actually built, and `panelLinkFor` memoises the base so a
 * turn pays at most once.
 */
function panelFor(
  deps: Pick<MentionDeps, 'delegated'>,
  cfg: MentionConfig,
  discordUserId: string,
): PanelLink {
  return panelLinkFor(
    deps.delegated
      ? { port: deps.delegated.delegate, instances: cfg.instances ?? [], discordUserId }
      : null,
    cfg.panelUrl,
  );
}

/** The executor's world, built from the config in one place so the two callers
 * (gateway message, component press) cannot drift. */
function toolContext(
  cfg: MentionConfig,
  docs?: DocsToolContext,
  books?: BooksToolContext,
  shelf?: { port: ShelfPort; discordUserId: string },
  recall?: { port: ArchivePort; person: string },
): ToolContext {
  return {
    catalogBaseUrl: cfg.catalogBaseUrl ?? DEFAULT_CATALOG_BASE,
    ...(cfg.fetchOverride ? { fetchOverride: cfg.fetchOverride } : {}),
    ...(docs ? { docs } : {}),
    ...(books ? { books } : {}),
    ...(shelf ? { shelf } : {}),
    ...(recall ? { recall } : {}),
    // ⚠️ Handed to EVERY tool context from this one place, so no lane can build
    // a context that quietly records nothing.
    ...(cfg.trace ? { trace: cfg.trace } : {}),
  };
}

/**
 * ⚠️ **THE ONE PLACE THAT DECIDES WHETHER THIS TURN MAY TOUCH THE CORPUS, and
 * it needs THREE things to be true.**
 *
 * 1. the `GABI_DOCS` posture is on (an owner decision, never a deploy's side
 *    effect);
 * 2. this surface was actually given a port (so it ships dark on a Worker whose
 *    app token or service account is unset);
 * 3. …and only then is the daily fuse read.
 *
 * Returning `undefined` means the docs tools are not even DESCRIBED to the
 * model this turn — cheaper, and it stops her apologising for not doing
 * something nobody offered her.
 *
 * ⚠️ **A CAPPED PERSON STILL GETS THE TOOLS OFFERED, with `capped: true`.** The
 * executor then refuses in words and the model relays it. Withholding the tools
 * instead would leave a docs question answered from the model's general
 * knowledge — a confident, plausible, unsourced answer about how this estate
 * works, which is the single worst thing this feature could produce.
 *
 * ⚠️ The cap is read ONCE per turn rather than per tool call: it is one storage
 * read, and a fuse that re-read itself mid-loop could refuse the fourth call of
 * a turn it had already admitted.
 */
async function docsContextFor(
  deps: Pick<MentionDeps, 'docs'>,
  cfg: MentionConfig,
  discordUserId: string,
): Promise<DocsToolContext | undefined> {
  if (!cfg.docsEnabled || !deps.docs) return undefined;
  let capped = false;
  try {
    capped = !(await deps.docs.capCheck(discordUserId)).ok;
  } catch (err) {
    // ⚠️ A fuse that cannot be read is treated as BLOWN, not as open. The
    // failure mode of guessing "not capped" is an uncapped spend nobody sees;
    // the failure mode of guessing "capped" is one worded refusal.
    console.error('GABI docs: the daily fuse could not be read:', err instanceof Error ? err.message : err);
    capped = true;
  }
  return { port: deps.docs.port, discordUserId, budget: makeDocsBudget(), capped };
}

/**
 * Charge the daily docs fuse — **only if this turn actually reached the
 * corpus**.
 *
 * ⚠️ `budget.used()` is the discriminator, and it is the whole point. Most
 * turns in a book channel never touch the docs; charging them would burn a
 * forty-a-day allowance on conversations about narrators and make the fuse
 * describe something other than what it protects. Equally, a turn that DID pull
 * runbook text must be charged even if the model's final answer went another
 * way — the tokens were spent either way.
 *
 * ⚠️ Never throws. A fuse that could not be written must not cost somebody the
 * answer they already received; the miscount is logged and the turn stands.
 */
async function chargeDocsTurn(
  deps: Pick<MentionDeps, 'docs'>,
  discordUserId: string,
  docs: DocsToolContext | undefined,
): Promise<void> {
  if (!deps.docs || !docs?.budget.used()) return;
  try {
    await deps.docs.record(discordUserId);
  } catch (err) {
    console.error('GABI docs: the daily fuse could not be charged:', err instanceof Error ? err.message : err);
  }
}

/**
 * ⚠️ **THE ONE PLACE THAT DECIDES WHETHER THIS TURN MAY READ A BOOK'S TEXT, and
 * it needs THREE things to be true** — the same three `docsContextFor` needs,
 * checked against a different posture and a different port because they are
 * different owner decisions about different corpora.
 *
 * ⚠️ **It also derives THIS TURN'S SPOILER BOUND, from the question, here.** The
 * bound is threaded through the context rather than left to the tool arguments
 * for the reason design §4.3 measured: an `ord` is only meaningful relative to
 * the chunking that produced it, and a bound carried across a re-chunk leaked
 * twenty-eight chapters of book 2 past the reader's position **with no error
 * anywhere and nothing in the answer looking wrong**. Deriving it per turn, from
 * the question, is what makes that impossible rather than merely unlikely — and
 * it is deterministic rather than the model's decision, because a model asked to
 * choose its own spoiler scope chooses the generous one.
 *
 * ⚠️ **A CAPPED PERSON STILL GETS THE TOOLS OFFERED, with `capped: true`**, for
 * the reason the docs half gives: withholding them would leave a question about
 * a book's contents answered from the model's own memory of that book, which is
 * the single worst thing this feature could produce.
 */
async function booksContextFor(
  deps: Pick<MentionDeps, 'books'>,
  cfg: MentionConfig,
  discordUserId: string,
  question: string,
  /** ⚠️ For the volume they say they are on, never for a chunk position. */
  history: readonly ConversationTurn[],
  shelfCtx?: { port: ShelfPort; discordUserId: string },
): Promise<BooksToolContext | undefined> {
  if (!cfg.booksEnabled || !deps.books) return undefined;
  let capped = false;
  try {
    capped = !(await deps.books.capCheck(discordUserId)).ok;
  } catch (err) {
    // ⚠️ A fuse that cannot be read is treated as BLOWN, not as open — the same
    // direction the docs fuse fails in, and for the same reason.
    console.error('GABI books: the daily fuse could not be read:', err instanceof Error ? err.message : err);
    capped = true;
  }
  const recap = cfg.summaryToolEnabled ? recapContext(question, history) : undefined;
  return {
    port: deps.books.port,
    discordUserId,
    ...(recap ? { recap } : {}),
    budget: makeBooksBudget(),
    capped,
    // ⚠️ THE LADDER (design §3), rows 1, 2 and 8. Row 7 is per-`bookId` and is
    // resolved at tool-call time against the loader below — the turn's bound is
    // derived before any book has been chosen, so it cannot consult a per-book
    // record here without guessing which book.
    bound: deriveBound(question),
    ...(shelfCtx ? { readState: readStateLoader(shelfCtx) } : {}),
  };
}

/**
 * ⚠️ **THE READ-STATE LOADER — one query per turn, at most, and only when a book
 * is actually opened with an unresolved scope** (§3, row 7).
 *
 * ⚠️ **It reuses `ShelfPort.myReviews`, deliberately, rather than adding a
 * second Firestore read.** That call already exists, is already keyed to the
 * asker's OWN display name server-side, and is already how *"what have I
 * reviewed"* is answered. A second reader of the same collection would be a
 * second place for the rating rule to drift.
 *
 * ⚠️ **Every failure resolves to `{ ok: false }`**, which the ladder can only
 * turn into `unknown`. There is no path from a broken shelf read to
 * `whole_book`, and that asymmetry is the whole safety property: guessing
 * "finished" spoils a book, guessing "unknown" costs a question.
 */
function readStateLoader(shelfCtx: { port: ShelfPort; discordUserId: string }): () => Promise<BooksReadState> {
  let memo: Promise<BooksReadState> | null = null;
  return () => {
    if (memo) return memo;
    memo = (async (): Promise<BooksReadState> => {
      try {
        const who = await shelfCtx.port.asker(shelfCtx.discordUserId);
        if (!who.ok) return { ok: false };
        const call = await shelfCtx.port.myReviews(who.asker);
        if (!call.ok) return { ok: false };
        return {
          ok: true,
          displayName: who.asker.displayName,
          // ⚠️ Ratings only — no review TEXT is carried into a bound decision.
          // The ladder asks one question ("did they rate it?"), so it is handed
          // one fact per row.
          reviews: call.rows.map((r) => ({
            bookId: r.bookId,
            displayName: r.displayName,
            rating: r.rating,
          })),
        };
      } catch (err) {
        console.error(
          'GABI books: the read state could not be read:',
          err instanceof Error ? err.message : err,
        );
        return { ok: false };
      }
    })();
    return memo;
  };
}

/**
 * Charge the fourth daily fuse — **only if this turn actually opened a book**.
 *
 * ⚠️ `budget.used()` is the discriminator. Most turns in a book channel never
 * touch a book's text; charging them would burn a forty-a-day allowance on
 * conversations about narrators and make the fuse describe something other than
 * what it protects. Equally, a turn that DID pull prose must be charged even if
 * the model's final answer went another way — the tokens were spent either way.
 *
 * ⚠️ Never throws. A fuse that could not be written must not cost somebody the
 * answer they already received.
 */
async function chargeBooksTurn(
  deps: Pick<MentionDeps, 'books'>,
  discordUserId: string,
  books: BooksToolContext | undefined,
): Promise<void> {
  if (!deps.books || !books?.budget.used()) return;
  try {
    await deps.books.record(discordUserId);
  } catch (err) {
    console.error('GABI books: the daily fuse could not be charged:', err instanceof Error ? err.message : err);
  }
}

/**
 * Load this person's durable profile, or nothing.
 *
 * ⚠️ **Keyed on the DISCORD id in phase 1, not the estate email.** The design
 * (§3.3) says the email is the key where a link exists — and resolving it costs
 * a second Firestore read on every single turn, for a join that only matters
 * once the site panel also writes profiles. So phase 1 keys on the snowflake,
 * the panel will key on the email, and the one-time merge is phase 4. ⚠️ The two
 * namespaces (`discord:` / `estate:`) cannot collide, which is what makes
 * deferring the merge safe rather than merely cheap.
 */
async function profileFor(
  deps: Pick<MentionDeps, 'memory'>,
  cfg: MentionConfig,
  discordUserId: string,
): Promise<MemoryProfile | null> {
  if (!cfg.memoryEnabled || !deps.memory) return null;
  const key = personKey({ discordUserId });
  if (!key) return null;
  try {
    // ⚠️ **DEADLINED, 2026-08-18.** This is a Firestore GET behind a Google
    // OAuth mint — two network calls with no timeout of their own — and it sits
    // inside the `Promise.all` at the front of EVERY turn. One hung member hangs
    // the whole turn, and a hung turn is the silence a real person met in a
    // channel: no answer, no error, not even a log line.
    //
    // ⚠️ Tier 2 is colour, never evidence (see this file's header and design
    // §6), so losing it costs a nicety. Losing the TURN costs the feature. The
    // trade is not close, and the fallback is the same `null` the catch below
    // already returns.
    const { value, timedOut } = await withDeadline(deps.memory.load(key), PROFILE_READ_MS, null);
    if (timedOut) {
      console.error(
        `GABI memory: the profile read passed ${PROFILE_READ_MS}ms and was raced past; answering ` +
          'without it. She is briefly a fresh bot, which is the designed trade.',
      );
    }
    return value;
  } catch (err) {
    // ⚠️ A profile that cannot be read costs the turn NOTHING. Failing open here
    // means she is briefly a fresh bot; failing closed would mean no answer at
    // all, which is a far worse trade for a nicety.
    console.error('GABI memory: the profile could not be read:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** The rendered block, or `undefined` when there is nothing worth saying. */
function memoryBlockFrom(profile: MemoryProfile | null): string | undefined {
  return profileIsEmpty(profile) || !profile ? undefined : profilePromptBlock(profile);
}

/**
 * ⚠️ **SEEING AND CLEARING, ANSWERED DETERMINISTICALLY AND WITHOUT A MODEL.**
 *
 * A privacy control must not depend on a model correctly guessing that somebody
 * meant it. *"Forget what you know about me"* is answered by deleting, every
 * time, and the confirmation is only sent if the delete actually succeeded — a
 * cheerful "done!" over a failed delete is the worst possible lie here.
 */
async function memoryAnswer(
  action: Exclude<MemoryCommand, null>,
  deps: Pick<MentionDeps, 'memory' | 'archive'>,
  cfg: MentionConfig,
  discordUserId: string,
): Promise<AnsweredQuestion> {
  const done = (content: string): AnsweredQuestion => ({
    content,
    pending: null,
    intent: 'question',
    components: null,
  });
  if (!cfg.memoryEnabled || !deps.memory) return done(MEMORY_MSG.off);
  const key = personKey({ discordUserId });
  if (!key) return done(MEMORY_MSG.none);

  // ⚠️ Whether the 90-day archive is actually live for this surface. Both must be
  // true — the posture AND a built port — for her to tell somebody it exists.
  // Claiming a store she cannot reach would be a disclosure that is also a lie.
  const archiveLive = Boolean(cfg.memoryEnabled && deps.archive);

  /** ⚠️ Shared by `forget_history` and `forget_all` so the two can never word the
   *  same outcome differently. A partial delete is SAID; a failure never comes
   *  back as a cheerful confirmation. */
  const clearHistory = async (): Promise<
    { ok: true; deleted: number; more: boolean } | { ok: false }
  > => {
    if (!deps.archive) return { ok: false };
    const out = await deps.archive.forget(key);
    return out.ok ? { ok: true, deleted: out.deleted, more: out.more } : { ok: false };
  };

  if (action === 'forget') {
    // ⚠️ THE NOTE ONLY — and `MEMORY_MSG.cleared` names the archive and how to
    // clear it, so the narrow reading never leaves somebody believing more was
    // deleted than was. See `memory.ts`'s `MemoryCommand` header.
    const ok = await deps.memory.clear(key);
    if (!ok) return done(MEMORY_MSG.trouble);
    return done(archiveLive ? MEMORY_MSG.cleared : MEMORY_MSG.clearedNoArchive);
  }

  if (action === 'forget_history') {
    if (!archiveLive) return done(MEMORY_MSG.historyNotKept);
    const out = await clearHistory();
    if (!out.ok) return done(MEMORY_MSG.historyTrouble);
    return done(
      out.more
        ? MEMORY_MSG.historyPartlyCleared(out.deleted)
        : MEMORY_MSG.historyCleared(out.deleted),
    );
  }

  if (action === 'forget_all') {
    // ⚠️ THE NOTE FIRST, then the archive. If the second half fails the person is
    // told exactly which half went — never "done" over a delete that half
    // happened, and never a silent partial.
    const noteOk = await deps.memory.clear(key);
    if (!noteOk) return done(MEMORY_MSG.trouble);
    if (!archiveLive) return done(MEMORY_MSG.clearedNoArchive);
    const out = await clearHistory();
    if (!out.ok) return done(MEMORY_MSG.bothPartial);
    return done(
      out.more
        ? MEMORY_MSG.historyPartlyCleared(out.deleted)
        : MEMORY_MSG.bothCleared(out.deleted),
    );
  }

  return done(profileForDisplay(await profileFor(deps, cfg, discordUserId), archiveLive));
}

// ---------------------------------------------------------------------------
// The shelf, and the clarifying question it sometimes produces
// ---------------------------------------------------------------------------

/** The nibble, worded. Shared by the lookup and fix paths so one wrong-term
 * rendering cannot drift between them. */
/**
 * ⚠️ **NEVER QUOTE A STOPWORD-STRIPPED REDUCTION. AT ANY LENGTH.**
 *
 * ## The first bar was the wrong SHAPE, and it failed the same night
 *
 * Its first version counted words: a reduction of five or fewer was quotable.
 * Hours later she printed **`soemthing good read suppose`** — four words, under
 * the bar, and still a garbled echo of a person's own sentence:
 *
 * > **GABI:** *"…would you rather I dig up something good to read?"*
 * > **Sky:** *"soemthing good to read i suppose"*
 * > **GABI:** *"I looked on the estate's public shelf for **soemthing good read
 * > suppose**…"*
 *
 * ⚠️ **LENGTH WAS NEVER THE PROPERTY THAT MATTERED.** What makes a term safe to
 * show somebody is not that it is short — it is that **it is what they actually
 * typed**. `searchTermFor` is a best-effort stopword-stripper whose own header
 * calls it *"never load-bearing"*; the moment it removes a word its output is a
 * machine's paraphrase of a person's sentence, and quoting a paraphrase back as
 * though it were their request reads as not having been listened to.
 *
 * So the test is **provenance, not size**:
 *
 * | the reduction… | she quotes |
 * |---|---|
 * | came through UNCHANGED — nothing stripped | ⚠️ the term. It IS their words |
 * | dropped words, but the message was SHORT | their own sentence, verbatim |
 * | dropped words from a long message | ⚠️ nothing — she describes instead |
 *
 * A title question survives comfortably: *"The Way of Kings"* typed alone is
 * unreduced, and *"do we have The Way of Kings?"* is short enough to quote whole.
 * What can no longer happen is somebody meeting a mangled version of themselves.
 */
export const MAX_QUOTED_QUESTION_WORDS = 8;

const wordsOf = (x: string): string[] => x.trim().split(/\s+/).filter(Boolean);

/** Punctuation and case removed, so "The Way of Kings?" and "the way of kings"
 *  compare equal — a stripped question mark is not a reduction. */
const bareOf = (x: string): string =>
  x.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * ⚠️ **DOES THIS QUESTION NAME A THING WORTH LOOKING UP?**
 *
 * Owner, 2026-08-18: *"she needs to answer when she doesnt know how to
 * respond."* The shelf search had become the DEFAULT grounding for every
 * unclaimed turn — so a sentence with no book in it at all was stopword-stripped,
 * sent to the public index, and answered with *"nothing on the estate's public
 * shelf matches that"*. That is the same wrong answer three separate people met
 * in one evening, and it comes from grounding a conversation in a search nobody
 * asked for.
 *
 * ⚠️ **A SEARCH IS NOT A FALLBACK.** It is the right move when somebody named
 * something findable and the wrong move otherwise — and "otherwise" is most of
 * ordinary talk. So the lookup now needs a positive signal:
 *
 *  - a **capitalised** word that is not merely the first — how titles and names
 *    actually arrive, even in lowercase-heavy chat;
 *  - or a **short** message, where the whole sentence plausibly IS the thing
 *    (*"mistborn?"*, *"the way of kings"*);
 *  - or **quotes**, which are somebody naming a title deliberately.
 *
 * Everything else gets no grounding and an honest in-voice answer instead.
 */
export function titleShaped(question: string): boolean {
  const q = (question ?? '').trim();
  if (!q) return false;
  if (/["“”][^"“”]{2,}["“”]/.test(q)) return true;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length <= 5) return true;
  // ⚠️ Skip the first word: every sentence starts capitalised, and counting it
  // would make "Where is my order" look like a title.
  return words.slice(1).some((w) => /^[A-Z][a-z']{2,}/.test(w));
}

/**
 * ⚠️ **WHAT SHE DOES WHEN SHE GENUINELY DOES NOT KNOW.**
 *
 * The owner's own ask, and the shape it demands: acknowledge what they actually
 * said, admit she is not sure what they are after, and name a few things she CAN
 * do. ⚠️ Never a shelf search dressed as an answer, and never silence — those
 * are the two behaviours this replaces.
 */
export const DONT_KNOW_NOTE =
  '⚠️ THERE IS NOTHING TO LOOK UP HERE — this message does not name a book, an author or anything ' +
  'else searchable, so no search was run and you have no results to work from. That is FINE and it ' +
  'is not a failure.\n' +
  'Answer in your own voice, briefly: acknowledge what they actually said, say plainly if you are ' +
  'not sure what they are after, and name two or three things you CAN do — find them something to ' +
  'read, look a book up on the shelf, answer what happens in one you have read, or tell them what ' +
  'is on their own list.\n' +
  '⚠️ Do NOT say that nothing on the shelf matches, do NOT invent a search you did not run, and do ' +
  'NOT ask a question instead of giving them something. If they were just chatting, chat back.';

/**
 * What she may quote as *"I looked for X"*, or `null` when she may quote nothing.
 *
 * ⚠️ Exported so the rule is testable directly against real transcripts rather
 * than only through a rendered message.
 */
export function quotableTerm(question: string, term: string): string | null {
  const q = (question ?? '').trim();
  const t = (term ?? '').trim();
  if (!t) return null;
  // Nothing was stripped: the term IS their words.
  if (bareOf(t) === bareOf(q)) return t;
  // Something was stripped. Their own sentence is still quotable while it is
  // short enough to read as a quotation rather than a recital.
  if (wordsOf(q).length > 0 && wordsOf(q).length <= MAX_QUOTED_QUESTION_WORDS) return q;
  return null;
}

function shelfAnswer(
  question: string,
  term: string,
  books: SearchBookHit[] | null,
  failure: string | null,
  limit = MAX_MENTION_HITS,
): string {
  if (failure) return failure;
  const hits = books ?? [];
  const quotable = quotableTerm(question, term);
  // ⚠️ NOTHING MATCHED AND THERE IS NOTHING HONEST TO QUOTE. She says she is not
  // sure what to look up; she never parrots a reduction, and she never reports
  // the absence as a fact about the catalogue — a search she is not confident she
  // built is not evidence of anything.
  if (hits.length === 0 && !quotable) return MENTION_MSG.unsureWhatToSearch;
  if (hits.length === 0) {
    return `${MENTION_MSG.searched(truncate(quotable as string, 80))}\n${MENTION_MSG.none}`;
  }
  const shown = hits.slice(0, limit);
  // ⚠️ Even with hits she quotes their words or the unreduced term, never the
  // reduction. A result list does not license a mangled heading above it.
  return (
    `${MENTION_MSG.searched(truncate(quotable ?? term, 80))}\n` +
    shown.map(renderHit).join('\n') +
    (hits.length > shown.length ? MENTION_MSG.overflow(shown.length, hits.length) : '')
  );
}

/** One credential-free GET against the index's PUBLIC slice — `/have`'s own
 * lookup, reused rather than reimplemented, so the scope decision is inherited
 * rather than re-made here. */
async function shelf(
  indexBaseUrl: string,
  question: string,
): Promise<{ term: string; books: SearchBookHit[] | null; failure: string | null }> {
  const term = searchTermFor(question);
  const lookup = await lookupHave(indexBaseUrl, term);
  if (!lookup.ok) {
    return {
      term,
      books: null,
      failure:
        lookup.reason === 'unreachable'
          ? MENTION_MSG.unreachable
          : lookup.reason === 'too_short'
            ? null
            : MENTION_MSG.refused(lookup.status),
    };
  }
  return { term, books: Array.isArray(lookup.answer.books) ? lookup.answer.books : [], failure: null };
}

/** A menu row's label: the title and creator, which is what tells two editions
 * of the same book apart in a dropdown. */
export function choiceOptionFor(hit: SearchBookHit): PendingOption {
  const title = (hit.title ?? '').trim() || 'Untitled';
  const creator = (hit.creator ?? '').trim();
  return {
    label: creator ? `${title} — ${creator}` : title,
    detail: renderHit(hit),
  };
}

/**
 * ⚠️ **THE DETERMINISTIC USE OF COMPONENTS, and it is deliberately not a model
 * decision.** More than one book matched, so she genuinely does not know which
 * one was meant — that is a clarifying question with a *closed* answer set, and
 * a closed set is what a select menu is for. No model is consulted about
 * whether to offer it, which means this path is exercised end to end by tests
 * that supply no Anthropic key at all.
 *
 * A model-chosen component offer is a later phase and a bigger question (it
 * would need the model to emit a structured choice, which is a different call
 * shape from the one-short-string turn this surface uses).
 */
export function choiceFor(question: string, books: SearchBookHit[], now: number): PendingChoice | null {
  if (books.length < 2) return null;
  return {
    kind: 'book_pick',
    nonce: newNonce(),
    question: truncate(question, 200),
    options: books.slice(0, MAX_CHOICE_OPTIONS).map(choiceOptionFor),
    at: now,
  };
}

// ---------------------------------------------------------------------------
// The catalogue — narrator, duration, genre. The half the index does not hold.
// ---------------------------------------------------------------------------

/** The one field a metadata question actually asked about. Returns `''` when
 * the catalogue has the book but not that fact — which is a different answer
 * from "no such book" and is worded differently. */
function fieldValue(row: CatalogRow, field: MetadataAsk['field']): string {
  switch (field) {
    case 'narrator':
      return row.narrator;
    case 'duration':
      return row.duration;
    case 'series':
      return row.series;
    case 'genre':
      return genreLeaf(row.genre);
    case 'year':
      return yearOf(row.year);
  }
}

/**
 * ⚠️ **THE ZERO-TOKEN ANSWER TO THE OWNER'S CANONICAL QUESTION.**
 *
 * *"Who's the narrator of Way of Kings?"* is answered here, from the estate's
 * own catalogue, **with no model call at all** — so it is correct while
 * `ANTHROPIC_API_KEY_GABI` is set, and still correct the day somebody rotates
 * it and forgets to paste the new one. That is the same ladder `mentions.ts`
 * built for the keyword router, extended to the one question the feature exists
 * for.
 *
 * Returns `null` when the catalogue could not answer *at all* — unreachable, or
 * no matching title — because the caller has a second, wider place to look (the
 * index carries 1,246 rows to this shelf's 1,079, ebooks included) and falling
 * through to it beats reporting a miss this shelf alone cannot justify.
 */
/** How many volumes get their OWN title lookup when the series-name query
 *  missed them. Bounds the subrequests a long series can cost one turn. */
const SERIES_TITLE_CHECKS = 8;

/**
 * ⚠️ **THE SERIES GROUNDING (owner ask 2026-12-24).** When a question names a
 * catalogued series, fetch what the estate knows of it BEFORE the model is
 * asked: volumes in order, gaps, blurbs inside the spoiler bound, and which
 * volumes the ASKER's reading list says GABI has read (`series-brief.ts`).
 *
 * `null` means "not a series question, carry on as before": no catalogue, no
 * series named, nothing matched. ⚠️ A reading-list failure is NOT `null`: the
 * brief still goes out, saying the list could not be read, because the volumes
 * and blurbs are still true.
 *
 * ⚠️ The listing route returns at most 25 fuzzy matches per query, so one query
 * by series name cannot be trusted to cover every volume. Volumes it missed get
 * their own title query (up to `SERIES_TITLE_CHECKS`), and anything still not
 * covered is `unchecked`, never `not_read`.
 */
async function seriesGrounding(
  question: string,
  cfg: MentionConfig,
  books?: BooksToolContext,
): Promise<{ brief: string; series: string; allChecked: boolean } | null> {
  const load = await loadCatalog(
    cfg.catalogBaseUrl ?? DEFAULT_CATALOG_BASE,
    cfg.fetchOverride ? { fetch: cfg.fetchOverride } : undefined,
  );
  if (!load.ok) return null;
  const name = seriesNamedIn(load.rows, question);
  if (!name) return null;
  const answer = seriesVolumes(load.rows, name);
  if (!answer) return null;

  let read: SeriesReadState = { ok: false, why: 'not_configured' };
  let allChecked = false;
  if (books) {
    read = { ok: false, why: 'unavailable' };
    try {
      const asker = await books.port.askerEmail(books.discordUserId);
      if (asker.ok) {
        const titlesOf = (body: Record<string, unknown> | null | undefined): string[] =>
          (Array.isArray(body?.books) ? body.books : []).map((b) => String((b as { title?: unknown }).title ?? ''));
        const first = await books.port.available(asker.email, answer.series);
        if (first.ok) {
          const known = titlesOf(first.body);
          const status = new Map<string, VolumeRead>();
          // ⚠️ Only a confident `read` is taken from the series query: its 25
          // fuzzy matches cannot prove a volume ABSENT, so everything else gets
          // its own title lookup below.
          for (const v of answer.volumes) {
            if (statusFromTitles(v.title, known) === 'read') status.set(v.title, 'read');
          }
          const missed = answer.volumes.filter((v) => !status.has(v.title));
          const checks = await Promise.all(
            missed.slice(0, SERIES_TITLE_CHECKS).map(async (v) => {
              const call = await books.port.available(asker.email, v.title);
              if (!call.ok) return [v.title, 'unchecked'] as const;
              return [v.title, statusFromTitles(v.title, titlesOf(call.body))] as const;
            }),
          );
          for (const [title, st] of checks) status.set(title, st);
          allChecked = answer.volumes.every((v) => {
            const st = status.get(v.title);
            return st === 'read' || st === 'not_read';
          });
          read = { ok: true, statusOf: (title) => status.get(title) ?? 'unchecked' };
        }
      }
    } catch (err) {
      console.error('GABI series: the reading list could not be read:', err instanceof Error ? err.message : err);
      read = { ok: false, why: 'unavailable' };
      allChecked = false;
    }
  }
  return { brief: seriesBrief(answer, read, question), series: answer.series, allChecked };
}

async function catalogAnswer(cfg: MentionConfig, ask: MetadataAsk): Promise<string | null> {
  const load = await loadCatalog(
    cfg.catalogBaseUrl ?? DEFAULT_CATALOG_BASE,
    cfg.fetchOverride ? { fetch: cfg.fetchOverride } : undefined,
  );
  if (!load.ok) return null;

  const hits = searchCatalog(load.rows, ask.term, 'any', MAX_MENTION_HITS);
  const top = hits[0];
  if (!top) return null;

  const value = fieldValue(top, ask.field);
  // ⚠️ The book is here and the field is blank. SAID, not filled — this is the
  // sentence that makes "never invents a narrator" a property of the code
  // rather than a hope about the model.
  if (!value) return CATALOG_MSG.missingField(ask.field, top.title);

  const others =
    hits.length > 1
      ? `\n_${hits.length - 1} other ${hits.length === 2 ? 'title' : 'titles'} also matched **${truncate(ask.term, 60)}**._`
      : '';
  return `${renderRow(top)}${others}`;
}

/**
 * ⚠️ **THE SECOND LOOK — the index came back empty, so ask the CATALOGUE before
 * telling somebody the house has nothing.**
 *
 * Measured 2026-09-02 in the channel: *"do we have Jake's Magical Market on
 * audio?"* → **"Catalog's got nothing on that one yet."** The series has three
 * volumes on the shelf. Two independent things had to be true for that answer
 * to be produced, and both were:
 *
 *  1. `searchTermFor` left the format word `audio` in the term (fixed at
 *     source — `gabi.ts`'s `FORMAT_WORDS`), and
 *  2. ⚠️ **this lane reads the INDEX, not the CSV.** The 2026-08-31 scorer fix
 *     that handles a chatty query wrapping a title — *"does the QUERY contain
 *     the ROW?"* — lives in `catalog-data.ts` and the have lane never touches
 *     it. Its fixture tests passed all week while the live path missed.
 *
 * ⚠️ Fixing only (1) would leave the second failure loaded for the next
 * wording nobody predicted. So a zero-hit index answer now gets a second look
 * at the catalogue, whose scorer is the forgiving one, **with the WHOLE
 * question** rather than the reduction — that is the input the reverse
 * containment rule was built for.
 *
 * Returns rendered rows for the voicing pass to speak, or `null` when the
 * catalogue also has nothing (or could not be read — an outage must never
 * become an absence).
 *
 * ⚠️ **The cost is one catalogue read, memoised per isolate for 30 minutes and
 * shared with the metadata fast path**, and it is paid ONLY on the zero-hit
 * branch — the branch that was about to give a wrong answer for free.
 */
async function catalogueSecondLook(cfg: MentionConfig, question: string): Promise<string | null> {
  const load = await loadCatalog(
    cfg.catalogBaseUrl ?? DEFAULT_CATALOG_BASE,
    cfg.fetchOverride ? { fetch: cfg.fetchOverride } : undefined,
  );
  if (!load.ok) return null;
  const hits = searchCatalog(load.rows, question, 'any', MAX_MENTION_HITS);
  if (hits.length === 0) return null;
  return hits.map(renderRow).join('\n');
}

// ---------------------------------------------------------------------------
// The one answer engine, shared by every door
// ---------------------------------------------------------------------------

export interface AnsweredQuestion {
  content: string;
  pending: PendingChoice | null;
  intent: MentionIntent;
  components: unknown[] | null;
  /**
   * ⚠️ **THE T2 CONFIRM CARD'S EMBED** (design §5.3). Present only on a proposal;
   * every other lane leaves it absent and the reply carries content + components
   * exactly as before. Threaded through `say` to `deps.reply`.
   */
  embeds?: unknown[];
  /**
   * ⚠️ **AUTO-CONTINUE, and the sentence that ends it** (owner decision
   * 2026-08-18, option C).
   *
   * Present only on lanes that may run to several messages without asking
   * permission first. Its presence is what switches `say()` from "truncate with
   * a pointer" to "keep going, up to a bound" — and its text is what she says
   * when that bound is reached. Absent on every other lane, which therefore
   * behaves exactly as it did before.
   */
  overflowNote?: string;
}

/**
 * ⚠️ **THE DOCS PRE-ROUTER — a runbook question is not a shelf query.**
 *
 * Runs at the very top of `answerQuestion`, ahead of the metadata fast path and
 * ahead of every intent branch, for the same reason the Tier-1 ISBN pre-router
 * sits ahead of them: falling through would search the book catalogue for
 * *"promote audiobook site"*, find nothing, and report that miss — a statement
 * about the catalogue in reply to a question that was never about it.
 *
 * ⚠️ **It answers deterministically in the three cases where a model must not
 * be consulted at all**, because each of them is a promise the design made in
 * words:
 *
 *  1. **The link predates the email field** → the relink sentence, always.
 *     Never a shelf search, never the propose-and-deep-link flow. This is the
 *     state the owner is in until he re-runs `/link`, so it is the FIRST thing
 *     this router had to get right.
 *  2. **Not linked / the estate is unreachable** → their own sentences, kept
 *     apart so an outage never reads as "you never linked".
 *  3. **Capped** → the cap sentence, without spending a model call to say it.
 *
 * Only past all three does it spend a turn — and it spends it with **no shelf
 * grounding at all**, which also saves the `/have` subrequest the old path
 * burned on every one of these questions.
 */
async function docsAnswer(
  question: string,
  history: readonly ConversationTurn[],
  who: { discordUserId: string; guildId: string | null; authorName: string; via: MentionVia | 'component' },
  cfg: MentionConfig,
  docs: DocsToolContext,
  overrides: ModelOverrides | undefined,
  /** ⚠️ Tier 2 rides EVERY lane. Who she is talking to is not a property of
   *  which router won. */
  memoryBlock?: string,
  /** ⚠️ And so does the shelf: "what's on my TBR by Sanderson" is a book-shaped
   *  question whose answer is a reading list. */
  shelfCtx?: { port: ShelfPort; discordUserId: string },
): Promise<AnsweredQuestion> {
  const done = (content: string): AnsweredQuestion => ({
    content,
    pending: null,
    intent: 'question',
    components: null,
  });

  // ⚠️ Cheapest first, and no I/O for a cap we already know about.
  if (docs.capped) return done(DOCS_MSG.capped);

  // ⚠️ Identity BEFORE the model. The relink case must be worded by us, from
  // the link document, rather than left to a model that might paraphrase it or
  // — worse — answer the question from its own knowledge instead.
  const asker = await docs.port.askerEmail(docs.discordUserId);
  if (!asker.ok) return done(identityMessage(asker.reason));

  const spoken = await converseWithTools(
    cfg.anthropicKey,
    question,
    // ⚠️ NO GROUNDING. The old path handed the model a public-shelf miss and
    // asked it to answer a runbook question around it; the grounding was not
    // just useless but actively misleading.
    null,
    who,
    toolContext(cfg, docs, undefined, shelfCtx),
    overrides,
    history,
    memoryBlock,
  );

  // ⚠️ A docs question that goes wrong fails as a DOCS question. The sentence
  // this replaces was a catalogue miss plus an offer to change a book row.
  return done(spoken.text ?? DOCS_MSG.noAnswer);
}

/**
 * ⚠️ **THE BOOK PRE-ROUTER — "what happens in it" is not "what do we have".**
 *
 * Runs alongside the docs pre-router and for exactly the reason that one exists:
 * falling through would search the CATALOGUE for *"what's Jake's stat sheet at
 * the end of book 1"*, come back with a narrator and a running time, and report
 * that as an answer. The catalogue records nothing whatsoever about what happens
 * in a book, so a contents question answered from it is a wrong answer wearing a
 * correct-looking row.
 *
 * ⚠️ **It answers deterministically in the cases where a model must not be
 * consulted**, each of them a promise the design made in words: the link
 * predates the email field; not linked; the estate is unreachable; capped. Only
 * past all of those does it spend a turn — and with **no shelf grounding**,
 * which also saves the `/have` subrequest.
 */
async function booksAnswer(
  question: string,
  history: readonly ConversationTurn[],
  who: { discordUserId: string; guildId: string | null; authorName: string; via: MentionVia | 'component' },
  cfg: MentionConfig,
  books: BooksToolContext,
  overrides: ModelOverrides | undefined,
  memoryBlock?: string,
  shelfCtx?: { port: ShelfPort; discordUserId: string },
  /** ⚠️ True when `question` is an EARLIER question being re-issued because they
   *  have just answered her scope ask. The grounding has to say so, or the model
   *  answers it as though it had been asked afresh and asks the scope question
   *  again — which is the failure, one turn later. */
  scopeResumed = false,
): Promise<AnsweredQuestion> {
  // ⚠️ Every book answer carries the overflow sentence, so a long one becomes
  // consecutive messages rather than a question about whether to continue. The
  // permission turn is retired here: measured, it did not pause the answer, it
  // gave the model a chance to re-print it (design §10e).
  const done = (content: string): AnsweredQuestion => ({
    content,
    pending: null,
    intent: 'question',
    components: null,
    overflowNote: BOOKS_MSG.moreToCome,
  });

  // ⚠️ Cheapest first, and no I/O for a cap we already know about.
  if (books.capped) return done(BOOKS_MSG.capped);

  // ⚠️ Identity BEFORE the model, so the relink case is worded by us from the
  // link document rather than left to a model that might answer the question
  // from its own memory of the book instead.
  const asker = await books.port.askerEmail(books.discordUserId);
  if (!asker.ok) return done(booksIdentityMessage(asker.reason));

  const spoken = await converseWithTools(
    cfg.anthropicKey,
    question,
    // ⚠️ NO GROUNDING for an ordinary plot question. Handing the model a
    // public-shelf miss and asking it to answer around it is not merely useless
    // but actively misleading — the shape of the failure this router prevents.
    //
    // ⚠️ **EXCEPT FOR A THEMATIC ONE**, where the grounding is not data but an
    // OBLIGATION: report per book what the searches actually returned, and never
    // join scattered snippets into an arc. `BOOKS_THEMATIC_NOTE` carries the
    // 14:15 transcript that earned it — a romance arc across books 11-14 that
    // never happened, told fluently and confidently.
    //
    // ⚠️ **AND FOR A FRESH ASK WITH AN OLD EXCHANGE STILL IN THE WINDOW** — the
    // 14:06 stale anchor, where "show me Jake's most recent character sheet" was
    // answered "[Continuing Jake's sheet — Profession Skills onwards]" from a
    // listing that had stopped thirty-four minutes earlier. No detector did
    // that; the model did, because the window still held the old partial and a
    // model that can see where a list stopped will resume it.
    [
      thematicAsk(question) ? BOOKS_THEMATIC_NOTE : '',
      // ⚠️ **AND FOR A RESUMED QUESTION** — the 2026-09-03 scope answer. This one
      // also SUPPRESSES the fresh-ask note below, which would be exactly wrong
      // here: this turn IS a continuation, and it is one she asked for.
      scopeResumed ? BOOKS_SCOPE_RESUMED_NOTE : '',
      !scopeResumed && !continuationShape(question) && history.some((t) => t.role === 'assistant')
        ? BOOKS_FRESH_ASK_NOTE
        : '',
    ]
      .filter(Boolean)
      .join('\n\n') || null,
    who,
    // ⚠️ BOOKS ONLY, mirroring `docsAnswer` exactly. Describing the docs corpus
    // on a turn routed as a plot question is input tokens spent describing a
    // capability the router has already decided is not what was asked for.
    toolContext(cfg, undefined, books, shelfCtx),
    overrides,
    history,
    memoryBlock,
  );

  // ⚠️ A book question that goes wrong fails as a BOOK question, and the
  // sentence says the wobble was ours rather than implying the book lacks it.
  return done(spoken.text ?? BOOKS_MSG.noAnswer);
}

/**
 * ⚠️ **THE SHELF PRE-ROUTER — "what haven't I read" is not "what do we have".**
 *
 * The THIRD member of the family `docsAnswer` and `booksAnswer` belong to, built
 * to the same shape on purpose after the same failure happened a third time:
 * *"@GABI what haven't I read by Sanderson?"* — one of `my_unread`'s own
 * prescribed lines — was answered *"nothing on the estate's public shelf matches
 * **not read by Sanderson**"*. The four shelf tools were live, offered and
 * unreachable, because the intent classifier had already sent the turn to the
 * public-index branch, which never calls a model at all.
 *
 * ⚠️ **The identity check is CONDITIONAL, and that is the one way this differs
 * from its two siblings.** `book_reviews` reads content the estate sites publish
 * to anonymous visitors, so *"what did Sam think of Mistborn?"* must be answered
 * for somebody who has never linked. Requiring `/link` there would refuse a
 * question the web answers to strangers — so only the PERSONAL half waits behind
 * the link document.
 */
async function personalShelfAnswer(
  question: string,
  history: readonly ConversationTurn[],
  who: { discordUserId: string; guildId: string | null; authorName: string; via: MentionVia | 'component' },
  cfg: MentionConfig,
  shelfCtx: { port: ShelfPort; discordUserId: string },
  overrides: ModelOverrides | undefined,
  memoryBlock?: string,
): Promise<AnsweredQuestion> {
  // ⚠️ Every shelf answer carries the overflow sentence: a TBR of forty rows or
  // a year of reviews becomes labelled consecutive messages rather than a
  // truncation with an ellipsis. REUSED machinery, per design §3 — a second
  // implementation of "this answer is long" is a second place for the
  // permission-loop to come back.
  const done = (content: string): AnsweredQuestion => ({
    content,
    pending: null,
    intent: 'question',
    components: null,
    overflowNote: SHELF_MSG.moreToCome,
  });

  // ⚠️ Identity BEFORE the model, for the reason both siblings give: the relink
  // sentence must be worded by us from the link document rather than left to a
  // model that might paraphrase it — or, worse, answer from the public
  // catalogue and present it as the person's own list.
  //
  // ⚠️ **BUT NOT FOR THE PUBLIC HALF.** A question about what somebody ELSE
  // said is answered from public site content, so it never reads the link
  // document at all — the same property `tool-exec.ts` gives `book_reviews`.
  let asker: ShelfAsker | null = null;
  if (!shelfPublicIntent(question)) {
    const resolved = await shelfCtx.port.asker(shelfCtx.discordUserId);
    if (!resolved.ok) return done(shelfIdentityMessage(resolved.reason));
    asker = resolved.asker;
  }

  // ── ⚠️ THE NOT-REVIEWED ARITHMETIC, DONE BEFORE THE MODEL IS CONSULTED ────
  //
  // The 16:25 defect: the lane WAS entered, the tools WERE in front of her, and
  // she asked the owner "have you worked through Stormlight and Mistborn?" — a
  // question `my_reviews` answers exactly. ⚠️ **ENTERING THE LANE IS NOT CALLING
  // THE TOOL**, which is the morning's lesson one layer deeper.
  //
  // ⚠️ The fix is NOT a sterner instruction. "You must call the tool" is the same
  // category of hope as "be honest". So the arithmetic runs HERE — the move that
  // makes the suggestion lane un-interviewable — and she is handed the finished
  // result, leaving nothing to interview anybody about.
  let unreadGrounding: string | null = null;
  const ask = unreadAsk(question);
  if (ask && asker) {
    const worked = await gatherNotReviewed({
      catalogBaseUrl: cfg.catalogBaseUrl ?? DEFAULT_CATALOG_BASE,
      ask,
      port: shelfCtx.port,
      asker,
      ...(cfg.fetchOverride ? { fetchOverride: cfg.fetchOverride } : {}),
    });
    // ⚠️ `null` means the CATALOGUE could not be read, and without it there is no
    // answer. It falls through to the ordinary tool turn rather than inventing
    // one — the tools may still succeed where this did not.
    if (worked) {
      unreadGrounding = [
        renderNotReviewed(worked),
        UNREAD_NOTE,
        SHELF_DELIVER_NOTE,
        SHELF_NO_INTERVIEW_NOTE,
        SHELF_SOFT_CLAIM_NOTE,
      ].join('\n');
    }
  }

  const spoken = await converseWithTools(
    cfg.anthropicKey,
    question,
    // ⚠️ NO PUBLIC-SHELF GROUNDING — that grounding IS the 15:40 bug. Handing the
    // model "nothing on the public shelf matches *not read by Sanderson*" and
    // asking it to answer a question about somebody's own reading is how that
    // miss got said out loud.
    //
    // ⚠️ What CAN be here is the finished not-reviewed arithmetic with its
    // delivery shape. On every OTHER shelf question the anti-interview rule still
    // rides alone, because the ask-instead-of-deliver move is available on all of
    // them — it was merely most tempting on the biggest one.
    unreadGrounding ?? SHELF_NO_INTERVIEW_NOTE,
    who,
    // ⚠️ SHELF + the Tier-0 catalogue (which `toolsForApi` always returns), and
    // deliberately neither docs nor book text: "what have I not got to by
    // Sanderson" needs the catalogue to know what Sanderson the house holds and
    // the shelf to know what the asker has reviewed. Describing the corpus or
    // the book text on this turn is input tokens spent on a capability the
    // router has already decided was not asked for.
    toolContext(cfg, undefined, undefined, shelfCtx),
    overrides,
    history,
    memoryBlock,
  );

  return done(spoken.text ?? SHELF_MSG.noAnswer);
}

/**
 * ⚠️ **THE SUGGESTION LANE — the format question, the gate, and the grounding.**
 *
 * Owner ask, verbatim: *"I also need Gabi to give book suggestions and clarify
 * if I want audio physical or ebook. For physical I only want her to suggest a
 * physical book to a linked person who can view a book from the table she's
 * suggesting"*.
 *
 * The order below is the design, and each step can refuse before the next costs
 * anything:
 *
 *  1. **Which format?** — from the question, else from the profile, else ONE
 *     clarifying question and nothing else happens this turn.
 *  2. **The gate** — audio ungated, ebook behind `vis_ebooks`, physical behind
 *     *"can this person open that shelf"*. ⚠️ **Asked before anything is
 *     gathered**, so somebody who may not be suggested a physical book does not
 *     have their reading list read in order to be told so.
 *  3. **The gathering** — the catalogue and the asker's own shelf, in parallel,
 *     both read THIS turn.
 *  4. **The turn** — grounded on a closed list of real rows.
 */
async function suggestAnswer(
  question: string,
  history: readonly ConversationTurn[],
  who: { discordUserId: string; guildId: string | null; authorName: string; via: MentionVia | 'component' },
  cfg: MentionConfig,
  overrides: ModelOverrides | undefined,
  ctx: {
    shelf?: { port: ShelfPort; discordUserId: string };
    books?: BooksToolContext;
    delegated?: { port: DelegatePort; instances: readonly LibraryInstance[] };
    profileNotes?: readonly string[];
    /** ⚠️ The format they gave when answering her clarifying question. It
     *  outranks the profile's learned preference: a stated answer beats a
     *  remembered habit, always. */
    answeredFormat?: SuggestFormat;
  },
  memoryBlock?: string,
): Promise<AnsweredQuestion> {
  const done = (content: string, overflow = true): AnsweredQuestion => ({
    content,
    pending: null,
    intent: 'question',
    components: null,
    ...(overflow ? { overflowNote: SUGGEST_MSG_MORE } : {}),
  });

  // ── 1. ⚠️ THE FORMAT — AND THE CLARIFY NO LONGER REPLACES THE ANSWER ─────
  //
  // ⚠️ **CHANGED 2026-08-18 AFTER THE FIRST REAL NON-OWNER USER.** This branch
  // used to `return SUGGEST_MSG.clarify` and nothing else: a stranger who asked
  // for something to listen to got a question back and no books. That is the
  // ask-instead-of-deliver defect this estate had already written up TWICE the
  // same day — `shelf-flow.ts`'s header records the second — arriving a third
  // time in the newest lane.
  //
  // > **One refining question is welcome AFTER a real answer, never instead of
  // > one.**
  //
  // So an unstated format now falls back to **AUDIO**, which is not a guess with
  // consequences: it is the PUBLIC slice `audiobooks.heygabi.ai` already
  // publishes to the open internet, ungated for the same reason `/have` is
  // (`gabi_suggest_audio_ready` is `suggestOn()` and nothing else). ⚠️ **No gate
  // is bypassed and no shelf is opened** — the ebook and physical gates are
  // reached only by a format somebody actually NAMED, exactly as before, and
  // `formatAsked`'s explicit-word rule is untouched.
  // ⚠️ PRECEDENCE, and it is a decision: what they said THIS turn, then what
  // they said when she asked, then what her profile learned.
  const stated = formatAsked(question) ?? ctx.answeredFormat ?? null;
  const learned = stated ? null : formatFromProfileNotes(ctx.profileNotes);
  const chosen: SuggestFormat | null = stated ?? learned;
  const format: SuggestFormat = chosen ?? 'audio';
  const assumedPublic = chosen === null;

  // ── 2. ⚠️ THE GATE, BEFORE THE GATHERING ────────────────────────────────
  const gate = await suggestGate(format, {
    discordUserId: who.discordUserId,
    ...(ctx.books ? { books: ctx.books.port } : {}),
    ...(ctx.delegated ? { delegated: ctx.delegated } : {}),
  });
  if (!gate.ok) return done(gate.message, false);

  // ── 3. the gathering, both halves in this turn ───────────────────────────
  // ── ⚠️ THE PHYSICAL SOURCE: the library's OWN shelf, not a CSV join ──────
  //
  // The gate above has already decided this person may be pointed at that
  // instance. This reads it. ⚠️ `null` on any failure — unreachable, refused,
  // unreadable — and the lane's empty constant then says the lookup came back
  // empty and names it as OUR limit. It may never become a claim about what the
  // house owns, which is the exact defect this source replaces.
  let browsed: Awaited<ReturnType<DelegatePort['browseWorks']>> | null = null;
  if (format === 'physical' && ctx.delegated) {
    const instance = ctx.delegated.instances.find((i) => i.app === PHYSICAL_SOURCE_INSTANCE);
    const link = instance ? await ctx.delegated.port.linkedUid(who.discordUserId) : null;
    if (instance && link?.ok) {
      browsed = await ctx.delegated.port.browseWorks(instance, link.uid);
    }
  }

  const gathered = await gatherSuggestions({
    catalogBaseUrl: cfg.catalogBaseUrl ?? DEFAULT_CATALOG_BASE,
    format,
    ...(format === 'physical' ? { browsed: browsed ? { rows: browsed.rows, total: browsed.total } : null } : {}),
    ...(ctx.shelf ? { shelf: ctx.shelf } : {}),
    ...(cfg.fetchOverride ? { fetchOverride: cfg.fetchOverride } : {}),
    ...(cfg.shelves ? { shelves: cfg.shelves } : {}),
  });
  // ⚠️ NO CATALOGUE MEANS NO SUGGESTION, and it is worded as our outage. An
  // empty list dressed as an answer would say "there is nothing for you" about a
  // shelf of 1,079 books.
  if (!gathered) return done(SUGGEST_MSG.estateUnreachable, false);
  if (gathered.candidates.length === 0) {
    // ⚠️ The "browse the real shelf" link is the shelf she ACTUALLY looked at,
    // taken from the routed instance rather than typed into the sentence
    // (survey §3.4, `suggest.ts:592`).
    return done(SUGGEST_MSG.nothingLeft(format, physicalShelfUrl(ctx.delegated?.instances)), false);
  }

  // ── 4. ⚠️ GROUNDED ON A CLOSED LIST OF ROWS READ THIS TURN ───────────────
  const moodHints = suggestMoodHints(question);
  const grounding = [
    renderSuggestions(gathered.candidates, format),
    SUGGEST_NOTE,
    learned ? SUGGEST_ASSUMED_NOTE(learned) : '',
    SUGGEST_NO_FABRICATION_NOTE,
    // ⚠️ The picks come FIRST and the format question comes after them, in one
    // short clause. Reversing that is what produced a question and no books.
    assumedPublic ? SUGGEST_AUDIO_FIRST_NOTE : '',
    // ⚠️ A MOOD IS A REQUIREMENT. "It makes me fall asleep" told us the shelf and
    // the pace before he ever said what he wanted; ignoring it and returning the
    // house's most acclaimed doorstopper would be a correct answer to a question
    // nobody asked.
    moodHints.length > 0 ? `⚠️ WHAT THEY ACTUALLY ASKED FOR: ${moodHints.join('; ')}.` : '',
    gathered.shelfUnavailable ? SUGGEST_SHELF_DOWN_NOTE : '',
  ]
    .filter(Boolean)
    .join('\n');

  const spoken = await converseWithTools(
    cfg.anthropicKey,
    question,
    grounding,
    who,
    // ⚠️ The shelf and catalogue tools stay in front of her so a follow-up
    // inside the same turn — "anything shorter?" — is one more lookup rather
    // than an apology. Docs and book text are not: neither can answer "what
    // should I read".
    toolContext(cfg, undefined, undefined, ctx.shelf),
    overrides,
    history,
    memoryBlock,
  );

  // ⚠️ With no key the CANDIDATES THEMSELVES are already a correct, complete and
  // honest answer — real rows with real reasons. Falling back to them beats
  // falling back to an apology.
  // ⚠️ And the keyless fallback carries the clarify SENTENCE too, appended after
  // the picks. Otherwise the one path with no model is the one path that goes
  // back to answering a request with a question.
  const fallback =
    renderSuggestions(gathered.candidates, format) +
    (assumedPublic ? `\n\n${SUGGEST_MSG.clarify}` : '');
  return done(spoken.text ?? fallback);
}

/**
 * ⚠️ **THE FORMAT QUESTION, DEMOTED FROM "INSTEAD OF" TO "AFTER".**
 *
 * The owner's ask was *"clarify if I want audio physical or ebook"* and that is
 * still honoured — it is asked, once, in her own words. What changed on
 * 2026-08-18 is WHEN: a person who asks for something to read and receives only
 * a question has been given nothing, and the first stranger to use GABI was
 * given exactly that.
 */
const SUGGEST_AUDIO_FIRST_NOTE =
  '⚠️ THEY DID NOT SAY WHICH FORMAT, so these picks are from the AUDIOBOOK shelf — the public one. ' +
  'Give the picks FIRST and properly. Then, in ONE short closing clause, say you can look on the ' +
  'ebook or physical shelves instead if they would rather. ⚠️ Do not lead with the question, do not ' +
  'apologise for choosing, and do not imply the other shelves are unavailable — they are simply not ' +
  'what you looked at this time.';

/** ⚠️ Kept beside the lane rather than in `suggest.ts` because it is a property
 *  of THIS surface's auto-continue, not of the suggestion contract. */
const SUGGEST_MSG_MORE =
  "There's more where that came from — say the word and I'll keep going.";

/** ⚠️ The suggestions are still REAL ROWS; what failed is the personalisation.
 *  She must not imply she checked what they had already got to when she could
 *  not. */
const SUGGEST_SHELF_DOWN_NOTE =
  "⚠️ Their own shelf could NOT be read this turn, so these are NOT filtered by what they have " +
  'already written about. Say so in one short clause — never imply you checked.';

/**
 * ⚠️ **THE PERSONALITY VISIBILITY LANE** — three questions, three answers, and
 * two of them are refusals.
 *
 * Owner order 2026-08-18. ⚠️ **It does NOT undo the hidden pin's secrecy**: the
 * instruction was *"don't tell end users"* about the COMMAND, and no string
 * reachable from here names it. Answering *"what are you being with me"* with a
 * dodge would read as a malfunction, which is worse than the fact.
 */
async function personaVisibilityAnswer(
  ask: NonNullable<ReturnType<typeof personaQuery>>,
  cfg: MentionConfig,
  deps: Pick<MentionDeps, 'persona'>,
  discordUserId: string,
  docs?: DocsToolContext,
): Promise<AnsweredQuestion> {
  const done = (content: string): AnsweredQuestion => ({
    content,
    pending: null,
    intent: 'smalltalk',
    components: null,
  });

  // ⚠️ OFF IS NOT SILENT. A straight question met with nothing reads as a bug
  // rather than as a switch — the same rule every other lane's off obeys.
  if (cfg.personalityEnabled === false) return done(PERSONA_VISIBILITY_MSG.switchedOff);

  if (ask.kind === 'other') return done(PERSONA_VISIBILITY_MSG.notYours);

  if (ask.kind === 'self') {
    // ⚠️ READ LIVE, THIS TURN. Never from what she said earlier — her own
    // previous message is not evidence, and two turns of a chat have already
    // contradicted each other that way on the book lane.
    const state = deps.persona?.read ? await deps.persona.read(discordUserId) : null;
    return done(personaSelfAnswer(state));
  }

  // ── the ROSTER, devops only ──────────────────────────────────────────────
  const verdict = await checkDevops(docs?.port, discordUserId);
  const refusal = devopsRefusal(verdict, {
    notDevops: PERSONA_VISIBILITY_MSG.notDevops,
    unlinked: PERSONA_VISIBILITY_MSG.rosterNotLinked,
    linkIncomplete: PERSONA_VISIBILITY_MSG.rosterLinkIncomplete,
    unreachable: PERSONA_VISIBILITY_MSG.rosterUnreachable,
    notConfigured: PERSONA_VISIBILITY_MSG.rosterNotConfigured,
  });
  if (refusal) return done(refusal);

  if (!deps.persona?.roster) return done(PERSONA_VISIBILITY_MSG.rosterNotConfigured);
  const rows = await deps.persona.roster();
  // ⚠️ The auto-continue note rides this one: a household roster is short today
  // and a server's is not, and a truncated roster is a roster that lies by
  // omission about who is on it.
  return {
    content: renderPersonaRoster(rows),
    pending: null,
    intent: 'smalltalk',
    components: null,
    overflowNote: "That's as far as one message goes — say the word and I'll list the rest.",
  };
}

/**
 * ⚠️ **THE DEVOPS SET/CLEAR** — *"make Sam's personality cozy"*.
 *
 * Semantics identical to a self-pin, by design: same key, same field, same
 * last-write-wins, same immediate effect. What differs is only that the WRITER
 * is recorded and the roster shows it.
 *
 * ⚠️ **NO NOTIFICATION TO THE TARGET.** The knob stays invisible, which is the
 * same order that made the self-pin invisible.
 */
async function personaAdminAnswer(
  cmd: NonNullable<ReturnType<typeof personaAdminCommand>>,
  cfg: MentionConfig,
  deps: Pick<MentionDeps, 'persona'>,
  askerId: string,
  docs?: DocsToolContext,
): Promise<AnsweredQuestion> {
  const done = (content: string): AnsweredQuestion => ({
    content,
    pending: null,
    intent: 'smalltalk',
    components: null,
  });

  if (cfg.personalityEnabled === false) return done(PERSONA_VISIBILITY_MSG.switchedOff);
  if (cmd.kind === 'needs-mention') return done(PERSONA_ADMIN_MSG.needsMention);

  // ⚠️ **ON THEMSELVES IT IS JUST THE EXISTING HIDDEN PIN**, and it needs no
  // devops standing at all — anybody may choose how she is with them. Checked
  // BEFORE the gate so an ordinary person mentioning themselves is never told
  // they lack a role for something they already had.
  const onSelf = cmd.target === askerId;

  if (!onSelf) {
    const verdict = await checkDevops(docs?.port, askerId);
    const refusal = devopsRefusal(verdict, {
      notDevops: PERSONA_ADMIN_MSG.notDevops,
      unlinked: PERSONA_VISIBILITY_MSG.rosterNotLinked,
      linkIncomplete: PERSONA_VISIBILITY_MSG.rosterLinkIncomplete,
      unreachable: PERSONA_VISIBILITY_MSG.rosterUnreachable,
      notConfigured: PERSONA_VISIBILITY_MSG.rosterNotConfigured,
    });
    if (refusal) return done(refusal);
  }

  if (cmd.kind === 'set-unknown') {
    // ⚠️ IN VOICE, and it does not list the eleven — the roster of tropes is not
    // a menu for end users, and an operator who needs it has the docs.
    return done(PERSONA_ADMIN_MSG.unknownTrope(cmd.word));
  }
  if (!deps.persona) return done(PERSONA_VISIBILITY_MSG.rosterNotConfigured);

  // ⚠️ `self` when somebody set their own, `devops:<id>` otherwise. The roster
  // prints the difference, which is the whole reason it is stored.
  const writer: PersonaWriter = onSelf ? 'self' : devopsWriter(askerId);
  try {
    if (cmd.kind === 'clear') {
      await deps.persona.clear(cmd.target, writer);
      // ⚠️ On themselves it stays SILENT about the mechanism — the hidden pin's
      // own acknowledgement shape. Only an operator gets a confirmation, because
      // an operator instruction that succeeds silently is indistinguishable from
      // one that was ignored.
      return done(onSelf ? 'Alright.' : PERSONA_ADMIN_MSG.cleared(cmd.target));
    }
    await deps.persona.pin(cmd.target, cmd.trope, writer);
    if (onSelf) return done(PERSONA_ACK[cmd.trope]);
    return done(PERSONA_ADMIN_MSG.set(cmd.target, TROPE_VOICES[cmd.trope]?.label ?? cmd.trope));
  } catch (err) {
    console.error('GABI persona admin: the write failed:', err instanceof Error ? err.message : err);
    return done(PERSONA_ADMIN_MSG.trouble);
  }
}

/**
 * ⚠️ **FIVE OUTCOMES, FIVE SENTENCES** — the estate's no-bare-status rule
 * applied to one boolean. `null` means "carry on"; anything else is the sentence
 * to say, and the four causes stay apart because their fixes differ: not signed
 * in / link predates the check / insufficient role / we could not tell.
 */
function devopsRefusal(
  verdict: DevopsVerdict,
  say: {
    notDevops: string;
    unlinked: string;
    linkIncomplete: string;
    unreachable: string;
    notConfigured: string;
  },
): string | null {
  switch (verdict.kind) {
    case 'devops':
      return null;
    case 'not_devops':
      return say.notDevops;
    case 'unlinked':
      return say.unlinked;
    case 'link_incomplete':
      return say.linkIncomplete;
    case 'not_configured':
      return say.notConfigured;
    case 'unreachable':
      return say.unreachable;
  }
}

/**
 * Turn a question plus a remembered conversation into what she says next.
 *
 * Pure of the STORE — it reads history and returns what should be remembered,
 * but writes nothing. Every caller (mention, reply, DM, modal submit) goes
 * through here, so the ladder cannot drift between the doors.
 */
async function answerQuestion(
  question: string,
  history: readonly ConversationTurn[],
  who: { discordUserId: string; guildId: string | null; authorName: string; via: MentionVia | 'component' },
  cfg: MentionConfig,
  now: number,
  /** ⚠️ Lazy and memoised — see `panelFor`. Every caller passes one; a surface
   * with no identity port passes one that resolves statically, so this function
   * has no branch for "asker-aware or not" and cannot grow one. */
  panel: PanelLink,
  docs?: DocsToolContext,
  books?: BooksToolContext,
  /** ⚠️ Tier 2. The rendered block, and the deps needed to SHOW or CLEAR it.
   *  `notes` is the profile's own free text, read once by the caller and passed
   *  down so the suggestion lane can learn a format preference without a second
   *  Firestore GET. */
  memory?: {
    block?: string;
    notes?: readonly string[];
    deps: Pick<MentionDeps, 'memory'>;
    discordUserId: string;
  },
  /** ⚠️ `block` is the rendered voice for THIS turn; `deps` is the pin. */
  persona?: { block?: string; deps: Pick<MentionDeps, 'persona'>; discordUserId: string },
  /** ⚠️ Tier 0d. Present only when the posture is on AND a port was built. */
  shelfCtx?: { port: ShelfPort; discordUserId: string },
  /** ⚠️ Tier 1's port, needed here by the SUGGESTION lane rather than by a write:
   *  `whoami` is the only per-instance signal that can answer "can this person
   *  open that shelf", which is the physical gate the owner asked for. */
  delegatedCtx?: { port: DelegatePort; instances: readonly LibraryInstance[] },
  /** ⚠️ Tier 4. Present only when the posture is on AND a port was built. The
   *  `person` is resolved by the caller from the asker's own identity — see
   *  `gabi-tools.ts`'s recall array for why no tool parameter could carry it. */
  recallCtx?: { port: ArchivePort; person: string },
  /**
   * ⚠️ **TIER 2 CONFIRM — the propose trigger for the `fix_request` lane.**
   * Present ONLY when `cfg.confirmT2` is on AND a proposer port was built
   * (`handleMention` gates it), so its mere presence is the flag being on. The
   * `currentPending` is the loaded slot, so a displaced confirm can be named as
   * dropped (design §2.1). Absent → the fix lane is byte-for-byte the pre-confirm
   * propose-and-deep-link answer.
   */
  confirmCtx?: {
    proposer: ConfirmProposer;
    currentPending: ConfirmChangePending | null;
  },
): Promise<AnsweredQuestion> {
  const overrides = modelOverrides(cfg);

  // ── ⚠️ THE MEMORY CONTROL, AHEAD OF EVERY OTHER ROUTER ────────────────────
  //
  // "Forget what you know about me" must never reach a shelf search, a docs
  // search or a book search — and it must never be a model's judgement call.
  // This is a privacy control, so it is deterministic and it goes first.
  const memoryAsk = memoryCommand(question);
  if (memoryAsk && memory) {
    cfg.trace?.lane('memory');
    if (!cfg.memoryEnabled) cfg.trace?.hid('memory_switched_off');
    return await memoryAnswer(memoryAsk, memory.deps, cfg, memory.discordUserId);
  }

  // ── ⚠️ THE HIDDEN PIN — deterministic, and it EXPLAINS NOTHING ────────────
  //
  // Owner: "we can also have a command to pick a personality but don't tell end
  // users that." So there is no confirmation sentence, no "personality set to
  // X", and nothing anywhere in user-facing text that mentions it exists. She
  // simply answers in the new voice, starting with an in-character line.
  //
  // ⚠️ Deterministic for the same reason the memory control is: a model deciding
  // somebody *probably* meant to change her personality is a model that changes
  // it when they said something else.
  // ⚠️ ONE BLOCK, in a fixed order: who she is talking TO, then how hard she is
  // allowed to go, then how she sounds. Personality goes LAST so the voice is
  // the freshest instruction — and it is APPENDED to the system prompt, never
  // substituted for any of it, which is the structural half of "tone, never
  // truth".
  //
  // ⚠️ THE INTENSITY DIAL SITS IN THE MIDDLE, AND THAT PLACEMENT IS THE SAFETY
  // ARGUMENT (owner ask 2026-09-01). The persona block ends with the PG-13
  // register clause and the invariance clause; putting the roast licence AFTER
  // it would move both of those further from the instruction they qualify, and
  // `personality.ts`'s own header says a rule three paragraphs from an
  // instruction is a rule that loses to it. So the licence is qualified by the
  // clauses rather than the other way round, and the dial carries its own
  // written floor besides.
  const extraBlock =
    [memory?.block, cfg.edgeBlock, persona?.block].filter(Boolean).join('\n') || undefined;

  const personaAsk = personaCommand(question);
  if (personaAsk && persona?.deps.persona) {
    cfg.trace?.lane('persona');
    if (personaAsk.kind === 'clear') {
      await persona.deps.persona.clear(persona.discordUserId);
      // ⚠️ Answered in whatever voice she currently has, saying nothing about
      // the mechanism — a person who typed "be yourself" gets a normal reply.
      return { content: 'Alright.', pending: null, intent: 'smalltalk', components: null };
    }
    await persona.deps.persona.pin(persona.discordUserId, personaAsk.trope, 'self');
    return {
      content: PERSONA_ACK[personaAsk.trope],
      pending: null,
      intent: 'smalltalk',
      components: null,
    };
  }

  // ── ⚠️ THE DEVOPS SET/CLEAR, and then the VISIBILITY QUESTION ────────────
  //
  // Both are deterministic and both go here, ahead of every lane that costs
  // anything, for the reason the memory control and the pin do: a model deciding
  // somebody *probably* meant to change how she talks to a THIRD PARTY is a model
  // that changes it when they said something else.
  //
  // ⚠️ ORDER: the ADMIN command is checked before the QUESTION. "make <@1> cozy"
  // contains a persona noun and could be read as an enquiry; an instruction
  // misread as a question does nothing and looks broken, while a question
  // misread as an instruction changes somebody's state — so the ambiguous
  // reading loses to the explicit verb.
  if (persona) {
    const admin = personaAdminCommand(question);
    if (admin) {
      return await personaAdminAnswer(admin, cfg, persona.deps, persona.discordUserId, docs);
    }
    const query = personaQuery(question);
    if (query) {
      // ⚠️ Somebody mentioning THEMSELVES is asking about themselves, and only
      // this layer knows who "themselves" is — which is why the detector reports
      // the target rather than deciding.
      const resolved =
        query.kind === 'other' && query.target === persona.discordUserId
          ? ({ kind: 'self' } as const)
          : query;
      return await personaVisibilityAnswer(resolved, cfg, persona.deps, persona.discordUserId, docs);
    }
  }

  // ── ⚠️ THE RECALL PRE-ROUTER — the FIFTH of this family ──────────────────
  //
  // ⚠️ **IT SITS AFTER THE MEMORY CONTROLS AND BEFORE EVERY LANE THAT COSTS
  // ANYTHING**, and both halves of that are decisions:
  //
  //  - AFTER the show/forget controls and the persona controls, because those
  //    are deterministic and free — and because "forget what we talked about" is
  //    a DELETION request containing every word a recall question contains.
  //    Reading a privacy control as a search would be the worst misreading
  //    available in this lane.
  //  - BEFORE docs/suggest/shelf/books, because `recallIntent` is the NARROWEST
  //    detector on this surface by construction (`archive.ts` explains: every
  //    pattern names the conversation itself — we talked, I told you, you said,
  //    do you remember — so a sentence that merely looks backwards does not
  //    match). A narrower detector can safely run first; that is the same
  //    argument that puts `docsIntent` ahead of the rest.
  //
  // ⚠️ **THE SEARCH RUNS AHEAD OF THE MODEL** (`recall-flow.ts`). That is not a
  // latency choice — it is the safety property. A model asked "what did I tell
  // you about X?" with no result in front of it will produce something fluent,
  // specific, and about a conversation that never happened.
  if (recallIntent(question)) {
    cfg.trace?.lane('recall');
    if (recallCtx) {
      const found = await gatherRecall({
        question,
        port: recallCtx.port,
        person: recallCtx.person,
      });
      // ⚠️ An outage or a subjectless ask is said VERBATIM with no model call:
      // a model handed "the store did not answer" paraphrases it into something
      // that sounds like a finding about the person's own history.
      if (found.say) {
        cfg.trace?.hid('recall_unavailable');
        return { content: found.say, pending: null, intent: 'question', components: null };
      }
      const spoken = await converseWithTools(
        cfg.anthropicKey,
        question,
        found.grounding,
        who,
        // ⚠️ The recall tool stays in front of her so a follow-up inside the
        // same turn — "and what did I say after that?" — is one more search
        // rather than an apology. Docs and book text are not offered: neither
        // can answer a question about a conversation.
        toolContext(cfg, undefined, undefined, shelfCtx, recallCtx),
        overrides,
        history,
        extraBlock,
      );
      // ⚠️ With no key the GROUNDING ITSELF is already a correct, complete and
      // honest answer — real dated lines, or an explicit "nothing matched" that
      // says how far back it looked.
      return {
        content: spoken.text ?? (found.grounding as string),
        pending: null,
        intent: 'question',
        components: null,
      };
    }
    if (cfg.archiveEnabled === true) {
      cfg.trace?.hid('recall_not_configured');
      return { content: RECALL_MSG.notConfigured, pending: null, intent: 'question', components: null };
    }
    if (cfg.archiveEnabled === false) {
      // ⚠️ OFF IS NOT SILENT — the `GABI_BOOKS` rule once more. Somebody asking
      // "what did we talk about last week" asked a question only this lane could
      // answer, and a fall-through to a catalogue search reads as broken.
      cfg.trace?.hid('recall_switched_off');
      return { content: RECALL_MSG.switchedOff, pending: null, intent: 'question', components: null };
    }
  }

  // ── ⚠️ THE DOCS PRE-ROUTER, AHEAD OF EVERY INTENT BRANCH ─────────────────
  //
  // Added 2026-08-18 after the live failure `estate-docs.ts`'s `docsIntent`
  // header records in full: the owner asked "how do I promote the audiobook
  // site?" and was told nothing on the book shelf matched. Offering the docs
  // tools was never the same as routing to them.
  //
  // ⚠️ The three states are deliberately distinct, and a surface that predates
  // the docs feature (`docsEnabled` undefined) falls through UNCHANGED rather
  // than being handed a sentence about a capability it never had.
  if (docsIntent(question)) {
    cfg.trace?.lane('docs');
    if (docs) return await docsAnswer(question, history, who, cfg, docs, overrides, extraBlock, shelfCtx);
    if (cfg.docsEnabled === true) {
      cfg.trace?.hid('docs_not_configured');
      // The posture is on but no port was built — the app token or the service
      // account is missing. A setup gap, and never phrased as a permissions one.
      return { content: DOCS_MSG.notConfigured, pending: null, intent: 'question', components: null };
    }
    if (cfg.docsEnabled === false) {
      cfg.trace?.hid('docs_switched_off');
      // ⚠️ OFF IS NOT SILENT. The docs half of the design says so explicitly: a
      // docs question must not fall through to a shelf search that finds
      // nothing and reads as broken.
      return { content: DOCS_MSG.switchedOff, pending: null, intent: 'question', components: null };
    }
  }

  // ── ⚠️ THE SUGGESTION PRE-ROUTER — the FOURTH of this family ─────────────
  //
  // ⚠️ **AFTER the docs router and BEFORE the shelf one**, and both halves of
  // that are decisions:
  //
  //  - AFTER docs, because `docsIntent` is the narrowest detector on this
  //    surface and an operational question that happens to contain the word
  //    "recommend" is still operational. The docs lane shipped first with its own
  //    regression tests, and a new lane must not re-route traffic they pin.
  //  - BEFORE the shelf, because *"what should I read next"* is first-person and
  //    shelf-shaped and is nonetheless a request for a RECOMMENDATION. The shelf
  //    lane would answer it by reading the reading list back — a good answer to a
  //    different question.
  // ⚠️ **`suggestOfferAccepted` IS THE SECOND HALF OF THIS ROUTER**, added
  // 2026-08-18 after she offered to "dig up something good to read", he said
  // "soemthing good to read i suppose", and the acceptance was sent to a
  // public-index grep. An acceptance carries none of the words that made the
  // offer — it cannot — so the lane has to come from what SHE said. Same
  // mechanism as `booksFollowUp`, deliberately not a rival one.
  // ⚠️ **AND THE THIRD HALF: THE ANSWER TO HER OWN FORMAT QUESTION.** Live
  // 2026-08-19 — she asked "audiobook, ebook, or a physical copy?", the owner
  // said "physical please", and that message fell out of this lane entirely.
  // `suggestOfferAccepted` did not catch it and could not: it looks for HER
  // OFFER being accepted, and this is her QUESTION being answered. The turn
  // landed in the generic path, was grounded on an unrelated public-shelf miss,
  // and she invented "nothing's come through the scanner yet".
  //
  // ⚠️ A CLARIFYING QUESTION IS A PROMISE that the next message will be
  // understood — and this elliptical message exists ONLY because she asked for
  // it, which makes failing to hear it worse than the §10c case where the
  // follow-up was volunteered.
  const answeredFormat = suggestFollowUp(question, history);
  if (suggestIntent(question) || suggestOfferAccepted(question, history) || answeredFormat) {
    cfg.trace?.lane('suggest');
    if (cfg.suggestEnabled === true) {
      return await suggestAnswer(
        question,
        history,
        who,
        cfg,
        overrides,
        {
          ...(shelfCtx ? { shelf: shelfCtx } : {}),
          ...(books ? { books } : {}),
          ...(delegatedCtx ? { delegated: delegatedCtx } : {}),
          ...(memory?.notes ? { profileNotes: memory.notes } : {}),
          // ⚠️ The format they ALREADY gave when she asked. Passing it means the
          // lane cannot ask the same question twice — an assistant that repeats
          // its own clarifying question is one that cannot remember it spoke.
          ...(answeredFormat ? { answeredFormat } : {}),
        },
        extraBlock,
      );
    }
    if (cfg.suggestEnabled === false) {
      cfg.trace?.hid('suggest_switched_off');
      // ⚠️ OFF IS NOT SILENT, for the reason every other lane's off is not.
      return { content: SUGGEST_MSG.switchedOff, pending: null, intent: 'question', components: null };
    }
  }

  // ── ⚠️ THE SHELF PRE-ROUTER — the THIRD of this family ───────────────────
  //
  // Added 2026-08-18 after the miss `shelf.ts`'s `shelfIntent` header records in
  // full: the owner asked "what haven't I read by Sanderson?" — `my_unread`'s own
  // prescribed line — and was told nothing on the public shelf matched. The tools
  // were live and offered; the router had already sent the turn elsewhere.
  //
  // ⚠️ **IT SITS BEFORE THE BOOK ROUTER, and that ordering is the decision.**
  // "What did I say about Mistborn" satisfies `booksIntent` (a weak verb plus a
  // series anchor) while being a question about the asker's own REVIEW, not about
  // the book's text. A first-person question about somebody's own record is never
  // a question about what happens in a novel, so first person wins.
  //
  // ⚠️ And it sits AFTER the docs router, which is narrower still: an operational
  // question that happens to contain "I" is still an operational question.
  //
  // ⚠️ The three states are deliberately distinct, and a surface that predates the
  // feature (`shelfEnabled` undefined) falls through UNCHANGED rather than being
  // handed a sentence about a capability it never had.
  if (shelfLaneIntent(question)) {
    cfg.trace?.lane('shelf');
    if (shelfCtx) {
      return await personalShelfAnswer(question, history, who, cfg, shelfCtx, overrides, extraBlock);
    }
    if (cfg.shelfEnabled === true) {
      cfg.trace?.hid('shelf_not_configured');
      // The posture is on but no port was built — no service account. A setup
      // gap, and never phrased as a permissions one.
      return { content: SHELF_MSG.notConfigured, pending: null, intent: 'question', components: null };
    }
    if (cfg.shelfEnabled === false) {
      cfg.trace?.hid('shelf_switched_off');
      // ⚠️ OFF IS NOT SILENT, for the reason the docs and books lanes are not: a
      // question about somebody's own list must not fall through to a catalogue
      // search that finds nothing and reads as an answer about them.
      return { content: SHELF_MSG.switchedOff, pending: null, intent: 'question', components: null };
    }
  }

  // ── ⚠️ THE BOOK PRE-ROUTER, ahead of every intent branch for the same reason ──
  //
  // A question about a book's CONTENTS must never fall through to a catalogue
  // lookup that returns a narrator and reads as an answer. The three states are
  // deliberately distinct, and a surface that predates the feature
  // (`booksEnabled` undefined) falls through UNCHANGED rather than being handed
  // a sentence about a capability it never had.
  //
  // ⚠️ It sits AFTER the docs router on purpose: `docsIntent` is the narrower
  // detector of the two, and an operational question that happens to name a book
  // is still an operational question.
  // ⚠️ `booksFollowUp` is the SECOND half of this router, added 2026-08-18 after
  // she invited a retry ("just say the word!"), the owner said the word, and the
  // stateless detector sent "dig fresh into jake sheet" to the catalogue. A
  // follow-up is elliptical by construction; judged alone it carries none of
  // what makes it a book question. `history` is the same remembered window in a
  // channel and in a DM.
  // ⚠️ **THE THIRD HALF, 2026-09-03: THE ANSWER TO HER OWN SCOPE QUESTION.**
  // She asked how far he was into book 1; he said "I've read them all"; the
  // message left this lane entirely and nothing re-ran the count. A clarifying
  // question is a promise — the same lesson `suggestFollowUp` learned about
  // "audiobook, ebook or physical?", and deliberately the same mechanism.
  //
  // ⚠️ `priorBookBudget` widens the follow-up's other half: her scope ask is a
  // sentence only a turn that OPENED A BOOK can produce, so its presence is
  // evidence of a book-lane predecessor even when that turn's TEXT missed the
  // detector — which is exactly what happened, because `BOOKS_WEAK` had no bare
  // `say` in it.
  const scopeCarry = pendingScopeAsk(history);
  const scopeResume = booksScopeResume(question, history);
  if (
    booksIntent(question) ||
    scopeResume ||
    booksFollowUp(question, history, { priorBookBudget: scopeCarry !== null })
  ) {
    cfg.trace?.lane('books');
    if (books)
      return await booksAnswer(
        // ⚠️ THE ORIGINAL QUESTION, re-issued verbatim now that the scope is
        // settled — not the two words that settled it. The bound travelling in
        // `books` was derived from THIS message ("I've read them all"), exactly
        // as every turn's is, so the re-issued question is answered under the
        // scope they just gave.
        scopeResume?.question ?? question,
        history,
        who,
        cfg,
        books,
        overrides,
        extraBlock,
        shelfCtx,
        scopeResume !== null,
      );
    if (cfg.booksEnabled === true) {
      cfg.trace?.hid('books_not_configured');
      // The posture is on but no port was built — the book app token or the
      // service account is missing. A setup gap, never a permissions one.
      return { content: BOOKS_MSG.notConfigured, pending: null, intent: 'question', components: null };
    }
    if (cfg.booksEnabled === false) {
      cfg.trace?.hid('books_switched_off');
      // ⚠️ OFF IS NOT SILENT, and design §4.6 pins the sentence: she says her
      // reading is switched off and offers what the catalogue knows, rather than
      // answering a plot question with a narrator.
      return { content: BOOKS_MSG.switchedOff, pending: null, intent: 'question', components: null };
    }
  }

  // ── ⚠️ THE SHELF FOLLOW-UP — after the book lane, on purpose ─────────────
  //
  // A lane belongs to the CONVERSATION, not to one sentence: "what else?" after
  // "what's on my TBR" is a shelf question carrying none of the words that make
  // it one. `booksFollowUp` learned this first (design §10c) and this is the
  // same mechanism, deliberately not a rival one.
  //
  // ⚠️ **It runs AFTER both book routers rather than beside the shelf one
  // above.** An elliptical message is genuinely ambiguous; the book lane's
  // follow-up router shipped first and has regression tests pinning what it
  // claims, and a new lane must not quietly re-route traffic those tests already
  // cover. This one takes only what the book lane declined.
  if (shelfCtx && shelfFollowUp(question, history)) {
    cfg.trace?.lane('shelf');
    return await personalShelfAnswer(question, history, who, cfg, shelfCtx, overrides, extraBlock);
  }

  const intent =
    (await classifyIntent(cfg.anthropicKey, question, who, overrides, history)) ??
    classifyByKeyword(question);

  // ── ⚠️ THE METADATA FAST PATH, BEFORE the intent branches ────────────────
  // "Who narrates X?" is classified `have_lookup` by one router and `question`
  // by the other — it is genuinely both — so it is answered here, once, rather
  // than half-answered twice. `fix_request` and `smalltalk` are excluded on
  // purpose: a fix must still be answered with "I can't change that from here",
  // and nobody saying "morning!" wants a catalogue row.
  const ask = intent === 'have_lookup' || intent === 'question' ? metadataAsk(question) : null;
  if (ask) {
    const facts = await catalogAnswer(cfg, ask);
    if (facts) {
      cfg.trace?.lane('catalogue');
      // With a key she says it in her own voice, WITH the tools in front of her
      // (so a follow-up inside the same turn — "and the sequel?" — is one more
      // lookup rather than an apology). Without one, the facts stand alone and
      // are already a correct, complete answer.
      const spoken = await converseWithTools(
        cfg.anthropicKey,
        question,
        facts,
        who,
        toolContext(cfg, docs, books, shelfCtx),
        overrides,
        history,
        extraBlock,
      );
      return { content: spoken.text ?? facts, pending: null, intent, components: null };
    }
    // The catalogue could not answer — unreachable, or this shelf does not hold
    // it. Fall through to the index, which is wider. Reporting a miss from the
    // narrower source would be an answer the data does not support.
  }

  if (intent === 'have_lookup') {
    cfg.trace?.lane('have_lookup');
    const found = await shelf(cfg.indexBaseUrl, question);
    const books = found.books ?? [];
    const pending = found.failure ? null : choiceFor(question, books, now);
    if (pending) {
      const body =
        shelfAnswer(question, found.term, books, found.failure, MAX_CHOICE_OPTIONS) +
        CONV_MSG.chooseOne(pending.options.length, books.length);
      return { content: body, pending, intent, components: buildChoiceComponents(pending) };
    }
    // ── ⚠️ THE VOICING PASS — owner, 2026-08-19: "no personality on that
    //    message" ─────────────────────────────────────────────────────────────
    //
    // ⚠️ **THIS LANE HAD NO MODEL CALL AT ALL**, and that is why the answer read
    // flat: `shelfAnswer` is a template, and a template cannot have a voice. The
    // whole personality layer — trope, drift, the pinned voice — reaches only
    // the paths that actually speak to a model, so the commonest question in the
    // server was the one answer she delivered in a monotone.
    //
    // The fix reuses the shape the CATALOGUE fast path already uses: hand the
    // rendered facts over as GROUNDING and let her say them. ⚠️ The facts still
    // come from the lookup and nothing else — she is re-voicing a result, not
    // being asked to recall one — which is what keeps this a wording change
    // rather than a new place for a claim to be invented.
    //
    // ⚠️ **THE COST IS REAL AND IS ACCEPTED:** one cheap Haiku call on a path
    // that used to be free. It is bounded by the same 20/hour and 200/day fuses
    // as every other turn, and it was asked for.
    //
    // ⚠️ **THE MENU PATH ABOVE IS DELIBERATELY LEFT DETERMINISTIC.** A
    // clarifying question carries components whose wording has to match the
    // options exactly; a model re-phrasing "which one did you mean?" can drop
    // the correspondence between the sentence and the dropdown. Voice is worth
    // less than a menu that makes sense.
    // ⚠️ **THE SECOND LOOK, and it goes here rather than inside `shelf()`.**
    // The index answered honestly and found nothing; the catalogue's own scorer
    // is the forgiving one and it is one memoised read away. Reporting an
    // absence from the narrower, stricter source when the wider, kinder one
    // has the book is the 2026-09-02 "Catalog's got nothing on that one yet"
    // failure — measured, in the channel, about three books on the shelf.
    // ⚠️ Only on a genuine zero — a FAILURE keeps its own worded sentence,
    // because an outage is never an absence.
    const second =
      books.length === 0 && !found.failure ? await catalogueSecondLook(cfg, question) : null;
    const facts = second ?? shelfAnswer(question, found.term, books, found.failure);
    const voiced = await converse(
      cfg.anthropicKey,
      question,
      facts,
      who,
      overrides,
      history,
      extraBlock,
    );
    return {
      // ⚠️ With no key the template stands, unchanged — the ladder this surface
      // has always had. A missing key makes her plainer, never silent.
      content: voiced ?? facts,
      pending: null,
      intent,
      components: null,
    };
  }

  if (intent === 'fix_request') {
    // ── ⚠️ TIER 2 CONFIRM — the propose trigger, DARK behind `GABI_CONFIRM_T2`.
    //
    // `confirmCtx` is present ONLY when the flag is on AND a proposer port was
    // built (`handleMention` gates both), so this whole block is inert with the
    // flag off — the fix path below is then byte-for-byte what it was. When it
    // IS on, a message that parses to ONE book + ONE confirmable field + ONE
    // editable shelf becomes a dry-run proposal and a confirm card; every
    // ambiguity returns null and falls through to the same deep link (design
    // §4.3 sends anything that is not "exactly one book on the table" to the
    // site).
    if (confirmCtx) {
      const proposed = await confirmCtx.proposer.tryPropose(
        question,
        { discordUserId: who.discordUserId, guildId: who.guildId },
        history,
        confirmCtx.currentPending,
      );
      if (proposed) {
        cfg.trace?.lane('confirm_propose');
        return {
          content: proposed.content,
          pending: proposed.pending,
          intent,
          components: proposed.components ?? null,
          ...(proposed.embeds ? { embeds: proposed.embeds } : {}),
        };
      }
    }

    cfg.trace?.lane('fix_link');
    // ⚠️ Propose-and-deep-link, `/gabi`'s shape (b) verbatim: she reads, she
    // says what she found, and the change happens where her authority is.
    // ⚠️ THE SITE THE OWNER HIT. A fix-shaped ask is the one message whose
    // whole point is the link, so it is the one that must point at HIS shelf
    // and open loaded with what he typed.
    const found = await shelf(cfg.indexBaseUrl, question);
    return {
      content:
        `${MENTION_MSG.cannotChange}\n\n` +
        `${shelfAnswer(question, found.term, found.books, found.failure)}\n\n` +
        MENTION_MSG.panel(await panel(question)),
      pending: null,
      intent,
      components: null,
    };
  }

  // question / smalltalk. A question may be about a book, so it is grounded
  // with a lookup; small talk is not — nobody saying "morning!" wants a
  // catalogue search, and skipping it saves a subrequest.
  //
  // ⚠️ **AND A QUESTION THAT NAMES NOTHING FINDABLE IS NOT GROUNDED EITHER**
  // (owner, 2026-08-18: *"she needs to answer when she doesnt know how to
  // respond"*). The shelf search had become the DEFAULT for every unclaimed
  // turn, which is how three separate people in one evening were told that
  // nothing on the shelf matched a sentence that was never about a book. A
  // search is not a fallback: it is right when somebody named something and
  // wrong otherwise, and `titleShaped` is that test.
  // ⚠️ A QUESTION THAT NAMES A CATALOGUED SERIES is grounded with the series
  // brief instead of a shelf search (owner ask 2026-12-24, `seriesGrounding`).
  const series = intent === 'question' ? await seriesGrounding(question, cfg, books) : null;
  const shouldLookUp = !series && intent === 'question' && titleShaped(question);
  cfg.trace?.lane(
    intent !== 'question'
      ? 'smalltalk'
      : series
        ? 'chat_series'
        : shouldLookUp
          ? 'chat_grounded'
          : 'chat_unknown',
  );
  let grounding: string | null = series?.brief ?? null;
  if (series) {
    // grounded above
  } else if (shouldLookUp) {
    const found = await shelf(cfg.indexBaseUrl, question);
    grounding = shelfAnswer(question, found.term, found.books, found.failure);
  } else if (intent === 'question') {
    // ⚠️ NOT SILENCE, AND NOT A SEARCH SHE DID NOT RUN. She is told she has
    // nothing to work from and what to do about it, in her own voice.
    cfg.trace?.hid('nothing_to_look_up');
    grounding = DONT_KNOW_NOTE;
  }

  // ⚠️ SMALL TALK GETS NO TOOLS, and that is a spend decision rather than a
  // stylistic one: offering a shelf lookup to "thanks!" invites a lookup nobody
  // wanted, and the tool schemas are input tokens on every turn that carries
  // them. A real question gets the tools; a greeting gets the cheap call.
  const spoken =
    intent === 'question'
      ? (
          await converseWithTools(
            cfg.anthropicKey,
            question,
            grounding,
            who,
            {
              ...toolContext(cfg, docs, books, shelfCtx),
              // ⚠️ Only when EVERY volume's status came from a lookup this turn.
              ...(series?.allChecked ? { readListChecked: true } : {}),
            },
            overrides,
            history,
            extraBlock,
          )
        ).text
      : await converse(cfg.anthropicKey, question, grounding, who, overrides, history, extraBlock);

  // ⚠️ No key, or a turn that failed: she still says something useful. The
  // person asked a question; a silence would be the bot looking broken.
  //
  // ⚠️ **The fallback is built HERE, not above, and that is a spend decision.**
  // Resolving the asker's panel costs a link read and two `whoami` calls; a
  // question the model answers needs none of them. Building it eagerly would
  // have charged every conversational turn in the server for a string most of
  // them throw away.
  if (spoken) return { content: spoken, pending: null, intent, components: null };
  const fallbackBody =
    grounding === null
      ? MENTION_MSG.noKeyFallback
      : `${grounding}\n\n${MENTION_MSG.panel(await panel(question))}`;
  return { content: fallbackBody, pending: null, intent, components: null };
}

// ---------------------------------------------------------------------------
// Tier 1 — the delegated verbs, wired to this surface
// ---------------------------------------------------------------------------

/**
 * Run a delegated verb, or explain in words why she is not going to.
 *
 * ⚠️ **Three "no" states, and they are three different sentences** because they
 * have three different fixes: the switch is off (a lever on our side), the
 * wiring is incomplete (a setup step), or this surface simply has no write port
 * (a lane that never had one — a test, or a future read-only surface). None of
 * them is ever phrased as a permissions problem, and none of them falls through
 * to a shelf search for a barcode.
 *
 * ⚠️ The COMPONENTS are rendered here rather than in `delegated-flow.ts`,
 * deliberately: that file must know nothing about Discord's wire shapes, which
 * is what lets its whole ladder be tested with no renderer at all.
 */
async function delegatedAnswer(
  intent: NonNullable<ReturnType<typeof delegatedIntent>>,
  discordUserId: string,
  deps: MentionDeps,
  cfg: MentionConfig,
  now: number,
): Promise<DelegatedOutcome> {
  if (cfg.delegatedWrites === false) {
    return { content: DELEGATE_MSG.switchedOff, pending: null, components: null };
  }
  if (!deps.delegated) {
    return { content: DELEGATE_MSG.notConfigured, pending: null, components: null };
  }
  const instances = cfg.instances ?? [];
  if (instances.length === 0) {
    return { content: DELEGATE_MSG.notConfigured, pending: null, components: null };
  }

  const outcome = await runDelegated(intent, { discordUserId }, deps.delegated, instances, now);
  return outcome.pending
    ? { ...outcome, components: buildChoiceComponents(outcome.pending) }
    : outcome;
}

// ---------------------------------------------------------------------------
// Door 1/2/3 — a message (mention, reply, or DM)
// ---------------------------------------------------------------------------

/**
 * Answer one message. Never throws: an unhandled rejection inside a Durable
 * Object's socket handler is a silent nothing, which is the worst possible
 * failure for a bot somebody just spoke to.
 */
export async function handleMention(
  deps: MentionDeps,
  trigger: Extract<MentionTrigger, { kind: 'ask' }>,
  cfg: MentionConfig,
  now: number = Date.now(),
): Promise<{ answered: boolean; intent: MentionIntent | 'capped' | 'error' }> {
  const who = {
    discordUserId: trigger.authorId,
    guildId: trigger.guildId,
    authorName: trigger.authorName,
    via: trigger.via,
  };

  // ⚠️ Whether anything has already reached the channel. It changes what a
  // failure is allowed to say — see the catch at the bottom of this function.
  let said = false;

  try {
    // 1. The memory, before the fuse — so that even a CAPPED reply knows
    //    whether it is interrupting a conversation or starting one, and so the
    //    load is never skipped on a path that also decides how to greet.
    //    ⚠️ `load()` performs no write; a refused turn costs nothing.
    const memory = await deps.conversation.load();

    // ⚠️ Greet only at the START of a conversation, and never in a DM. Pinging
    // somebody by name on every turn of a chat she can now remember is how a
    // bot that gained a memory manages to sound like it lost one.
    const greeting =
      memory.turns.length === 0 && trigger.surface !== 'discord_dm'
        ? MENTION_MSG.greet(trigger.authorId)
        : '';
    // ⚠️ POSTS THE WHOLE ANSWER, however long. A runbook answer that is cut at
    // 2,000 characters loses its last steps, and the old `truncate` said so with
    // a single `…`. Chunks after the first ride `followUp`; a surface without
    // one is told in words that the answer was cut rather than left to guess.
    const say = async (
      body: string,
      components?: unknown[] | null,
      overflow?: string,
      embeds?: unknown[] | null,
    ) => {
      const whole = `${greeting} ${body}`.trim();
      said = true;
      let parts = splitForDiscord(whole);

      // ⚠️ **AUTO-CONTINUE, BOUNDED** (owner decision 2026-08-18, option C). An
      // `overflow` sentence means this lane may run across consecutive messages
      // without asking permission first — and MUST NOT run on for ever.
      // Unbounded auto-continue is a way to serially dump a book into a shared
      // channel, which is the posture `vis_ebooks` exists to hold. Past the
      // bound she says where the rest lives, in her own words.
      let overflowed = false;
      const bound = () => {
        if (overflow && parts.length > BOOKS_MAX_REPLY_PARTS) {
          parts = parts.slice(0, BOOKS_MAX_REPLY_PARTS);
          overflowed = true;
        }
      };
      bound();

      // ⚠️ Re-split with room reserved for the "(2/3)" label once we know there
      // will be more than one message. Labelling parts that were split at the
      // full ceiling is how a labelled part goes over it and 400s.
      if (parts.length > 1) {
        parts = splitForDiscord(whole, DISCORD_CONTENT_MAX - PART_LABEL_ROOM);
        bound();
      }

      if (parts.length > 1 && !deps.followUp) {
        // ⚠️ ROOM IS RESERVED FOR THE NOTICE FIRST. Appending it and then
        // truncating to the ceiling cuts off the very sentence that explains
        // the cut — which is how a "worded" truncation silently becomes a bare
        // ellipsis again.
        const notice = overflow ? `\n\n${overflow}` : CUT_FOR_LENGTH;
        const room = DISCORD_CONTENT_MAX - notice.length;
        await deps.reply(
          `${truncate(parts[0] as string, room)}${notice}`,
          replyExtra(components, embeds),
        );
        return;
      }

      // ⚠️ ORDER IS GUARANTEED BY SERIAL AWAITS, and the label makes a gap
      // visible: if part 3 of 4 never lands, "(4/4)" arriving after "(2/4)"
      // says so. Discord does not promise ordering for concurrent sends, which
      // is why these are not fired in parallel however slow that is.
      const total = parts.length;
      const label = (i: number) => (total > 1 ? `**(${i + 1}/${total})** ` : '');
      const tail = overflowed && overflow ? `\n\n${overflow}` : '';

      await deps.reply(
        `${label(0)}${parts[0] as string}${total === 1 ? tail : ''}`,
        replyExtra(components, embeds),
      );
      // ⚠️ Each continuation is its own try: a failed second message must never
      // discard the first, and must never look like the whole turn failed.
      for (let i = 1; i < parts.length; i++) {
        try {
          await deps.followUp?.(
            `${label(i)}${parts[i] as string}${i === parts.length - 1 ? tail : ''}`,
          );
        } catch (err) {
          console.error(
            'GABI mentions: a continuation message failed to post; the answer is incomplete in the ' +
              'channel:',
            err instanceof Error ? err.message : err,
          );
          break;
        }
      }
    };

    // 2. The fuse, before anything that costs. ⚠️ A capped person is TOLD, in
    //    words, that it is a cap on GABI's side and not something they did.
    const verdict = await deps.capCheck(trigger.authorId);
    if (!verdict.ok) {
      // ⚠️ A CAPPED TURN SPEAKS, and the ring records that it did. The 7:28 PM
      // silence made "was it a fuse?" the first hypothesis; it could not have
      // been, because this branch says so in words — and now the ring can prove
      // that rather than leaving it to be re-reasoned from the source.
      cfg.trace?.lane('capped');
      cfg.trace?.hid('turn_capped');
      await say(verdict.message);
      return { answered: true, intent: 'capped' };
    }

    // ── ⚠️ 3. THE TIER-1 PRE-ROUTER, before the model and before the shelf ──
    //
    // A checksummed ISBN, or an unambiguous "fix my missing details". Neither
    // is a model decision (`delegated.ts` says why at length), and both are
    // deterministic enough to be answered without spending a token.
    //
    // ⚠️ It sits AFTER the turn cap and BEFORE `answerQuestion` for the same
    // reason the metadata fast path does: a DM'd barcode is not a shelf query,
    // and falling through would search the index for a thirteen-digit number
    // and report, correctly and uselessly, that nothing matches it.
    const doing = delegatedIntent(trigger.question);
    if (doing) {
      cfg.trace?.lane('delegated');
      if (!cfg.delegatedWrites) cfg.trace?.hid('delegated_switched_off');
      const outcome = await delegatedAnswer(doing, trigger.authorId, deps, cfg, now);
      await say(outcome.content, outcome.components);
      await deps.conversation.save({
        user: trigger.question,
        assistant: outcome.content,
        pending: outcome.pending,
        ref: { message_id: trigger.messageId, ...(trigger.guildId ? { guild_id: trigger.guildId } : {}) },
      });
      await deps.recordTurn(trigger.authorId);

      // ⚠️ AWAITED, not fired and forgotten. A promise nobody awaits inside a
      // Worker is a promise the runtime may cancel — the failure this estate
      // has already paid for twice. The person already has their "on it", so
      // the wait costs them nothing.
      if (outcome.followUp && deps.followUp) {
        const report = await outcome.followUp();
        await deps.followUp(truncate(report, DISCORD_CONTENT_MAX));
      }
      return { answered: true, intent: 'fix_request' };
    }

    // ⚠️ Built AFTER the turn cap and AFTER the Tier-1 pre-router: a capped
    // turn and a DM'd barcode both end before this line, so neither pays the
    // storage read that the docs fuse costs.
    // ⚠️ **IN PARALLEL, AND THAT IS A LATENCY DECISION.** These were serial
    // awaits; tier 2 would have added a third round trip (an OAuth mint and a
    // Firestore GET) to the front of every turn, on a surface where the owner
    // has already reported slowness. Nothing here depends on anything else here,
    // so the turn pays the slowest of the three rather than their sum.
    // ⚠️ Tier 4's context. `personKey` is the SAME key the profile uses, so a
    // person's note and their history are keyed identically and the phase-4
    // identity merge (design §3.3) will move both or neither.
    const archiveCtx = archiveContextFor(deps, cfg, trigger.authorId);

    const [docs, books, profile] = await Promise.all([
      docsContextFor(deps, cfg, trigger.authorId),
      // ⚠️ The BOUND is derived from THIS question, here, and travels with the
      // context — never stored, never carried from an earlier turn (design §4.3).
      booksContextFor(
        deps,
        cfg,
        trigger.authorId,
        trigger.question,
        memory.turns,
        // ⚠️ The ladder's row 7 (§3) — the asker's OWN rating, read lazily and at
        // most once per turn, and only if a book call reaches an unresolved
        // scope. A turn that opens no book pays nothing for it.
        cfg.shelfEnabled && deps.shelf ? { port: deps.shelf, discordUserId: trigger.authorId } : undefined,
      ),
      profileFor(deps, cfg, trigger.authorId),
    ]);

    const answer = await answerQuestion(
      trigger.question,
      memory.turns,
      who,
      cfg,
      now,
      panelFor(deps, cfg, trigger.authorId),
      docs,
      books,
      {
        ...(memoryBlockFrom(profile) ? { block: memoryBlockFrom(profile) } : {}),
        // ⚠️ The profile's own free text, passed down rather than re-read: the
        // suggestion lane learns a format preference from it, and a second
        // Firestore GET for a nicety would charge every turn for one.
        ...(profile?.notes ? { notes: profile.notes } : {}),
        deps,
        discordUserId: trigger.authorId,
      },
      { ...(cfg.personaBlock ? { block: cfg.personaBlock } : {}), deps, discordUserId: trigger.authorId },
      cfg.shelfEnabled && deps.shelf ? { port: deps.shelf, discordUserId: trigger.authorId } : undefined,
      deps.delegated && (cfg.instances ?? []).length > 0
        ? { port: deps.delegated.delegate, instances: cfg.instances ?? [] }
        : undefined,
      // ⚠️ THE PERSON KEY IS BUILT SERVER-SIDE FROM THE ASKER'S OWN DISCORD ID,
      // never from anything a model emitted. That is the whole of design §4.4's
      // privacy guarantee, and it is one line.
      archiveCtx,
      // ⚠️ TIER 2 CONFIRM. Present ONLY when the flag is on AND a proposer port
      // was built — so its mere presence at the fix lane is the flag being on,
      // and the flag off means this is `undefined` and nothing is parsed. The
      // loaded pending travels so a displaced confirm can be named as dropped.
      cfg.confirmT2 && deps.confirm
        ? { proposer: deps.confirm, currentPending: confirmPendingOf(memory.pending) }
        : undefined,
    );
    await say(answer.content, answer.components, answer.overflowNote, answer.embeds);

    // ⚠️ EVERYTHING PAST THE POST IS BOOKKEEPING, AND BOOKKEEPING MUST NOT
    // SPEAK. Before this, a throw from `save`, `recordTurn` or the docs fuse
    // fell into the outer catch and posted "I couldn't reach the estate's
    // catalogue just then" — AFTER the answer had already been delivered. That
    // is a lie about a turn that worked, and it is the mirror image of the
    // 2026-08-18 silent partial: one says nothing when it should speak, this
    // one speaks when it should stay quiet. Both break the same rule — the
    // channel must reflect what actually happened.
    try {
      await deps.conversation.save({
        user: trigger.question,
        assistant: answer.content,
        pending: answer.pending,
        // ⚠️ SURFACE-SPECIFIC, and the store treats it as an opaque bag it never
        // reads (`conversation.ts`). It is here so a turn can be traced back to
        // the Discord message that produced it when somebody is debugging.
        ref: { message_id: trigger.messageId, ...(trigger.guildId ? { guild_id: trigger.guildId } : {}) },
      });
      await deps.recordTurn(trigger.authorId);
      await chargeDocsTurn(deps, trigger.authorId, docs);
      await chargeBooksTurn(deps, trigger.authorId, books);
      // ⚠️ **TIER 3 — WRITTEN HERE, INSIDE THE BOOKKEEPING BLOCK, ON PURPOSE.**
      //
      // It happens AFTER the answer has already reached the channel, so its
      // latency costs the person nothing and its failure costs them nothing
      // either: this whole block is wrapped by the rule that bookkeeping must
      // not speak. Losing one turn from a 90-day record is a bad day; turning a
      // delivered answer into an error message is the 2026-08-18 defect itself.
      //
      // ⚠️ Both halves of the exchange go in ONE atomic commit — a question
      // archived without its answer is half a conversation for recall to find.
      await archiveTurn(archiveCtx, {
        surface: trigger.surface,
        space: trigger.channelId,
        question: trigger.question,
        answer: answer.content,
        ref: { message_id: trigger.messageId },
      });
    } catch (err) {
      console.error(
        'GABI mentions: the answer was delivered but the bookkeeping failed (memory, turn cap or ' +
          'docs fuse). The person has their answer; a counter may be short:',
        err instanceof Error ? err.message : err,
      );
    }
    return { answered: true, intent: answer.intent };
  } catch (err) {
    console.error('GABI mentions: handling failed:', err instanceof Error ? err.message : err);
    try {
      // ⚠️ ALWAYS SOMETHING, AND NEVER NOTHING. If the failure happened AFTER a
      // message was posted, this lands as a SECOND message — which is the whole
      // point: the 2026-08-18 incident ended with a posted announcement and
      // eternal silence, and the rule that came out of it is that no turn may go
      // quiet after speaking. The wording differs so a reader can tell "I never
      // got started" from "I got cut off partway".
      await deps.reply(said ? MENTION_MSG.cutOff : MENTION_MSG.unreachable);
    } catch {
      // Discord is unreachable too. Nothing further is possible and no estate
      // state changed — there is nothing to roll back.
    }
    return { answered: false, intent: 'error' };
  }
}

// ---------------------------------------------------------------------------
// Door 4 — a component she attached to an earlier answer
// ---------------------------------------------------------------------------

export type ResumeOutcome =
  | {
      kind: 'answered';
      content: string;
      intent: MentionIntent | 'pick' | 'delegated';
      /**
       * ⚠️ TIER 1. Present only when the press started something SLOW (the
       * details sweep). The caller must say `content` first, then await this
       * and say what it returns — the interactions endpoint does that by
       * editing the same deferred message twice, which is why this is a
       * closure rather than a second message id.
       */
      followUp?: () => Promise<string>;
    }
  | { kind: 'stale'; content: string }
  | { kind: 'capped'; content: string }
  | { kind: 'error'; content: string };

export interface ResumeWho {
  discordUserId: string;
  guildId: string | null;
  authorName: string;
}

/**
 * Somebody chose one of the books she offered.
 *
 * ⚠️ **The nonce is checked against the conversation the PRESSER's own key
 * resolves to**, which is what makes an unsigned `custom_id` safe here: a
 * different person pressing the same menu resolves a different record, finds no
 * such pending question, and gets `stale`. Nothing was transmitted that needed
 * protecting, so nothing is MAC'd — unlike `moderation.ts`'s confirm id, which
 * authorises a deletion.
 */
export async function handlePick(
  deps: Omit<MentionDeps, 'reply'>,
  input: { nonce: string; choice: string },
  who: ResumeWho,
  cfg: MentionConfig,
  now: number = Date.now(),
): Promise<ResumeOutcome> {
  try {
    const memory = await deps.conversation.load();
    const pending = memory.pending;
    if (!pending || pending.nonce !== input.nonce) return { kind: 'stale', content: CONV_MSG.stale };

    const index = /^\d{1,2}$/.test(input.choice) ? Number(input.choice) : -1;
    const option = index >= 0 ? pending.options[index] : undefined;
    if (!option) return { kind: 'stale', content: CONV_MSG.stale };

    const verdict = await deps.capCheck(who.discordUserId);
    if (!verdict.ok) return { kind: 'capped', content: verdict.message };

    // ── ⚠️ TIER 1: "your shelf or the main library?" being answered ──────────
    //
    // A different kind of press entirely: this one WRITES. It is handled before
    // the book-pick rendering below rather than beside it, so the two can never
    // be confused by a record whose `kind` was not read — the discriminant is
    // checked first and the book path is what remains.
    if (pending.kind === 'instance_pick') {
      if (!deps.delegated || (cfg.instances ?? []).length === 0) {
        return { kind: 'error', content: DELEGATE_MSG.notConfigured };
      }
      const done = await resumeDelegated(
        pending,
        option,
        { discordUserId: who.discordUserId },
        deps.delegated,
        cfg.instances ?? [],
      );
      await deps.conversation.save({
        user: `Do it on ${option.label}`,
        assistant: done.content,
        pending: null,
      });
      await deps.recordTurn(who.discordUserId);
      return {
        kind: 'answered',
        content: truncate(done.content, DISCORD_CONTENT_MAX),
        intent: 'delegated',
        ...(done.followUp ? { followUp: done.followUp } : {}),
      };
    }

    // With a key she says something about it, in persona, WITH the
    // conversation in front of her — the point of the whole layer.
    const spoken = await converse(
      cfg.anthropicKey,
      `They picked "${option.label}" from the list you offered. Say something useful about it and what they can do next.`,
      option.detail,
      { ...who, via: 'component' },
      modelOverrides(cfg),
      memory.turns,
    );

    // Without one, the chosen row plus the deep link — a complete, useful
    // answer with NO model call, which is why this whole path is exercised by
    // tests that supply no key.
    //
    // ⚠️ Built only when it is USED. Resolving the asker's panel costs a link
    // read and two `whoami` calls, and a press she answers in her own voice
    // needs none of them.
    //
    // ⚠️ The prefill is the ORIGINAL QUESTION, not the label they pressed. The
    // pending record kept it (`choiceFor` stores it), and it is what they
    // actually want in the box — "Mistborn" alone would open the panel with a
    // title and no ask.
    const content = spoken
      ? `${CONV_MSG.picked(option.label)}\n${spoken}`
      : `${CONV_MSG.picked(option.label)}\n${option.detail}\n\n` +
        MENTION_MSG.panel(
          await panelFor(deps, cfg, who.discordUserId)(pending.question || option.label),
        );
    await deps.conversation.save({
      user: `I meant ${option.label}`,
      assistant: content,
      pending: null,
    });
    await deps.recordTurn(who.discordUserId);
    return { kind: 'answered', content: truncate(content, DISCORD_CONTENT_MAX), intent: 'pick' };
  } catch (err) {
    console.error('GABI continuity: resolving a choice failed:', err instanceof Error ? err.message : err);
    return { kind: 'error', content: MENTION_MSG.unreachable };
  }
}

/**
 * Somebody typed free text into the modal instead of picking from the menu.
 *
 * ⚠️ It is treated as **an ordinary question in the same conversation**, not as
 * a special "correction" mode: the whole ladder runs, the memory is in front of
 * her, and the pending menu is cleared because it has been answered — by being
 * declined.
 */
export async function handleTypedQuestion(
  deps: Omit<MentionDeps, 'reply'>,
  input: { nonce: string; text: string },
  who: ResumeWho,
  cfg: MentionConfig,
  now: number = Date.now(),
): Promise<ResumeOutcome> {
  try {
    const question = input.text.trim();
    if (question.length === 0) return { kind: 'stale', content: CONV_MSG.stale };

    const memory = await deps.conversation.load();
    // ⚠️ The nonce still has to match. A modal can only be opened from one of
    // her buttons, so a submit whose nonce is unknown means the conversation
    // aged out while the box was open — and answering it would attach a reply
    // to a thread that no longer exists.
    if (!memory.pending || memory.pending.nonce !== input.nonce) {
      return { kind: 'stale', content: CONV_MSG.stale };
    }

    const verdict = await deps.capCheck(who.discordUserId);
    if (!verdict.ok) return { kind: 'capped', content: verdict.message };

    // ⚠️ The typed-follow-up lane gets the archive too. A person who answered a
    // clarifying question in a modal had a conversation; leaving it out of the
    // record would make recall's coverage depend on WHICH door the sentence came
    // through, which nobody could predict or explain.
    const archiveCtx = archiveContextFor(deps, cfg, who.discordUserId);

    // ⚠️ Parallel here too, for the same reason — and a typed follow-up reaches
    // the SAME ladder as a DM, so it derives its own bound from its own text.
    // Reusing the bound of the question that opened the box would let a spoiler
    // scope outlive the sentence that set it.
    const [docs, books, profile] = await Promise.all([
      docsContextFor(deps, cfg, who.discordUserId),
      booksContextFor(
        deps,
        cfg,
        who.discordUserId,
        question,
        memory.turns,
        // ⚠️ The ladder's row 7 needs the shelf port, and the typed-follow-up
        // lane reaches the SAME ladder as a DM — a person who answered in a modal
        // has the same rating on the same book.
        cfg.shelfEnabled && deps.shelf ? { port: deps.shelf, discordUserId: who.discordUserId } : undefined,
      ),
      profileFor(deps, cfg, who.discordUserId),
    ]);
    const answer = await answerQuestion(
      question,
      memory.turns,
      { ...who, via: 'component' },
      cfg,
      now,
      panelFor(deps, cfg, who.discordUserId),
      docs,
      books,
      {
        ...(memoryBlockFrom(profile) ? { block: memoryBlockFrom(profile) } : {}),
        ...(profile?.notes ? { notes: profile.notes } : {}),
        deps,
        discordUserId: who.discordUserId,
      },
      { ...(cfg.personaBlock ? { block: cfg.personaBlock } : {}), deps, discordUserId: who.discordUserId },
      cfg.shelfEnabled && deps.shelf ? { port: deps.shelf, discordUserId: who.discordUserId } : undefined,
      deps.delegated && (cfg.instances ?? []).length > 0
        ? { port: deps.delegated.delegate, instances: cfg.instances ?? [] }
        : undefined,
      // ⚠️ THE PERSON KEY IS BUILT SERVER-SIDE FROM THE ASKER'S OWN DISCORD ID,
      // never from anything a model emitted. That is the whole of design §4.4's
      // privacy guarantee, and it is one line.
      archiveCtx,
    );
    await deps.conversation.save({
      user: question,
      assistant: answer.content,
      pending: answer.pending,
    });
    await deps.recordTurn(who.discordUserId);
    await chargeDocsTurn(deps, who.discordUserId, docs);
    // ⚠️ The typed lane archives too — see `archiveContextFor`.
    await archiveTurn(archiveCtx, {
      surface: 'discord_channel',
      // ⚠️ No channel id on a modal submit, and it is left EMPTY rather than
      // guessed. `space` is provenance; a wrong one is worse than none.
      space: '',
      question,
      answer: answer.content,
    });
    await chargeBooksTurn(deps, who.discordUserId, books);
    return {
      kind: 'answered',
      content: truncate(answer.content, DISCORD_CONTENT_MAX),
      intent: answer.intent,
    };
  } catch (err) {
    console.error('GABI continuity: a typed follow-up failed:', err instanceof Error ? err.message : err);
    return { kind: 'error', content: MENTION_MSG.unreachable };
  }
}

/** ⚠️ A memoryless store, written down ONCE so nobody re-invents it inline.
 * She answers exactly as she did before continuity existed: correctly, and
 * with no recollection. Used by surfaces that genuinely have nowhere to keep
 * state — never as a fallback for a store that failed, which would turn a
 * storage outage into a silent personality change. */
export const NO_MEMORY: ConversationDeps = {
  load: async () => ({ turns: [], pending: null }),
  save: async () => {},
};

export { capDecision };

/**
 * ⚠️ **THE ONE PLACE THAT DECIDES WHETHER A TURN IS ARCHIVED**, and it needs
 * three things to be true — the same shape `docsContextFor` uses, for the same
 * reason: a posture, a port, and an identity.
 *
 *  1. the `GABI_MEMORY` posture is on (design §9 shares one posture across tiers
 *     2–4, so archiving is not a second thing to switch on — the owner approved
 *     the whole build, and `/api/health` reports `gabi_archive_enabled` so the
 *     consequence is VISIBLE rather than inferred);
 *  2. this surface was given a port (so it ships dark with no service account);
 *  3. the person resolves to a key.
 */
function archiveContextFor(
  deps: Pick<MentionDeps, 'archive'>,
  cfg: MentionConfig,
  discordUserId: string,
): { port: ArchivePort; person: string } | undefined {
  if (!cfg.archiveEnabled || !deps.archive) return undefined;
  const person = personKey({ discordUserId });
  return person ? { port: deps.archive, person } : undefined;
}

/**
 * ⚠️ **THE ARCHIVE WRITE — two documents, one commit, never a throw.**
 *
 * An absent context is a no-op that costs nothing: the ships-dark state,
 * expressed the way every other tier expresses it.
 *
 * ⚠️ **The text is clipped to the SAME 600 characters tier 1 clips to.** The
 * archive must never hold more of a turn than the live window did — a store that
 * kept more than the thing it was archiving would be a quiet widening of what
 * the estate retains, arriving with no decision behind it.
 */
async function archiveTurn(
  ctx: { port: ArchivePort; person: string } | undefined,
  entry: { surface: string; space: string; question: string; answer: string; ref?: Record<string, string> },
): Promise<void> {
  if (!ctx) return;
  const at = Date.now();
  const turns: ArchiveTurn[] = [
    {
      person: ctx.person,
      surface: entry.surface,
      space: entry.space,
      role: 'user',
      text: entry.question.slice(0, ARCHIVE_TURN_CHARS),
      at,
      ...(entry.ref ? { ref: entry.ref } : {}),
    },
    {
      person: ctx.person,
      surface: entry.surface,
      space: entry.space,
      role: 'assistant',
      text: entry.answer.slice(0, ARCHIVE_TURN_CHARS),
      at,
    },
  ];
  const ok = await ctx.port.write(turns);
  if (!ok) {
    console.error(
      'GABI archive: this turn was NOT archived. The person has their answer and nothing else is ' +
        'affected; a later recall simply will not find this exchange.',
    );
  }
}
