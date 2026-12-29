# GABI's book knowledge (Tier 0c) — Access Reference

> **Audience:** Claude sessions. **Status:** TRACKED (this repo is PUBLIC on
> GitHub — resource and secret NAMES only, never values).
> **Updated 2026-12-25** — §10, book summaries: a sixth tool, four routes, a new token pair, a job that
> spends money and ships `off`. Written from source; nothing in §10 has run against live R2 or the real API.
> ⚠️ **Updated 2026-09-03** — a FIFTH tool (`count_phrase`) and its two routes
> shipped that day, with the read-state bound ladder
> ([design §4.7/§4.8](../info/gabi-book-knowledge-design.md), incident §10f).
> The tables below were re-read from source that day; ⚠️ **no authenticated live
> call was made on 2026-09-03 either** — the deploy and the tokenless health
> read are the only live evidence from this date.
> Last verified: **2026-09-01** — the UNAUTHENTICATED half re-verified live
> (all four routes answer the worded 401; `discord.heygabi.ai/api/health` is
> green with `gabi_books_ready: true` and the four tool names) and pinned by
> **11 new probes** (§9). ⚠️ **The AUTHENTICATED half was NOT re-measured on
> this date** — no signed-in read, no real Discord question, and no pack was
> read by a live authorized caller. The §6 table's figures remain those
> measured **2026-08-18**; the pack COUNT there (158) is certainly stale, since
> the ingester adds packs nightly with no deploy.

*How to switch GABI's reading on and off, who holds what, how to prove it works,
and how to roll it back.* For how and why it is shaped this way, see
[`../info/gabi-book-knowledge-design.md`](../info/gabi-book-knowledge-design.md).
This file does not repeat it.

---

## 1. What this is, in one paragraph

The books the nightly ingester has packed into `ebooks-gated/text/` are
answerable in conversation: GABI can search a book's actual text, read one
passage, roll a term up across several books, and **count how often a phrase is
said** — bounded by where the asker has got to, which since 2026-09-03 she can
also work out from their own rating. **Six** Discord tools (§4), **six**
retrieval routes on the audiobook Worker (plus the summary routes, §10), one `vis_ebooks` gate, and a posture
that ships dark.

⚠️ **The knowledge base is a SUBSET of the shelf and it grows nightly with no
deploy.** Measured 2026-08-18 16:15Z: **158 packs** against 1,079 catalogued
audiobooks. `/api/books/available` reads an R2 listing with a 60-second lease, so
a book packed at 03:00 answers at 03:01.

---

## 2. The pieces

| Piece | Where | Note |
|---|---|---|
| Chunk packs | R2 `ebooks-gated`, prefix `text/` | ⚠️ **opaque gzip** — no `Content-Encoding` metadata, every reader gunzips explicitly |
| Index | `text/_index.json.gz` | a DECORATION; its absence is reported, not hidden |
| Retrieval routes | `apps/audiobook-worker/src/book-routes.ts` | ⚠️ paths are NOT symmetric — `/api/books/available` (`:277`), `/api/books/presence` (`:311`) and `/api/books/count` (`:411`) are **plural**; `/api/book/:bookId/search` (`:496`), `/api/book/:bookId/passage` (`:545`) and `/api/book/:bookId/count` (`:643`) are **singular** |
| The count routes *(2026-09-03)* | `book-routes.ts:411`, `:643` | `GET /api/books/count?books=a,b&q&variants` — totals only, ⚠️ **whole-book scope only** (no honest single ceiling across six chapter tables); `GET /api/book/:bookId/count?q&variants&quotes&scope[&chapter\|ord&iv]` — full answer, spoiler-bounded, ⚠️ `variants` PIPE-separated because a comma is legal inside a phrase. A pure-punctuation phrase is a worded 400 `empty_phrase`, never a 0 |
| Unauthenticated-edge probes | `tools/estate-probes/probes/audiobook-worker.mjs` (`AB17`–`AB22`), `probes/discord-worker.mjs` (`D5`) | added 2026-09-01; `npm run probe:estate` |
| Tool definitions | `apps/discord-worker/src/gabi-tools.ts` → `GABI_BOOKS_TOOL_NAMES` | the FOURTH allowlist |
| The contract | `apps/discord-worker/src/book-knowledge.ts` | holds no credential |
| The credential seam | `apps/discord-worker/src/book-knowledge-exec.ts` | the ONLY module here that names the token |
| The executor | `apps/discord-worker/src/tool-exec.ts` → `runBooksTool` | no `fetch` of its own |

