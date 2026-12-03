# Agent board — the pushed state blob   (Information Reference)

> **Audience:** Claude sessions and whoever writes the next pusher.
> **Status:** TRACKED. Last verified: **2026-12-03** for §9's home-section rule
> only (read off `carryHomeSections()` and its tests on branch
> `feat/a2-a3-board-lanes`; NOT against the live Worker, which was not deployed). **2026-09-27** for §11 only (per-project
> sections) — read off `project-cards.js`, `push-project-board.mjs` and
> `carryProjectSections()`, all exercised by tests and a headless render with a
> stubbed board; ⚠️ NOT yet against the live Worker (auth-worker not deployed
> with it at the time of writing). §1–§10 last verified **2026-08-18** — the shapes below were
> read off the code that consumes them (`status/lib/board.js`,
> `status/agents/agents.js`, `status/processing/processing.js`) and the code
> that stores them (`apps/auth-worker/src/agent-board.ts`), not off a design
> note.
>
> **Amended later the same day:** the `processing` half is no longer a
> handshake. `scripts/push-processing-board.mjs` sends it from the home
> machine every 15 minutes; a real push was read back out of D1 with 158
> history rows, 4 queue lanes and the conductor's `agents` section intact
> beside it. §9 is new and is the part a second pusher must read first.

One JSON object, pushed by a machine, rendered by two pages.

