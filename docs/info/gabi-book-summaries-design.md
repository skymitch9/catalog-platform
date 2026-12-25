# GABI book summaries — design (option (b))

> **Audience:** Claude sessions and the owner. **Status:** TRACKED (repo is PUBLIC: names only, no values).
> **State: BUILT 2026-12-25 on branch `gabi-summaries`, not merged, not deployed, nothing spent** (owner, same day: "Why
> would we wait At all"). §7 lists where the build differs from this design, and why. How to run it:
> [`../access/gabi-book-knowledge.md`](../access/gabi-book-knowledge.md) §10. Last verified: 2026-12-25 for the spend room in §1 (read
> live in the Anthropic Console; figures kept out of this public repo) and the pack shape in §3 (read from `apps/audiobook-worker/src/book-retrieval.ts`).
> NOT checked: the live pack count against the 1,453 figure, real token counts, and whether the Console spend limit counts
> spend paid from promotional credit.

Owner asks, all 2026-12-25 in the estate chat:

- He chose "Haiku batch, ~$14-18".
- "Gabi has an api key, do it through her".
- "Also make this set skip the discord usage check".

The work log is the `docs/TODO.md` section "OWNER ASK 2026-12-24 — GABI helps with ANY series".

## 1. Money

Room on GABI's key was checked in the Anthropic Console on 2026-12-25 (~09:10 Phoenix): **enough for the batch.** The
Console spend limit is org-wide, so the batch competes with every other key, and the margin left by Dec 31 is thin. A limit
hit would stop GABI and the other keys. So: build and run the 5-book sample any time, and the **full run on Jan 1 or later**.
The account figures are deliberately NOT in this public repo; the owner sees them in the Console.

GABI's key is in the same org as the Ultra API credit, which is being claimed.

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

## 7. As built, where it differs from the above

| This design says | Built | Why |
|---|---|---|
| sections of ~80k tokens at bytes/4 (§4) | **240,000 bytes** (60k by that estimate) | Haiku 5.5's tokenizer makes about 30% more tokens of the same text, so 80k estimated can pass 100,000 real tokens, where the whole prompt costs five times more. Health reports the largest prompt actually seen |
| `custom_id` = `{bookId}:{ingester_version}:{section}` (§5) | `gs1_{hash of bookId}_v{version}_{text hash}_r{round}_s{n}` or `_all` | the API allows only letters, digits, `-` and `_`, and at most 64 characters; a book id may be 120. The map back is in the book's own record |
| stop on the running total from `usage` (§5) | checked before each submit: spent + the worst case of everything still out + this one | `usage` arrives when a batch ends, so a stop that waits for it stops late. It can stop a little under the ceiling |
| if the projection is over $18, stop and ask (§5) | it ALWAYS stops after the sample, whatever the projection | the full run is its own yes. `GABI_SUMMARIES_SAMPLE = "all"` is the only thing that starts it |
| batch ids stored before polling (§5) | also an intent stored before the POST | a deploy can evict the object between the two. A lost answer is settled from the API's own batch list, and until then the book is not sent again |
| the tool is on the books allowlist, not on Groq (§4) | also **offered only on recap turns, and only while its own lever `GABI_SUMMARY_TOOL` is `on`** | one tool off the Groq list takes the whole turn off Groq. Offered on every books turn it would repeat the `count_phrase` incident of 2026-09-03 |
| one posture var for all of it (§2) | two: `GABI_SUMMARIES` writes summaries and spends, `GABI_SUMMARY_TOOL` uses them and does not | review, 2026-12-25: stopping the spending must not take away what was already paid for |
| the ceiling is a running total (§5) | per UTC calendar month; reserves for work still out count in whichever month it is | review, same day: a lifetime total would be used up by the first full run and end the nightly top-up |
| a worded health row reports the dollars (§5) | the public row has counts only; the dollars are on `GET /admin/gabi/summaries`, owner only | review, same day: `/api/health` is public |
| three routes (§3) | four: `GET /api/books/summary-pending` lists what lacks a summary | the job needs it, and `available` has a 60-second lease, during which a finished book would still look unpaid-for |

**What "earlier volume" rests on.** The volume comes from the reader's own words ("about to start book 5", "I'm on book
3", "I've read books 1-4"), from this message or a recent one in the same conversation. The number counts for ONE
series: the one named in that message, or failing that in the nearest of their messages before it. If none is named, or that
message names two, the number unlocks nothing. The book's own number and series come from the catalogue row whose title
makes that `bookId`. If any of that does not line up she asks (or goes by their rating, as for every book tool). A volume that is only
mentioned ("recap book 4") says nothing about what they have read, so she asks then too.