---

## 3. The two levers, and the order to pull them

| Lever | Where | Effect |
|---|---|---|
| `GABI_BOOKS` | var in `apps/discord-worker/wrangler.toml` | affirmative-only `"on"`. Anything else is OFF, **and OFF is not silent** — a plot question gets "reading the actual text of our books is switched off" plus an offer of what the catalogue knows |
| `ESTATE_APP_TOKEN_BOOKS` | secret on **two** Workers | unset on either side and door B closes; `makeBooksPort()` returns `null` and the tools are never described to the model |

**To switch her reading OFF (fastest, no deploy):**

```powershell
cd apps/discord-worker
npx wrangler secret delete ESTATE_APP_TOKEN_BOOKS
```

The port goes null on the next request; every other answer is untouched.
`/api/health` then reports `gabi_books_ready: false`.

**To switch it off durably:** set `GABI_BOOKS = "off"` in
`apps/discord-worker/wrangler.toml`, `npx wrangler deploy`. One line.

---

## 4. What she can actually do

**Six** tools, all read-only, all GET, none of which can write anything:

| Tool | Does |
|---|---|
| `list_book_knowledge` | which books she has READ, and their ids. ⚠️ Ids come from here and nowhere else — the routes refuse a constructed one |
| `search_book_text` | one book, four modes: `relevant` / `latest` / `earliest` / `presence` |
| `read_book_passage` | one passage by `ord`, stitched with its ±1 neighbours |
| `book_presence` | one term rolled up across ≤6 books, in reading order |
| `count_phrase` **(2026-09-03)** | **how many times** a phrase is said — counts, chapter anchors, ≤3 short quotes, ⚠️ never the book. `{bookIds ≤6, phrase, variants ≤6, quotes ≤3}`; several books ⇒ totals only, whole-book scope only |
| `book_summary` **(2026-12-25)** | the stored plot summary of ≤6 books, for a recap. ⚠️ How much of each comes back is decided in code from the reader's own words, never by the model (§10) |

⚠️ **`book_summary` is the one book tool that is NOT on `GROQ_READ_ONLY_TOOL_NAMES`**, and one such
name takes the whole tool loop off Groq (the per-loop gate, [`gabi-groq-rung.md`](../info/gabi-groq-rung.md)
§8). So it is offered on recap turns only (§10). `count_phrase` was off the list for a few hours on
2026-09-03, sank every conversation to Haiku, and was added the same day.

Caps (per person), **raised and extended 2026-08-18 by owner decision (option
C: auto-continue AND a modest raise)**:

| Cap | Value | Note |
|---|---|---|
| Retrieved bytes per turn | **48 KB** (was 24 KB) | ⚠️ exactly **2× the route's own `MAX_SEARCH_BYTES`**, so a turn is two full searches — the shape of "the sheet, then the abilities" that broke it |
| Passages per turn | **12** (was 6) | 2× the route's `MAX_PASSAGES`, which clamps `limit` to 6 whatever is asked |
| Consecutive passages per `read_book_passage` | **4** | how continuing works: `ord`, `ord+1`, … |
| Discord messages per answer | **4** | auto-continue is bounded, or it is a way to serially dump a book |
| Book turns per UTC day | 40 | `bcap:user:*` in the gateway DO — its own key namespace, not the docs one |
| Spellings per count (`MAX_COUNT_VARIANTS`) | **6** *(2026-09-03)* | ⚠️ the phrase itself is one of them; mirrored from the route and clamped on the Discord side too, so the request and the answer's `variants` cannot quietly disagree |
| Quotes per count (`MAX_COUNT_QUOTES`) | **3** *(2026-09-03)* | a count's job is the NUMBER — the quotes are evidence it is real, not the answer |