| | |
|---|---|
| **Write** | `POST https://auth.heygabi.ai/api/estate/ops/agent-board` — `Authorization: Bearer $ESTATE_CONDUCTOR_TOKEN`, optional `X-Estate-Pushed-By` |
| **Read** | `GET` same path — `requireDevops()`, a signed-in person in a browser |
| **Store** | ONE D1 row (`agent_board`, migration 0012), last-write-wins |
| **Pusher** | [`scripts/push-agent-board.mjs`](../../scripts/push-agent-board.mjs) — the one implementation of the POST |
| **`processing` pusher** | [`scripts/push-processing-board.mjs`](../../scripts/push-processing-board.mjs) — projects this machine's ingestion artefacts, merges, and execs the above |
| **Custody** | [`docs/access/agent-board.md`](../access/agent-board.md) |
| **Renders on** | [/status/agents](https://heygabi.ai/status/agents/) (`agents`, `events`, `usage`, every `project_*` — §11) · [/status/processing](https://heygabi.ai/status/processing/) — titled **GABI Knowledge** since 2026-08-18, URL unchanged — (`processing`) |

---

## 1. Why this is a DOC and not a schema

The Worker validates the **envelope** and nothing else: it must be a JSON
**object** (not an array, not a bare value) and under **256 KB**. It stores the
bytes whole.

⚠️ **That is deliberate, and it is the single most important decision here.**
The home-machine pipeline that will fill `processing` does not exist yet. A
validator that insisted on today's field list would reject tomorrow's correct
push, and a D1 schema naming today's columns would need a migration the day the
other side shipped. So the contract lives in this file and in the renderers'
tolerance.

⚠️ **The renderers therefore carry the other half of the deal.** Every field is
read defensively; every missing one degrades to a **worded line**, never to
`undefined`, never to a hopeful blank, and never to a zero. Two rules fall out
of that and both are load-bearing:

- **A missing number is not zero.** A missing usage figure is not "plenty of
  budget"; a missing queue depth is not "nothing waiting"; a missing progress
  percentage is not "has not started".
- **Silence has four causes and they never collapse into one:** nothing ever
  pushed / pushed but this section is empty / the poll failed / this half is not
  built yet. Each has a different fix, so each gets its own sentence.

## 2. The envelope

```json
{
  "agents":     [ … ],
  "events":     [ … ],
  "usage":      { … },
  "processing": { … }
}
```

Every section is **optional**. An absent section renders as its own sentence on
the page that owns it. Unknown top-level keys are stored and ignored — adding
one is not a breaking change.

⚠️ **`pushed_at` is NOT in the blob and must not be.** The Worker stamps it from
its own clock when the write lands, and that is the timestamp both pages measure
their freshness against. A pusher's own clock can be wrong, stale or missing; an
age display built on it would be worth nothing. Put a pusher-side timestamp
inside a section only when it means something *different* (see `usage.read_at`
and `processing.packs.as_of` below — two clocks that genuinely differ from the
push clock).

## 3. `agents` — what is running now

Array of objects. Rendered as cards on /status/agents.

| Field | Type | Notes |
|---|---|---|
| `id` | string | falls back to the row's name when `name` is absent |
| `name` | string | the headline |
| `state` | string | `running` · `queued` · `landed` · `failed` get a coloured dot; **anything else renders grey with its own word shown verbatim** |
| `model` | string | shown as a badge — the owner asked for "which model each runs on" |
| `task` | string | free text, one line |
| `started_at` | ISO instant | → "started 40m ago"; absent says so out loud |
| `tokens` | number | locale-formatted when finite |

⚠️ **An unrecognised `state` is information, not an error.** The page shows the
word the conductor sent rather than flattening it to "unknown" — a new state is
the conductor saying something new, and losing it would hide the arrival of a
whole class of agent event.

⚠️ **The page never judges.** No "probably stuck", no burn rate, no ETA. It
renders ages and states; the conductor knows what a long run means for a given
task and a browser does not.

## 4. `events` — the feed

Array of objects, rendered newest-first on /status/agents.

| Field | Type | Notes |
|---|---|---|
| `kind` | string | `dispatched` · `landed` · `failed` · `killed` are coloured; others render neutral |
| `at` | ISO instant | rows with no readable time **sink to the bottom, they are not dropped** |
| `agent` | string | who |
| `detail` | string | what |

⚠️ **The page sorts; the push does not have to.** A pusher that appends hands
this the oldest-first order, and a feed silently rendered that way looks like
nothing has happened all day. Trimming the feed is the **pusher's** job — the
256 KB cap exists to catch an un-trimmed one, and its refusal names the measured
size.

## 5. `usage` — the three meters

Object. Rendered as tiles on /status/agents, because usage **is** Claude
capacity — the same subject as the agents, not a health figure.

| Field | Type | Notes |
|---|---|---|
| `session_pct` | number | amber 80, **red 89** |
| `weekly_pct` | number | amber 88, **red 93** |
| `fable_pct` | number | amber 88, **red 93** |
| `*_resets_at` | ISO instant | e.g. `session_resets_at`; shown as a local date when readable |
| `read_at` | ISO instant | ⚠️ **when the figures were read off the usage page** |
| `note` | string | appended to the read-at line |

⚠️ **The thresholds differ per meter on purpose, and that difference is the
whole point of the rule they come from:** a session reset costs a nap, the
weekly reset costs days. A single shared threshold would quietly throw that
away. They are the estate's **written** thresholds, not numbers this page
invented — the tile colours come from percentages the conductor measured.

⚠️ **`read_at` is a SECOND CLOCK and is mandatory in spirit.** The board's push
age says when the snapshot was published; `read_at` says when the numbers inside
it were actually taken, and the two can differ by hours. Without it the page
prints a warning in place of the age, because *a percentage whose age is unknown
is not a reportable figure*.

## 6. `processing` — GABI's knowledge base

Object. Rendered on /status/processing. **Pushed since 2026-08-18** by
`scripts/push-processing-board.mjs` — every 15 minutes from the scheduled task
`EstateProcessingBoardPush`, plus once off the back of every ingestion run. The
page's "the home-machine pipeline is not pushing one yet" sentence is now a
statement about a **broken pusher**, not an unbuilt one: if you see it, check
`audiobook_catalog/output_files/processing_push.log`.

```json
"processing": {
  "in_flight": [
    { "title": "…", "author": "…", "lane": "epub", "percent": 42,
      "step": "chapter 12 of 31", "started_at": "…", "updated_at": "…", "eta": "…" }
  ],
  "queue": [ { "lane": "deferred-pdf", "count": 25, "note": "…" } ],
  "packs": { "packed": 157, "books": 182, "needs_ocr": 25, "chunks": 0,
             "ingester_version": "…", "as_of": "…", "note": "…" },
  "history": [
    { "title": "…", "author": "…", "lane": "epub", "joined_at": "…",
      "ingester_version": "…", "chunks": 0, "note": "…" }
  ],
  "failed": [
    { "id": "book-id", "title": "…", "status": "failed" | "needs-ocr",
      "lane": "audiobook", "at": "…", "reason": "…", "blocker": "…",
      "requeued_at": "…", "previous_reason": "…", "note": "…" }
  ]
}
```

**`in_flight`** — `percent` is the pipeline's own count of finished units. The
page draws the bar and never estimates one; a missing percentage draws no bar at
all rather than an empty one.

**Where the number comes from — added 2026-08-18, when the gap was closed.**
For audiobooks it is `transcribed span ÷ container duration`, published by
`audiobook_catalog/scripts/transcribe_audiobook.py` into
`estate-training-data/work/transcribe_progress.json` and read from there:

| Field | Meaning |
|---|---|
| `source_m4b`, `title` | which book |
| `audio_seconds_done` / `audio_hours_done` | the END TIMESTAMP of the last segment the model handled — how much of the BOOK is done, not how long the run has lasted |
| `container_duration_s` | ffprobe's reading of the m4b |
| `percent` | the ratio above, or **`null`** when the duration is unknown |
| `started_at` | when the run began — hours old on a 20-hour book, legitimately |
| `updated_at` | when this measurement was taken; the **only** clock staleness is judged on |

⚠️ **THE TEE LIVES IN THE TRANSCRIBER, NOT IN THE NIGHTLY, AND THAT CHOICE IS
THE FEATURE.** `transcribe_audiobook.py` is the one file *both* invocation paths
share: the nightly runs it as a subprocess, and a hand-run chain calls it
directly with `--m4b` and writes no nightly log line at all. Putting the tee in
`ingest_books.py` would have left every hand run invisible — and hand runs are
the ones somebody is watching. The progress file is therefore the only signal
that sees every transcription, and the pusher consults it **first**, with the
nightly log as the fallback.

⚠️ **IT IS A MEASUREMENT AND MUST STAY ONE.** It is the same ratio the
transcriber's own truncation gate uses to decide whether a finished transcript
is complete — span from the model's segment timestamps, duration from ffprobe.
An elapsed-versus-duration guess stays forbidden in this field: the page draws
its bar from it and promises never to estimate, and the two transcriptions timed
that day ran at very different realtime factors, so "~85×" is a range, not a
rate.

⚠️ **`percent: null` MUST NOT BECOME `0`.** The writer emits null deliberately
when it cannot compute the ratio. A reader that coerces — `Number(null)` is `0`,
which is finite and inside 0–100 — turns "could not compute" into a 0% bar
reading *"this book has not started"*. That was a real bug in the first draft of
the reader, **caught by a test rather than by review**, and it is why the check
is `typeof === 'number'`.

**Two absences the reader keeps apart, because both are normal:**

- **No file at all** — nothing is transcribing, *or* a book started less than
  ~90 seconds ago (ffmpeg, then the model load, then the first progress line).
  The row falls back to the log, names the book, and carries **no** `percent`.
- **A file older than the staleness cut-off** (10 minutes = ten missed
  heartbeats) — the run was killed before the transcriber's cleanup could delete
  it. Treated as absent. The transcriber deletes the file on *every* exit it
  survives; the cut-off is the second layer, for the run killed outright.

**`queue`** — accepted in **both** shapes: an array of `{lane, count}` rows or a
plain `{lane: count}` map. Six lines of tolerance in `normaliseQueue()` beats
discovering a shape mismatch on the day the pipeline ships, when the section
would look empty rather than wrong. Known lanes get friendly labels
(`audiobook-with-review`, `audiobook`, `epub`, `text-pdf`, `deferred-pdf`,
`needs-ocr`); **an unknown lane renders its own key verbatim** rather than being
dropped or relabelled "other" — a new lane is the arrival of a whole processing
route and must not vanish.

**Where the queue comes from on the server (2026-12-03).** The board container
reads `$ESTATE_OUTPUT_FILES` (default `/catalog/output_files`), where
audiobook_catalog's `app/tools/transcription_jobs.py` writes
`transcription_report.json` (one tick) and `transcription_jobs.json` (its memo)
every 15 minutes. Those become the `gpu-*` lanes; the key-by-key meaning is the
header of [`scripts/lib/transcription-queue.mjs`](../../scripts/lib/transcription-queue.mjs).
The nightly log's `queue:` line is used only when that report is absent or the
log line is newer. A missing list is `count: null`, an unreadable file is a row
saying so, and a report older than 2 hours gets a row saying when it was
written.

**`packs.as_of`** — the manifest's own clock, a third one. It may have been read
hours before the board was pushed; showing the counts under the push age alone
would silently promote a stale count to a fresh one.

**`failed`** — added 2026-08-18 with the owner-approved retry control, and it
is the only section on that page carrying an **`id`**. That is the whole reason
it exists as a list of rows rather than the number it used to be inside
`packs.note`: the Re-queue and Front-of-queue buttons write `book_id`s into
`ingestion_control/state`, so a row without an id is a button that cannot be
built. The id is the processor's own key (`audiobook_catalog`'s
`ingest_state.json`), not a slug this projection invented.

