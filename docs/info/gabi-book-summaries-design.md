# GABI book summaries — design (option (b))

> **Audience:** Claude sessions and the owner. **Status:** TRACKED (repo is PUBLIC: names only, no values).
> **State: PROPOSED 2026-12-25, not built, nothing spent.** Last verified: 2026-12-25 for the spend figures in §1 (read
> live in the Anthropic Console) and the pack shape in §3 (read from `apps/audiobook-worker/src/book-retrieval.ts`).
> NOT checked: the live pack count against the 1,453 figure, real token counts, and whether the Console spend limit counts
> spend paid from promotional credit.

Owner asks, all 2026-12-25 in the estate chat:

- He chose "Haiku batch, ~$14-18".
- "Gabi has an api key, do it through her".
- "Also make this set skip the discord usage check".

The work log is the `docs/TODO.md` section "OWNER ASK 2026-12-24 — GABI helps with ANY series".

## 1. Money (measured 2026-12-25 ~09:10 Phoenix, platform.claude.com)

| Fact | Value |
|---|---|
| Org spend this month | **$101.68 of a $150 monthly limit (67%)**, so **$48.32 left** until the month turns |
| Credit | $3.81 paid balance (auto-reload off) + **$180.10 promotional credit** (Ultra API credit, invoiced $200 on Nov 2, Nov 14 and Dec 14) |
| GABI's key | `gabi-discord` (created Aug 26) is in this org, lifetime cost $0.05. The month's spend is mostly other keys (`sundance-token` $73.43, `book-buddy` $24.02 lifetime) |
| The limit is org-wide | the batch competes with every other key for the $48.32 |

December has averaged about $4 a day across all keys (an estimate from the $101.68 over 25 days). A ~$17 batch in December
leaves about $7 of margin by Dec 31. Running it in January starts against a fresh $150.

## 2. Where it runs: inside GABI's own Worker

The key `ANTHROPIC_API_KEY_GABI` is a secret on `estate-discord`. Cloudflare cannot read it back, and no one reads it.
So the job runs **in that Worker**, on its existing 2-minute cron. The key never moves and gains no second holder, and
nothing goes on a server. The same job tops up new books nightly, which is the "1-3¢ per new book" part, without
touching the ingester.

It is not a Discord turn, so none of the per-person usage fuses (book turns per day, bytes and passages per turn, docs
turns) see it, as the owner asked. Its only limits are its own:

- a posture var `GABI_SUMMARIES` (off / shadow / on, affirmative-only like every lever here);
- a hard dollar ceiling in code, computed from the `usage` the API returns;
- a cap on books per tick.

## 3. The text: the R2 packs, through two new audiobook-worker routes

Packs are `ebooks-gated/text/{bookId}.json.gz`. Each holds chapters (`first_chunk..last_chunk`), and chunks
(`ord`, `chapter_index`, `text`) chunked with an overlap, plus `ingester_version` and `text_sha256`. The routes are:

| Route | Does | Gate |
|---|---|---|
| `GET /api/books/summary-source/:bookId` | the pack's text by chapter, overlap stripped | NEW token pair `ESTATE_APP_TOKEN_SUMMARIES`: `estate-discord` + `audiobook-worker` only. No on-behalf-of: it is a service read |
| `PUT /api/book/:bookId/summary` | stores the result at `ebooks-gated/summaries/{bookId}.json.gz` | same token |
| `GET /api/book/:bookId/summary` | serves it to a Discord turn | the EXISTING `ESTATE_APP_TOKEN_BOOKS` + `X-Estate-On-Behalf-Of` + `vis_ebooks`, exactly like the packs |

Why a new pair: `ESTATE_APP_TOKEN_BOOKS` "authorises no read" on its own, so a leak only buys reads for people who could
already read. A whole-pack service read is a bigger prize. It gets its own pair, revocable alone without touching her
reading.

## 4. The summaries, and the spoiler bound

- **Sections:** consecutive chapters grouped to stay under ~80k tokens of input (under the 100k price tier). Each section
  gets a summary of about 400-800 words, tagged with its chapter range and last chunk `ord`.
- **Whole book:** one combine pass over the section summaries.
- **Stored with** `ingester_version` and `text_sha256`. A re-chunked pack makes the summary stale, so it is refused and
  redone, never served. This is the leak `book-retrieval.ts` documents: a ceiling carried across a re-chunk spoiled 28
  chapters.
- **Serving** (new Discord tool `book_summary`, read-only, on the books allowlist, not on Groq):
  - The asker's bound comes from the existing ladder: what they say ("about to start book 5"), else their rating or
    review.
  - Earlier volumes of the series, and books they have finished, get the whole-book summary.
  - The book they are in gets only the sections whose last chunk is inside `deriveCeiling(pack, bound)`.
  - With no bound, the tool asks where they are, the same as the series brief does.

## 5. Spend guards (all in code, all before the first full submit)

1. Model pinned to `claude-haiku-5-5` through the Batch API. Never `GABI_CHAT_MODEL` (Haiku 4.5, ~10x the price).
2. **Sample first:** 5 books are submitted alone (cents). Their returned `usage` is extrapolated by pack bytes to all
   books. If the projection is over $18, the job stops and the owner is asked.
3. Idempotent: `custom_id` = `{bookId}:{ingester_version}:{section}`. Batch ids live in the gateway DO's storage before
   polling, and a book with a stored or in-flight summary is never resubmitted.
4. A running dollar total in DO storage, with a hard stop at the approved ceiling. A worded health row reports it.

## 6. What needs the owner's yes, one at a time

1. This design: the job in GABI's Worker, the new token pair, the new `summaries/` prefix in `ebooks-gated`, and the
   nightly top-up.
2. The two deploys (audiobook-worker routes, then discord-worker job + tool), with the posture `off` at first.
3. Turning on the 5-book sample, then the full run, after the projected cost is shown.