⚠️ **Auto-continue replaced a permission question.** She no longer stops
mid-answer to ask whether to keep going; the reply is delivered as labelled
consecutive messages (`**(2/3)**`), sent serially so ordering is guaranteed.
Past the 4-message bound she says the rest is in the book on the shelf — **with
no URL, deliberately**: the reader is keyed by `anchor` and a pack by `bookId`
(two different identifiers, design §4.2), so a deep link cannot be built from
this side, and `ebooks.heygabi.ai/read` does not exist yet.

---

## 5. Credentials and custody

| Secret | Holders | What it does |
|---|---|---|
| `ESTATE_APP_TOKEN_BOOKS` | `estate-discord` **and** `audiobook-worker` — exactly two | proves "this request came from the estate's Discord Worker" |
| `FIREBASE_SERVICE_ACCOUNT` | `estate-discord` (already present) | reads `discord_links/{id}.email` — the asker's proven identity |

⚠️ **The token AUTHORISES NO READ.** Every call also carries
`X-Estate-On-Behalf-Of: <proven email>`, and the audiobook Worker resolves THAT
against the estate directory's `vis_ebooks` using the same
`resolveEbookAccessForEmail()` the ebook shelf and the byte streams use. Revoke
somebody's `vis_ebooks` in `/admin` and their next question is refused, with no
deploy. **A leak buys reading on behalf of people who could already read.**

⚠️ **It is its own pair** — not `ESTATE_APP_TOKEN_DISCORD` (shared with both
library Workers) and not `ESTATE_APP_TOKEN_DISCORD_DOCS` (the auth Worker). This
one opens the household's *derived* book text, which is a **more attractive
scrape target than the files**: smaller, cleaner, searchable. A leak from a
library instance or from the docs corpus must not open it.

**Minted 2026-08-18** by the finisher agent, `openssl`-equivalent 32 random
bytes as hex, stored on both holders by the §7 file-redirect ritual in
[`discord-bot.md`](discord-bot.md) (`[IO.File]::WriteAllText` with
`UTF8Encoding($false)`, then `cmd /c "npx wrangler secret put NAME < file"`,
then delete the file — a PowerShell pipe stores a BOM and the BOM breaks the
bearer). ⚠️ The value was **rotated** on `audiobook-worker`, where an earlier
value existed with no second holder; nothing was using it, so nothing broke.

---

## 6. Verifying — the commands, and what a good answer looks like

**Is she wired up at all?**

```powershell
(Invoke-RestMethod https://discord.heygabi.ai/api/health) |
  Select-Object gabi_books_enabled, gabi_books_ready, gabi_books_tools
```

Both `True`, and four tool names. `ready` is the AND of: posture on, book token
set, service account set — so a `false` there is a setup gap, never a
permissions one.

**Do the routes answer?** (needs the token; there is no read-back — a session
that does not already hold it cannot run these)

```powershell
$h = @{ authorization = "Bearer $tok"; "x-estate-on-behalf-of" = "<a vis_ebooks email>" }
Invoke-RestMethod "https://audiobook-api.heygabi.ai/api/books/available?limit=5" -Headers $h
```

**Measured 2026-08-18, live, all four modes:**

| Check | Result |
|---|---|
| `available` | 158 packs, `index_present: true` |
| `search … mode=latest&scope=whole_book` on Primal Hunter 1 | top hit ord 1547, ch 68, `stat_keys: 12`, `stitch: full`, 4,370 bytes |
| `scope=through_chapter&chapter=20` | ceiling **422**, 423/1667 chunks visible, top hit ord **421** — inside the bound |
| `scope=unknown` | `bounded: false` **and the ask sentence**, never a silent whole-book read |
| `presence` "Villy" across books 1–3 | book 1 **0 hits**, book 2 first at ord 520 (ch 24), book 3 26 hits — the §6.2 case, answered correctly |
| `passage?ord=1547` | span 1546–1548, `stitch: full` |
| an un-ingested id | **200** with `ingested: false`, the honest sentence and `did_you_mean` |

---