⚠️ **IT INCLUDES `status: "needs-ocr"`, AND THE PAGE MUST KEEP THE TWO APART.**
Those 25 scanned PDFs are not failures — they are a **named, un-built
capability** — but they are the other half of *"not in the knowledge base and
not getting there on their own"*, and omitting them leaves the page implying the
shelf simply lacks the book. So they are listed, tinted differently, and their
Re-queue button stays clickable while saying plainly that nothing will read them
until OCR exists. A control that was hidden would imply the book is unreachable
forever; one that was silently a no-op would waste an evening.

⚠️ **`reason` and `blocker` are separate fields on purpose.** `reason` is what
went wrong (the processor's verbatim sentence — never summarised, because it is
what tells somebody whether a retry is worth twenty GPU-minutes); `blocker` is a
capability that does not exist yet. Same shape on screen, different fixes.

⚠️ **`requeued_at` + `previous_reason` are the anti-loop pair.** They appear
only on a book the processor has already moved back to `pending` once. A second
failure with the *same* reason means retrying is not the fix, and without these
two fields that is invisible — the owner presses the button all night. The page
says so in the row.

⚠️ **An ABSENT `failed` key and an EMPTY one are different sentences**, and the
reader is required to keep them apart: absent means an older pusher that cannot
tell us either way, empty means genuinely nothing is broken. Rendering a clean
shelf over a stale pusher is the same false all-clear the event ring's §2
forbids.

⚠️ **NOTHING ON THAT PAGE OBSERVES THE OUTCOME.** The buttons write a request;
the home machine applies it at the top of its next run (every 30 minutes) and
clears the ids it acted on. The board itself is pushed every 15 minutes, so a
re-queued book keeps appearing here for up to a quarter of an hour. Both delays
are stated on screen — a control that claimed "retried" would be asserting
something no part of this system can see.

**`history.joined_at`** — ⚠️ **the date the pack became SERVABLE, not the date
the book was transcribed**, and the page never derives one from the other. This
is the owner's own label ("when it became part of GABI's knowledge base"). A row
with no readable `joined_at` says *"In the knowledge base — the push carried no
join date"*: it does not fall back to a timestamp that means something else, and
it is not dropped.

## 7. Refusals — what the Worker says and why

| Cause | Status | What it means |
|---|---|---|
| secret unset on the Worker | **503** `conductor_token_unset` | ships dark; names the exact `wrangler secret put` |
| no/!Bearer header | **401** `unauthenticated` | |
| wrong bearer | **401** `bad_token` | constant-time compare, so a wrong guess leaks no prefix |
| empty body | **400** `empty_body` | |
| over 256 KB | **400** `board_too_large` | names the measured size and the limit |
| not JSON | **400** `invalid_json` | |
| array or bare value | **400** `not_an_object` | |
| table missing | **503** `agent_board_table_missing` | the Worker shipped ahead of its migration — a real, fixable state, and **the push was NOT stored** |

⚠️ **It refuses; it never strips.** A validator that silently drops what it does
not understand is how a pusher ends up believing it published something it did
not — the estate has that bug on record.