## 7. Gotchas that cost real time

- ⚠️ **THE ROUTE PATHS ARE NOT SYMMETRIC, AND GUESSING WRONG LOOKS LIKE "NOT
  DEPLOYED".** The corpus-wide pair is `/api/books/…` (**plural**); the
  per-book pair is `/api/book/:bookId/…` (**singular**). A wrong guess —
  `/api/books/{id}/search` is the natural one — gets Hono's default
  `text/plain` **`404 Not Found`**, with no worded refusal, which is exactly
  what an undeployed route looks like. Cost a round-trip on 2026-09-01 to
  diagnose; recorded so it is not diagnosed a third time. ⚠️ It is also the one
  bare status on this surface, and it is Hono's fallback rather than anything
  this feature writes — a real refusal from these routes is always a worded
  JSON body.
- ⚠️ **Packs are opaque gzip on purpose.** The `Content-Encoding` metadata was
  deliberately removed: the Workers R2 binding returns STORED bytes, so a reader
  that assumes inflation gets gzip magic where it wanted JSON. Gunzip explicitly.
- ⚠️ **Nine twin `bookId`s are packed twice** (an EPUB and a transcript of the
  same book). Do not double-count availability.
- ⚠️ **`title` is EMPTY on every listing row** (measured 2026-08-18) even with
  `index_present: true` — the index carries `source`, `chunks`, `chapters` and
  `ingester_version` but no title. `book_id` is a slug of the title so it is
  still readable, but a UI that shows only `title` will render blanks. Not fixed
  here; recorded so the next session does not diagnose it twice.
- **All nine Primal Hunter packs are `source: transcript`** — there is no ebook
  twin for that series. Letter grades are measurably unreliable from speech
  (design §6.4: `Human (D)` → *"human, G"*), which is why the tool result tells
  the model to say it is quoting a transcript.
- **An `ord` means nothing outside the pack that produced it.** A bound carried
  across a re-chunk leaked 28 chapters in testing. Nothing on the Discord side
  computes or stores one: it sends `scope=whole_book|through_chapter|unknown`
  and the pack derives the ceiling every turn.
- ⚠️ **ROUTING IS THE DEFECT CLASS THIS FEATURE FAILS BY, TWICE NOW.** The first
  live question (*"jakes status sheet at the end of the 9th book"*) was answered
  from the catalogue because `booksIntent()` missed three ways at once —
  `status` vs `stat`, words between "end of" and "book", and `9th book` vs
  `book 9`. Design §10b has the full account. **If a book question ever gets a
  shelf answer again, look at `booksIntent()` FIRST** and reproduce it with a
  one-line script before touching anything else; the reply text tells you the
  branch, because a shelf answer reassembles from `MENTION_MSG.searched` +
  `MENTION_MSG.none`.
- ⚠️ **TO CONTINUE A CUT-OFF ANSWER, PAGE FORWARD BY ORDINAL — NEVER RE-SEARCH.**
  A ranked search returns its best match every time and the tail of a stat sheet
  is never the best match, so "search again to continue" is an infinite loop by
  construction. It happened to the owner live: he asked for the professions, she
  re-pulled the same passage, re-printed the whole sheet and stopped in exactly
  the same place, twice. `read_book_passage` takes `count` and returns
  `next_ord` for this reason.
- ⚠️ **A FOLLOW-UP IS ROUTED ON THE CONVERSATION, NOT THE SENTENCE.** She
  offered a retry, the owner accepted it in five words, and the stateless
  detector sent it to the catalogue (design §10c). `booksFollowUp()` reads the
  remembered window — which is keyed **per channel** — so a bare "go on" after
  moving to a DM or another channel will NOT continue a book conversation. That
  is correct, and it is the thing to explain rather than to fix.
- ⚠️ **NEVER let her say "budget", "cap" or "quota" to a person.** She did, the
  owner read it as a malfunction, and nothing was wrong. The words are banned by
  test from every `BOOKS_MSG` sentence; if one reappears, look for a tool
  DESCRIPTION that uses it — the model quotes those verbatim.