⚠️ **`exists: false` is a 200, not a 404.** "Nothing has been pushed yet" is an
ordinary state, and a 404 here would be indistinguishable from a mis-routed URL.

## 8. Pushing one

```bash
node scripts/push-agent-board.mjs .local/agent-board.json --by "conductor@home-pc"
node scripts/push-agent-board.mjs --check      # 401 from a script is CORRECT — the read door is requireDevops()

# the processing half — builds its own section, merges, and execs the above
node scripts/push-processing-board.mjs --by "conductor@home-pc"
node scripts/push-processing-board.mjs --dry-run --print   # build it, push nothing
```

⚠️ **Push `.local/agent-board.json`, not an ad-hoc file** — see §9. A push from
anywhere else deletes whatever section you did not write.

⚠️ **This pushes what is on disk**, exactly like a directory deploy — write the
file, *then* push it. The script strips a leading BOM from the board file
(PowerShell's `Out-File` writes one and `JSON.parse` rejects it with what looks
like a syntax error in a perfect file). It never prints the token and has no
`--token` flag on purpose.

## 9. TWO PUSHERS, ONE ROW — read this before writing a third

⚠️ **The board is ONE last-write-wins row holding ONE JSON object, so a push
that carries only your section DELETES everyone else's.** There is no partial
update and there must not be one: the POST stores the bytes whole. A
`processing` pusher that sent `{"processing": {…}}` would blank /status/agents
four times an hour, and the page would render that correctly and honestly as
"nothing has been pushed" — a true sentence about a board somebody destroyed.

**The fix is a shared draft on disk, not a smarter Worker:**

| | |
|---|---|
| **Canonical board file** | `.local/agent-board.json` — **gitignored**, this repo is public |
| **Rule** | every pusher READ-MODIFY-WRITES it and pushes it **whole** — ⚠️ except that the Worker protects `project_*` sections (§11) and the three home sections (below) |
| **Who owns what** | conductor → `agents`, `events`, `usage` · home pipeline → `processing`, `storage`, `logs` |

**The home sections — `processing`, `storage`, `logs` (2026-12-01,
`carryHomeSections()`).** A container on a server will write them while project
cards still come from the PC, whose draft holds an OLD copy of the three. On a
push that **declares at least one section** in `X-Estate-Sections`:

| The home section is | Stored result |
|---|---|
| declared, in the body | the body's copy |
| declared, **absent** from the body | removed |
| **undeclared**, already stored | the **stored** copy, whatever the body says; its stamp does not move |
| undeclared, only in the body | **dropped** (since 2026-12-03) — never stamped |

The last row used to take the body's copy, and the content-diff stamp then
called it fresh because it was new: a section gone from the row could come back
from an old draft looking just measured. Now only a push that DECLARES a home
section can put it back. A stored board that cannot be parsed counts as nothing
stored.

A push that declares **nothing** is whole-board last-write-wins for the three,
as before. All three home pushers declare their own section
(`push-processing-board.mjs` since 2026-12-03; it declared nothing until then).
The POST's answer lists `home_sections_carried` and `home_sections_dropped`. ⚠️ `agents`, `events` and `usage` are NOT
protected: a pusher without the conductor's draft (the container included)
deletes them whether or not it declares its section.

⚠️ **You cannot recover a section you did not write.** The read door is
`requireDevops()`, so no script can fetch the live board back to merge against —
the only machine-readable copy is the draft file. If /status/agents goes blank
after a processing push, the cause is a conductor push that bypassed the draft,
and the fix is to write it there. (Bootstrapping is possible but manual: read
the row with `npx wrangler d1 execute estate_auth --remote --command "SELECT
board FROM agent_board WHERE id = 1"` and seed the file from it — which is
exactly how this pusher's first push preserved the two agents already on the
board.)

⚠️ **THE KNOWN WRINKLE — CLOSED 2026-08-18 by migration 0013.** It was real,
and the shape is worth keeping because the fix is the interesting part: a
processing push restamped `pushed_at` for the WHOLE board, so /status/agents'
freshness strip read fresh while its agent rows could be hours stale. The board
is one last-write-wins row and both pushers write it whole, so a board-wide
stamp could only ever mean "somebody pushed".

**What happens now, and why it needed no pusher change at all:**

| | |
|---|---|
| **Stored** | `agent_board.section_pushed_at` — a JSON map `{section: ISO}`, migration 0013 (`ALTER TABLE … ADD COLUMN`, purely additive) |
| **Stamped by** | the **Worker**, from **its own clock**, in the same write as the board |
| **A section moves when** | its CONTENT changed since the stored board — *or* the pusher named it in `X-Estate-Sections` |
| **Read by** | `GET` answers `section_pushed_at`; `status/lib/board.js`'s `sectionFreshness()` takes the OLDEST of the sections a page owns |
| **Pages** | /status/agents measures `agents`+`events`+`usage`; /status/processing measures `processing` |

⚠️ **THE SERVER STAYS THE SINGLE CLOCK, and that decided the design.** §2
already forbids trusting a pusher's timestamp for a displayed age. The
alternative — each pusher stamping its own section inside the blob — would have
put the estate's freshness display back on clocks nobody controls AND required
both pushers changed in lockstep. Content-diffing on the server needed neither,
which is why `push-agent-board.mjs` and `push-processing-board.mjs` are
untouched by this change.

⚠️ **THE HONEST COST OF THE DEFAULT, stated rather than hidden (again).** A
section re-pushed **byte-identical** by a pusher that does not declare it keeps
its earlier stamp, so the strip can read older than the last push. That is the
safe direction and it is deliberate: *"this has not changed since 09:12"* is
true, whereas the bug being fixed said "fresh" about data nobody had refreshed.
A freshness surface may err toward saying stale; it may never err toward saying
fresh. `X-Estate-Sections: agents,events,usage` is the seam for a pusher that
wants the sharper answer — adopting it later needs **no further migration**.
Comparison is key-order-independent, so a pusher that reserialises the same data
does not falsely restamp it.

⚠️ **A board with no stamps is a STATE, not a zero.** Rows written before
0013 answer `section_pushed_at: {}`, and the pages fall back to the board-wide
age **and say so in words** rather than passing it off as a section's own. The
Worker also tolerates the column being absent on both read and write, so a
deploy landing a minute ahead of its migration degrades instead of 502-ing the
read door — which is not permission to skip migrate-then-deploy.

⚠️ **Trimming stays the pusher's job and the cap is closer than it looks.**
Measured 2026-08-18: 158 history rows pushed as **44,393 bytes** — ~280 bytes a
row, indented — against a 256 KB limit, with a queue of 1,064 more books behind
it. `MAX_HISTORY` is 500 (~140 KB). Raising it much past 800 needs the draft
written compact first, or the push starts answering `board_too_large` on a night
that ingested well.

## 10. NOTIFICATION PREFERENCES ARE NOT ON THIS BOARD — read this before adding them

Owner ask, 2026-08-18 (item 7): which event classes are worth a buzz on his
phone. The obvious home was a `prefs` section here. **It is not, and the reason
generalises to anything else that flows the other way.**