- ⚠️ **`book-retrieval.ts`'s `looksLikeStatQuestion()` has the same `stat` /
  `status` gap** and it is NOT fixed — the Discord side works around it by
  sending `stat_block=true` whenever the query is stat-shaped. Every other
  caller of these routes still gets the auto detector, which measurably returns
  passages that MENTION the words instead of the blocks themselves.
- ⚠️ **A book turn burns THREE fuses** — the ordinary turn cap, and the books
  day cap, and (if she also read docs) the docs cap. They are separate counters
  in separate key namespaces on purpose.

---

## 8. Rolling back

| Want | Do |
|---|---|
| Stop her reading NOW | `wrangler secret delete ESTATE_APP_TOKEN_BOOKS` on `estate-discord` (§3) |
| Stop her durably | `GABI_BOOKS = "off"` + deploy |
| Undo the code | the feature is four commits on `main`, `apps/discord-worker` only; the routes it calls predate it and are used by nothing else yet |
| Suspect a leaked token | re-mint and re-store on **both** holders (§5). Nothing else holds it, so there is no third place to remember |

---

## 9. The probes — what is checked with NO credential

Added 2026-09-01, per the estate's new-endpoint-gets-a-probe rule. Run with
`npm run probe:estate` from the repo root. **129/129 passing**, measured
2026-09-01 (was 118 before these; see `tools/estate-probes/README.md`).

| Probe | Asserts |
|---|---|
| `AB17` | `GET /api/books/available` tokenless → worded 401 |
| `AB18` | same, on a **garbage bearer** → worded 401 |
| `AB19` | `GET /api/books/presence` tokenless → worded 401 |
| `AB20` | `GET /api/book/:bookId/search` tokenless → worded 401 |
| `AB21` | `GET /api/book/:bookId/passage` tokenless → worded 401 |
| `AB22` | that refusal names **no pack, bucket or `text/` prefix** — the gate runs before any R2 GET |
| `D5` | `gabi_books_tools` on the live health route equals the four names in `GABI_BOOKS_TOOL_NAMES` |

The worded 401, quoted live 2026-09-01 from all four routes, identically:

```json
{"error":"unauthenticated","detail":"The ebook shelf is for the household. Sign in with Google to see it — signed-out visitors get no list at all."}
```

⚠️ **The probes can only ever see the refusal, and that is deliberate.** The
suite holds no credential and mints no identity; §5's note stands — fabricating
an `X-Estate-On-Behalf-Of` to exercise a token is asserting an identity to a
live gate, which is not a probe. So the reading half is proven by the owner's
acceptance test, never by this suite.

⚠️ **`D5` pins the fourth allowlist against the DEPLOY.** The discord-worker's
own `test/book-knowledge.test.ts` pins it structurally at build time — that a
tool cannot leave its array, and that `toolsForApi()` with no argument still
returns Tier 0 and nothing else. `D5` is the other end: what is actually
serving. Both are needed, because a green build says nothing about which
version is live.

⚠️ **`gabi_books_enabled` / `gabi_books_ready` and the caps are PRINTED, never
failed on.** `GABI_BOOKS = "off"` is §3's documented rollback, so a probe that
failed on it would fight the lever it exists to keep safe. Measured live
2026-09-01: `enabled=true ready=true bytes/turn=49152 passages/turn=12
turns/day=40` — matching §4's table exactly.

⚠️ **`ESTATE_APP_TOKEN_BOOKS` does NOT appear in the health route's
`configured` map** (measured 2026-09-01; the map lists ten other secrets).
Its presence is only observable through `gabi_books_ready`, which is the AND of
posture + book token + service account. So a `ready: false` still means "a
setup gap, never a permissions one" (§6), but it does **not** tell you *which*
of the three is missing. Not fixed here; recorded so the next session does not
hunt for a token name that was never published.

---

## 10. Book summaries — the job, and how to run and stop it

*Added 2026-12-25. Why it is shaped this way:
[`../info/gabi-book-summaries-design.md`](../info/gabi-book-summaries-design.md) (§7 is the as-built list).*