| | |
|---|---|
| **Where** | `estate_prefs` table (migration 0014, additive), key `notify` |
| **Read** | `GET /api/estate/ops/notify-prefs` — `requireDevops()` **OR the conductor bearer** |
| **Write** | `POST` same path — `requireDevops()` **only, never the conductor**. ⚠️ POST not PUT: `adminCors()` allows `GET,POST,OPTIONS`, so a PUT passes the mount and still fails the browser preflight while answering `curl` |
| **Classes** | served by the Worker (`NOTIFY_CLASSES`), not hard-coded in the page |
| **Renders on** | [/status/agents](https://heygabi.ai/status/agents/) — the one control on that page |

⚠️ **THE BOARD FLOWS ONE WAY: machines push, people read.** A preference flows
the other way. Storing one here would mean either the browser holding the
conductor's push token — a machine credential that must never reach a page — or
the next 15-minute push silently overwriting whatever the owner just toggled,
because the board is one last-write-wins blob. Both are worse than a table.

⚠️ **THE READ DOOR ADMITS A MACHINE, AND THAT IS THE FIX FOR A MISTAKE THIS
BOARD ALREADY MADE.** §9 has to warn that "you cannot recover a section you did
not write" precisely because the board's read door is `requireDevops()` only, so
no script can read it back. **A preference nothing can READ is a preference
nothing can OBEY.** The prefs GET therefore accepts the conductor's existing
bearer rather than minting a second credential; what leaks if that token leaks is
the names of four toggles and whether they are on.

⚠️ **THE WRITE DOOR IS NEVER THE MACHINE'S.** A machine must not be able to
quietly switch off the alert that would have said it was misbehaving. Verified
live 2026-08-18: `POST` with a valid conductor bearer answers **401**.

⚠️ **Defaults are asymmetric on purpose** — `red` ON, everything else OFF. A
phone that buzzes for every routine success is a phone that gets silenced, and a
silenced phone misses the red one too. The page distinguishes *"nobody has chosen
yet, these are the defaults"* from *"he chose these"*, because a default
presented as a decision is a decision nobody made.

## 11. `project_<slug>` — one card per project (added 2026-09-27)

Owner ask 2026-09-26 (verbatim in `docs/TODO.md`'s estate-wide agent board
section): *"port in all agents from all our projects … might be nice to see live
progress in the site"*. Every project in the estate pushes its OWN top-level
section; /status/agents draws one card group per section with four panels.

| | |
|---|---|
| **Key** | `project_<slug>`, slug `[a-z0-9-]{1,40}` — e.g. `project_black-bloc`. Enforced by the Worker (`PROJECT_SECTION_RE`) AND the wrapper (`scripts/lib/project-board.mjs` `SLUG_RE`) — ⚠️ change both together |
| **Pusher** | [`scripts/push-project-board.mjs`](../../scripts/push-project-board.mjs) `<slug> <section.json>` — how to call it from another repo: [`access/agent-board.md`](../access/agent-board.md) § Using it from another repo |
| **Renderer** | `sites/heygabi-home/public/status/lib/project-cards.js`, pinned by `scripts/test/project-cards.test.mjs` |

```json
"project_black-bloc": {
  "name": "Black Bloc", "repo": "black_bot_baf", "phase": "v178 live",
  "updated_at": "…", "usage_stamp": "session 41% / weekly 12% / Fable 9% · Sun 14:05 Phoenix",
  "agents":       [ { "name": "…", "state": "running", "model": "opus", "task": "…",
                      "started_at": "…", "tokens": 182000, "link": "https://…" } ],
  "stuck":        [ { "what": "…", "since": "…", "why": "…" } ],
  "questions":    [ { "text": "…", "asked_at": "…", "default": "Sonnet" | null,
                      "needs_owner": true, "kind": "reversible" | "public" | "access" | "money" } ],
  "deliverables": [ { "what": "…", "url": "https://…", "at": "…" } ]
}
```

**Every field is optional and read defensively; unknown fields are ignored.**
`agents[]` uses exactly §3's row (same dots, same model badge — the conductor's
"Running now" rows and every project's Progress panel are drawn by one function,
`agentRow()`), plus an optional `link`.

| Panel | From | Silences, each its own sentence |
|---|---|---|
| **Progress** | `agents` | key absent → *"The last push did not list agents."* · `[]` → *"Nothing running — the last push listed no agents."* |
| **Stuck** | `stuck` | absent → *"did not say whether anything is stuck"* · `[]` → *"Nothing stuck."* |
| **Needs you** | `questions` | absent → *"did not list questions"* · `[]` → *"Nothing waiting on you."* |
| **Latest** | `deliverables`, **newest first by `at`**, 5 shown, the rest folded | absent → *"did not list deliverables"* · `[]` → *"Nothing delivered yet."* |

A section that is not an object says so in its card; a list field that is not
a list says so in its panel; a board with no `project_*` key says *"No project
has pushed a card yet"*. None is ever a blank.

⚠️ **A DEFAULT IS SHOWN ONLY FOR `kind: "reversible"`.** The owner's rule:
defaults are allowed only for choices that can be undone. `public`, `access` and
`money` render *"Waiting on you — no default"* **whatever `default` says**, and
so does a question with **no or an unknown `kind`** — an unmarked question is
not known to be reversible, and the safe error is "waiting on you". A default
that was sent but suppressed is SAID to have been suppressed. The page lists
questions; it does not replace asking — questions still go to the owner as push
notifications, one at a time.

⚠️ **"updated N ago" is per project, and names its clock.** It is the Worker's
`section_pushed_at["project_<slug>"]` (the wrapper declares the section, so
every push restamps it). Only when that stamp is missing does it fall back to
the push's own `updated_at`, and then the line says *"by the project's own
clock; the board has no stamp for it"*. Neither → *"update time unknown"*. The
freshness strip at the top does NOT measure project sections.

Links (`agents[].link`, `deliverables[].url`) are drawn only for `http(s)://`
URLs; everything is `textContent`.

### The merge — why many projects can share one row

§9's rule was *every pusher writes the board whole from the shared draft*. With
a dozen projects pushing from their own sessions, that would let the processing
pusher (every 15 minutes) roll every project card back to whatever the draft
last saw. So the **Worker** now protects project sections
(`carryProjectSections()` in `apps/auth-worker/src/agent-board.ts`):

| In the push | Stored result |
|---|---|
| `project_x` **declared** in `X-Estate-Sections`, present in the body | the body's copy — the update |
| `project_x` declared, **absent** from the body | removed — the one way to retire a project |
| `project_x` **undeclared**, already stored | the **stored** copy, whatever the body says |
| `project_x` undeclared, only in the body | the body's copy (a draft healing a lost race) |
| any non-project key | not this rule: §9 — whole-board last-write-wins, except the three home sections |

Carried sections keep their stamps (content unchanged), so a processing push
never makes a project look fresh. The POST's answer lists
`project_sections_carried`. Pinned end to end through the route in
`apps/auth-worker/test/agent-board.test.ts` (two projects push, both survive; a
third push of one replaces only that one, even when its body carries a stale
copy of the other).

⚠️ **Honest limits, not fixed:** the Worker's read-then-write is not a
transaction, so two pushes landing in the same few milliseconds can still lose
one project's update until that project pushes again (the draft copy usually
heals it via row 4). And the wrapper still writes the shared draft, so every
§9 rule about that file stands.

## Model guidance (read me if you are Kiro)

> Kiro: stay on AUTO - it saves the owner credits. When a task below
> names a model, honor that name; the naming exists so AUTO stays cheap
> and safe. Labels (verified against Kiro pricing: Auto = 1.0x credits,
> pinned Sonnet = 1.3x, pinned Opus = 2.2x): "Kiro Claude Sonnet 5" =
> STAY ON AUTO, do not pin (standard build). "Kiro Claude Opus 4.8" =
> actually pin Opus - the 2.2x is worth it (design judgment or
> trust-critical). "Codex (GPT-5.3-Codex)" = tell the owner; he runs
> Codex himself.

- Adding a new SECTION to the board (a pusher writes it, a page renders
  it): **Kiro Claude Sonnet 5** - §9 and §2 spec the whole contract, the
  draft-merge is a shared module, and per-section stamping is automatic.
- Writing a new PUSHER: **Kiro Claude Sonnet 5** - use
  `scripts/lib/board-draft.mjs`; ⚠️ never hand-roll the read-modify-write,
  because a push carrying only your section DELETES everyone else's and
  the read door is `requireDevops()` so nothing can fetch them back.
- ⚠️ **Changing the stamping rule in `stampSections()`, or what the
  freshness strip measures: Kiro Claude Opus 4.8.** This is the code that
  decides whether a stale picture can look fresh - the exact bug §9
  shipped with and §0013 fixed. It is trust-critical: getting it wrong
  restores a lie that renders as a working page.
- Anything touching `notify-prefs` doors or defaults (§10): **Kiro Claude
  Opus 4.8** - the write door being closed to machines is a security
  property, and the defaults decide what wakes a person at night.
- Widening who may READ the board, or putting the push token anywhere
  new: **Codex (GPT-5.3-Codex)** - tell the owner. Same rule as the event
  ring: credentials and read-access are confirm-first, never AUTO.