A job inside `estate-discord` reads each pack once, has `claude-haiku-5-5` summarise it through the Message
Batches API, and stores the result. `book_summary` reads it back for recaps. It is not a Discord turn: the
per-person caps in §4 do not see it, and it cannot spend them.

### The pieces

| Piece | Where |
|---|---|
| The job (one cron tick, every 2 minutes) | `apps/discord-worker/src/summaries.ts`; its credentials only in `summaries-exec.ts` |
| Its records | the gateway Durable Object, keys `gsum:meta`, `gsum:fly:*` (being worked on), `gsum:skip:*` (finished or set aside) |
| The summaries | R2 `ebooks-gated`, `summaries/{bookId}.json.gz`, opaque gzip like the packs. In the nightly backup |
| The routes | `apps/audiobook-worker/src/summary-routes.ts` |
| Who may be told what | `apps/discord-worker/src/book-summary.ts` |

| Route | For | Gate |
|---|---|---|
| `GET /api/books/summary-pending` | the job: packs with no current summary | `ESTATE_APP_TOKEN_SUMMARIES` only |
| `GET /api/books/summary-source/:bookId` | the job: one book's text by chapter, overlap removed | same |
| `PUT /api/book/:bookId/summary` | the job: store. Refused (409) if the pack has changed since | same |
| `GET /api/book/:bookId/summary?scope=…` | a reader | exactly the packs' gate: `ESTATE_APP_TOKEN_BOOKS` + proven email + `vis_ebooks` |

`scope=whole_book` returns the combined summary; `through_chapter` returns only the sections that end inside it; with
no scope it returns the question to ask and no summary text. A summary written from another version of the text is
refused, never served.

### The levers (vars in `apps/discord-worker/wrangler.toml`)

| Var | Values | Ships as |
|---|---|---|
| `GABI_SUMMARIES` | `off`; `shadow` (logs what it would send, spends nothing); `on` (runs). Says nothing about whether stored summaries are USED | `off` |
| `GABI_SUMMARIES_MAX_USD` | ceiling in dollars **per UTC calendar month**: what was charged this month, plus the worst case of everything still out, whenever it was sent. `none` = no ceiling, **the live setting since 2026-12-29** (owner: *"remove this limit, we dont need it"*). Unreadable means 0 | `18` |
| `GABI_SUMMARIES_SAMPLE` | how many books may ever be started, or `all`. A new month does not lift it | `5` |
| `GABI_SUMMARY_TOOL` | `on` offers GABI `book_summary` on recap turns; anything else does not. Independent of `GABI_SUMMARIES` both ways | `off` |

⚠️ **A run that reaches the ceiling carries on by itself on the 1st, with a fresh month's money.** That is what keeps new books
being summarised. It also means a full run bigger than one month's ceiling finishes the next month without asking. If the
projection is over the ceiling, settle that with the owner before setting `all`.

### The secret

`ESTATE_APP_TOKEN_SUMMARIES`: the same value on `audiobook-worker` (checks it) and `estate-discord` (sends it), and nowhere
else. ⚠️ Unlike the books token it reads whole books with no reader named, so treat a leak as a leak of the text:
delete it on `audiobook-worker` first. The job also uses `ANTHROPIC_API_KEY_GABI`, already on `estate-discord`. Store it with the
file redirect in [`discord-bot.md`](discord-bot.md) §7, never a PowerShell pipe.

### Running it, in order

1. Mint the token; put it on `audiobook-worker`, then on `estate-discord`.
2. Deploy `audiobook-worker`, then `estate-discord`, with the posture still `off`.
3. `GABI_SUMMARIES = "shadow"`, deploy, and read two `gabi_summaries_shadow` log lines. The worst-case total is on the
   owner's route below.
4. `GABI_SUMMARIES = "on"` with the sample at `5`. It stops by itself. Read the projection on the owner's route.
5. Read a few of the sample's summaries (below).
6. `GABI_SUMMARY_TOOL = "on"`, once they read well. Recaps then use whatever is stored; for a book with no summary yet she
   goes on using text search.
7. The owner decides on the full run. Only then `GABI_SUMMARIES_SAMPLE = "all"`. Leaving it there is what summarises newly
   packed books, inside each month's ceiling. Steps 6 and 7 do not depend on each other.

**Reading a summary yourself.** The Worker log has one `gabi_summary_stored` line per finished book, with its `book_id`.
Signed in on `heygabi.ai/status` (an account with `vis_ebooks`), in the console:

```js
const t = await (await import('/assets/estate-auth.js')).idToken();
await (await fetch('https://audiobook-api.heygabi.ai/api/book/<book_id>/summary?scope=whole_book',
  { headers: { authorization: `Bearer ${t}` } })).json();
```

At two books a tick, about 1,450 books take about a day to send, or longer if batches are slow (30 at a time).

### Reading `/api/health` → `gabi_summaries`

Public, so it carries counts, times and `says` (the state in one sentence), and **no amount of money**. `tool_offered` is
`GABI_SUMMARY_TOOL`.

| It says | Do |
|---|---|
| `ready: false` | one of the two secrets is missing. With the posture on, the job does nothing |
| "The sample is finished…" | the owner's decision, above |
| "Stopped at this month's spending ceiling" | leave it until the 1st, raise `GABI_SUMMARIES_MAX_USD`, or set it to `none` |
| `last_error` with HTTP 400, 401 or 429 | the account: credit, spend limit, key or rate. Nothing is held against the books; it tries again each tick |
| `books_set_aside` | books with no usable summary after 3 tries (tried again after 7 days), or that the model declined. The log line names them; health does not, because it is public |
| `books_pending` above `books_set_aside` with 0 in flight | wait 30 minutes and read again. It is a snapshot refreshed at most every half hour, so it lags the books that just finished (misread as "held back" 2026-12-26) |

### The money: `GET https://discord.heygabi.ai/admin/gabi/summaries`

**Owner only.** The Worker's existing admin gate (a verified Firebase ID token), stopped at `OWNER_EMAILS`: an estate admin or
a devops account is refused, in words. Signed in on `heygabi.ai/admin`, in the console:

```js
const t = await (await import('/assets/estate-auth.js')).idToken();
await (await fetch('https://discord.heygabi.ai/admin/gabi/summaries',
  { headers: { authorization: `Bearer ${t}` } })).json();
```

| Field | Is |
|---|---|
| `spent_usd_this_month`, `spent_usd_total` | what the returned `usage` adds up to at batch prices, charged to the month a batch comes back in. The Console is the authority on what was billed |
| `reserved_usd` | the worst case of what is still out |
| `max_usd_per_month` | the ceiling as the job reads it. `null` = no ceiling, 0 = the var is unreadable |
| `projected_usd_all_books` | the finished books' cost per byte of text, times all the text |
| `shadow_worst_case_usd_all_books` | the same from a shadow run, priced at the worst case, so expect it to be high |
| `largest_prompt_tokens` | must stay under 100,000, where the price goes up five times |

### Turning it off, and rolling back

| Want | Do |
|---|---|
| Stop using the summaries | `GABI_SUMMARY_TOOL = "off"` + deploy. Recaps go back to text search. The job is not affected |
| Stop spending | `GABI_SUMMARIES = "off"` + deploy. Finished summaries stay in use. Batches already sent are still billed, and are collected if it is turned on again within 29 days |
| Stop it with no deploy | `npx wrangler secret delete ESTATE_APP_TOKEN_SUMMARIES` in `apps/discord-worker`. The job stops on its next tick; stored summaries go on being served |
| Remove the summaries | delete the `summaries/` prefix. ⚠️ The job then sees those books as undone, and only the `gsum:skip:` records stop it paying again |
| Undo the code | roll both Workers back to the previous version. Nothing else reads the prefix or the routes |

**Probes:** `AB28`–`AB32` (the four routes refuse in words with no token; a 503 means the secret is not set yet). `D5` now
expects six tool names, `D6` that the health row names no money, `D7`–`D8` that the owner's route refuses strangers.
⚠️ `D5`, `D7` and `D8` fail from the merge until `estate-discord` is deployed, and `AB28`–`AB32` until
`audiobook-worker` is.
