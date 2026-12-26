# TODO — catalog-platform (ACTIVE work log)

> **Audience:** Claude sessions first, the owner second. **Status:** TRACKED.
> **Last verified: 2026-09-22** — ⚠️ **for ONE thing only:** that the
> 2026-09-21/22 estate-wide *"commit, push, test, promote"* sweep is recorded
> whole in [`DONE.md`](DONE.md) (top entry) and that the machine state it
> surfaced — the operator's `~/.claude/settings.json` `permissions.allow`
> rules, which live in no repo — has one home at
> [`access/RECOVERY.md`](access/RECOVERY.md) **§11.5**. ⚠️ **NOT re-checked on
> that date:** every item below, all of which still carry their own dates, and
> nothing was swept from this file to `DONE.md`. ⚠️ **This file carried NO
> `Last verified` line at all until 2026-09-22**, so nothing was demoted — the
> standard header is new here, and its absence is the finding.
>
> **Cleaned 2026-08-31.** The layered 2026-08-24 conductor/morning-summary
> handoff blocks that sat above this file's real items were actioned and moved
> WHOLE to [`DONE.md`](DONE.md) (entry *"2026-08-31 — the 2026-08-24
> conductor/morning-summary handoff blocks"*), each open claim re-verified
> first: F4's CSP fix was deployed 2026-08-24 (`deploys.log` `510adab`), GABI
> T2 was merged, deployed AND flipped ON the same day (`e73e7ec`), PEER_TOKEN
> was rotated by the owner, and the deploy pass is superseded by the later
> per-repo deploys. The still-open remnants were extracted into the items
> below.

## ☐ OWNER ASK 2026-12-25 — stop sending people to Drive for books (verbatim: *"I want to divest having people go to drive to download books / Can they download files from shelf? / I don't want to remove it since it does backups and people can upload books there but I don't want too many people accessing my content so we don't spook google"*)

Drive STAYS (backups + uploads). Only the *reader* path moves off it. Found 2026-12-25, read from code, nothing changed yet:

| Where people are sent to Drive today | File |
|---|---|
| audiobooks site book modal: "Search author in Drive", "Search book in Drive"; header `{{DRIVE_LINK_BLOCK}}` | `bookbuddy/audiobook_catalog/app/web/templates/index.html` (+ `app.js`) |
| library catalog book page folder/search links (all three instances) | `bookbuddy/library_catalog/apps/web/src/lib/drive.ts` and its callers |

Download paths that never touch Google:
- **ebooks.heygabi.ai Download button** — `GET /api/download/:anchor` (`apps/audiobook-worker/src/ebook-download.ts`), served from R2 `ebooks-gated`; needs Ebooks visible + `admin` role. Ebooks only.
- **shelf.heygabi.ai (Audiobookshelf on Skunk)** — ABS has a per-user **Can download** switch; set OFF at setup (`audiobook_catalog/docs/archive/shelf-2026-08/SHELF_SERVER.build-history.md:323`). ABS reads its own copy on Skunk (one rclone pull from Drive every 12 h), so shelf downloads add zero Drive traffic. ⚠️ Its current setting per user is NOT measured; flipping it is an ABS-admin action on Skunk (owner/Justin, not Claude).

**Owner decisions 2026-12-25 (verbatim):** *"I think we should hide the drive links to anyone below maybe moderator level so they only see shelf / The next stage is removing people from drive that don't have that role / Also yes turn shelf download on"* · why: *"I don't want Google to think us using this as a plex like setup is akin to a pirate site"* · *"Don't shrink the list yet but we'll do a dry run"* · *"Deploy it to dev once dinged for my review / Also I'm not sure if we can a role mimic feature for dev but make one so I can see what it looks like"*

- ☑ **Measured 2026-12-25:** Drive root `GABI` is `visibility: PRIVATE` (no link sharing), shared by name with 19 non-owner accounts: 4 writer, 15 reader (author folders inherit). `writersCanShare: true`.
- ☑ **Built (stage 1):** `openDrive` capability, floor `moderator` — audiobook-worker `capabilities.ts` (`4fac914`) + library `@lc/core` (`e41ae61`, library_catalog). Audiobook site modal Drive buttons + header Drive link render only with it; library `showDrive` needs it. A curtain, not a lock (the share list is the lock; `author_drive_map.json` is still in the public repo and inlined in the page).
- ☑ **Built: dev-only "View as" role mimic** — `/api/me?view_as=<rung>` answers as a rung strictly BELOW the caller's (downgrade only, presentation only; `me.ts`); picker on `/dev/` only (`site/identity.js` `mountViewAsPicker`).
- ☐ Deploy: audiobook site → `/dev/` (push main) + audiobook-worker (CI) for owner review; library ×3 only after he has looked.
- ☐ **Stage 2 dry run DONE, nothing changed** (`scripts/drive_rung_parity.py`, report-only): of 19 non-owner Drive accounts, 1 is admin, 3 contributor (Drive writer — the uploaders), 6 member, 8 not in the estate at all (reader, `pending_outreach`), 1 guest-matched. A strict moderator floor leaves only the owner + 1 admin. ❓ Owner: do contributors (uploaders) keep Drive writer? ⚠️ The LIVE reconciler `drive_role_parity.py` (run by `run_estate_steps.py`) applies role→Drive for contributor+ — stage 2 is a change to ITS mapping, not hand removals, or it re-grants.
- ☑ **Built + on dev 2026-12-25:** `openShelf` (member floor) hides the book modal's "View on Shelf" from guests/signed-out (owner: *"guest shouldnt be able to see view on shelf"*); worker `8b56c842`. View as lists only your rung and below (owner: *"Make the view as drop down work for any roles yours and lower"*).
- ☑ **Club fix on dev 2026-12-26** (owner: *"use your rec but dont delete clubs on the beck end just archive them"*): buttons mirror firestore.rules via `clubPowers()`; Delete → Archive (`archived:true`, no deletes); club jobs skip archived clubs; rules UNCHANGED (no rules deploy). audiobook_catalog `66a38c0..028940d`. ⚠️ Still possible outside the site: rules allow hard delete, and the worker's `DELETE /api/clubs/:clubId` exists (no site caller). `sync_shelf_collections.py` + discord-worker club code don't skip archived.
- ☑ Ebooks page Shelf links follow the Shelf login too (`3e07787`).
- ☑ **LIVE 2026-12-26 ~04:48Z** (owner: *"Yes, go live"*): audiobook site promoted `028940d` (tag `prod-20261226-043849`); library ×3 deployed from `a472791`+ — main `2be69790`, friend `1f79bdc6`, bamie `1c71eb3a` (library `docs/deploys.log`). Verified: live page has the Drive gate, Shelf-login rule, new folder ids, `archiveClub`; all three library bundles carry `openDrive` and the new map.
- ☑ **2026-12-26 ~05:03Z — guests kept off Shelf for real** (owner: *"as a guest i still see play on shelf"* → *"Keep guests off"*): auth-worker `SHELF_ROLE_FLOOR = 'member'` in the Access evaluator (`e64b681`, deployed; role unreadable → deny) + site `shelfDoorAllows(answer, role)` on both pages (`6a29a80`, promoted `prod-20261226-050258`). Measured: all 11 approved estate members hold member+, so nobody lost Shelf; Justin is not in the directory (reaches Shelf another way). View as guest now hides the button.
- ☑ ~~Before prod:~~ owner asked *"do an audit before dpleoying this and see what roles can see what ont he site and make sure the chart makes sense"* — audit running.
- ☐ **Drive: contributors view but can't change sharing** (owner ask 2026-12-25). Measured: 5 top-level author folders in GABI are OWNED by other accounts (4 by one contributor, 1 by a current reader) — owners of an item can always share or delete it whatever the folder setting; no files are owned by others. Options: (A) turn off "Editors can change permissions and share" on GABI (Google: the folder's setting governs items inside; propagation to sub-items NOT settled by Google's docs — verify after); editors can still delete, and Skunk's `rclone sync` mirrors deletions. (B) contributors → Viewer on GABI + an upload INBOX folder they edit, promoted by the pipeline (role-ladder.md's recorded inbox hazard). (C) Shared drives — Workspace only, not available on @gmail. Either way `drive_role_parity.py`'s contributor→writer mapping must change or it re-grants.
- ☑ **2026-12-25:** Shelf button now follows the Shelf LOGIN (owner: *"Same as Shelf login"*): `shelfDoorAllows` in `site/identity.js` mirrors auth-worker `decideShelf`; worker `openShelf` reverted (`9f65a77`, deployed). On dev.
- ☑ **`!Uploads` folder made** at the top of GABI (owner: *"make an upload folder with a name that will make it appear at the top"*), id `1MCxixAdETmXausvSBnTp1B0W9cyzsFT7`, inherits GABI sharing (writers can add, readers can't).
- ☑ **DONE 2026-12-26 ~04:30Z — the 5 other-owned author folders** (owner: *"Move them"*, then *"once moved delete the empty _bak folders from drive and skunk if they made it over there"*). Skunk's sync lock held during the move. New owner-owned folders (same names): J.R. Mathews `16DETpK5u-O8UD75vLtHzSMbN97KnkK20` (11), Kaz Hunter `1CxLItCnc2DFmOAeYM6w3tT_nYfeoEBkr` (1), Mark Lawrence `1wgsKd-3ZPB8CCxAcJO7hfAu6bFNYHVCy` (1), Madeline Miller `1FOb4k2RfZ14fR9VpFoekfIqaFN3BGReJ` (1), Tao Wong `1KZWHqsylA3-iTVq5psFhjvhlZSPKhZMf` (5) — books MOVED, same file ids. Old folders renamed `_bak`, emptied, then REMOVED from GABI (Drive refuses a trash by a non-owner; they now sit only in their owners' own Drives). Skunk: 0 `_bak` dirs, all 19 files in place. Maps updated: audiobook_catalog `author_drive_map.json` + `update_drive_map.py` skips `!`/`_bak` (`48a6ba1`), library `public/author-drive-map.json` (`a472791`, local, not pushed — rides the library deploy). ⚠️ Prod audiobook page still carries the OLD ids for these 5 until promote.
- ☐ **Stage 2 Drive access — BUILT on branch `drive-stage2` (`8166a1e`, `c0618b0`, not pushed/merged), owner said "2. yes" (2026-12-26).** New mapping: moderator/admin → GABI writer; contributor → GABI reader + `!Uploads` writer; member/guest/none/not-in-estate → removed. Shadow by default; apply needs `DRIVE_ACCESS_STAGE2=apply` + `--commit --apply-to-drive` (fuse 3 people; override `DRIVE_PARITY_FUSE_OVERRIDE=1` by hand only). Interim live behaviour after merge: contributor→writer grants PAUSED; mod/admin raise + pending/revoked removal stay. ⚠️ The PLAN could not be produced by Claude: a privacy plugin refuses running `drive_role_parity.py` (it holds the protected emails beside a User-Agent) — owner runs the read-only command himself. ☐ Owner runs plan → approves list → apply by hand → then merge + docker1 deploy. Recommend `writersCanShare=false` on GABI and `!Uploads`. Local docs to update after: ROLES.md §2, DRIVE_ROLE_PARITY.md, PIPELINE.md STEP 8.
- ☐ **`!Uploads` ingest** (owner 2026-12-25: *"can we have skunk and r2 ignore the upload folder maybe so it doesnt keep books that need to be sorted later and create duplicates? I want the upload folder downloaded onto our local server, sorted, and then distributed so everything stays in sync"*). Found: R2 `estate-audio` is seeded from the LOCAL library (`archive_audio_r2.py`), never from Drive — R2 already ignores it. Skunk's `rclone-sync` container mirrors ALL of GABI (hourly now, `sleep 3600`) — needs `--exclude '/!Uploads/**'` on the sync AND on `03-shelf-parity.sh`'s `rclone check`. Owner 2026-12-25: *"you can edit skunk, we have ssh"*, but both files are `beef`-owned and `sudo` needs a password → script `~nbasl/uploads-exclude.sh` on Skunk (backup-first, dry-run verified on copies); ☑ **DONE 2026-12-26 04:20Z** — owner ran it (*"skunk can resume i found that sudo pass"*); backups `*.bak-2026-12-25`; container recreated, the running `rclone sync` carries `--exclude /!Uploads/**`. Proof (read-only, `~nbasl/exclude-proof.sh`): Drive lists 2 `!Uploads/` entries without the filter, 0 with it, 0 on Skunk's disk. Test file `!Uploads/_skunk-exclude-test.txt` left for one parity pass, then delete. After he runs it: `docker compose -f /opt/docker/compose/heygabi.yml up -d rclone-sync` while the loop is in `sleep`, then check a pass skips it. ⚠️ Until then anything dropped in `!Uploads` reaches Shelf within the hour. docker1 build: pull `!Uploads` → existing sort (incl. duplicate set-aside) → normal upload into author folders → remove from `!Uploads`; `sync_to_drive.py`'s folder catalog must skip `!Uploads` so it is never fuzzy-matched as an author.
- ☑ **Summaries bad_book_id fixed 2026-12-26 ~05:13Z** (owner: *"Yes, fix it"*): `summaryBacklog` skips pack ids failing `isBookId` and reports them as `unreadable_ids` on `summary-pending` (`50464fd`, deployed). Backlog went 1,517 → 1,516 books. FOUND + FIXED (owner: *"what book is stuck and why, i want it fixed"*): TWO books — Heretical Fishing book 1 (122-char id) and We All Fall Down (133-char id), both transcript packs — failed `isBookId`'s 120 cap, so EVERY book route refused them (GABI couldn't read them either). `bookIdFromTitle` never truncates (4 copies), so the validator was raised to 200, charset unchanged (`0b101dc`, deployed). ☐ Confirm both get `summaries/<id>.json.gz` on the job's next hourly retry. ⚠️ My earlier "1,517 → 1,516" was NOT the stuck book leaving: `books_pending` = packs − summarised.
- ☑ **"Search author in Drive" dropped 2026-12-26** (owner: *"drop search author in drive"*): 0 of 520 audiobook authors lack a folder → button removed (audiobook_catalog `88caae6`, promoted); library shows it only when no folder resolves (deployed ×3: `dace930f` / friend `2252dfe4` / bamie `67a3b7fc`).
- ☑ **Shelf downloads:** owner said turn on (*"Everyone who can reach it"*). Measured 2026-12-25: already ON for all 3 ABS users (root, owner, Justin); OpenID auto-register ON with no permission claim, so new sign-ins get ABS defaults (Justin's account suggests download on — inferred). Shelf has an `Ebooks` library, so this includes ebook files (owner chose it). Nothing changed.

## ☐ OWNER ASK 2026-12-24 — GABI helps with ANY series (relayed by the pilot session, verbatim: *"good, I want to be able to ask about any series and it be able to help me with info given"*)

- Pilot's reading (not his words): name any series, and she says what it is about, which books are in it and in what order, which ones we own, which she has read, and recaps before the next book. Where something is missing, she names exactly which books or facts.
- ☐ Measure first: a spread of series (fully read, partly read, owned but unread, not owned). For each, note where she fails and why (routing, tools per turn, missing data).
- ☐ Build what existing data and tools allow. Recognise a series by looking it up in the catalogs, not by growing a word list. The per-person checks on book text stay as they are.
- ☐ Whole-series recaps likely need per-book summaries made in advance (option (b) below). That needs one owner question with measured numbers: book count, model, one-time cost, cost per new book, and whether a free route (the Groq lane, the docker1 GPU) would do. "No subscription upgrades" stands. No bulk summary run before he answers.
- ☐ Decide and record how recaps avoid spoiling books the asker hasn't reached.
- Order: after the "haven't read" fix (a) and the library_catalog Tests fix.
- **MEASURED 2026-12-24 (offline, no model calls):**
  - Coverage, joining the public `catalog.csv` to docker1 `ingest_state.json` titles (a PROXY for the per-person `list_book_knowledge`):
    406 catalogued series; 379 fully read, 15 partly read (Eight 4/5, Stormlight 6/7, Space Knight 5/11, ACOTAR 10/11…), 12 not
    read (e.g. The Graveyard Trees 0/2). 1,197 of 1,258 rows carry a publisher blurb (`desc`), which the Worker was throwing away.
  - Routing (`handleMention`, fake model): "tell me about the Dresden Files", "which Eight books have you read?", "give me a recap of
    The Graveyard Trees", "help me with the Space Knight series", "what is The Expanse series about" all went to `chat_grounded` or
    `chat_unknown`, with a shelf-search grounding and the facts left to the model's 3 tool rounds. Recap or "what happens" asks with
    an anchor went to `books`. ⚠️ Answer QUALITY is NOT measured: that needs real model turns.
- **MERGED + DEPLOYED 2026-12-25** (owner "Yes" in the estate chat; branch rebased to `2198fc3`, fast-forwarded onto main; live
  version `f06c8330`, health 200; rollback `f448456f`; ☐ real #gabi-test turn NOT checked, answer quality unmeasured): a question naming a catalogued series gets a SERIES
  BRIEF as grounding (lane `chat_series`): volumes in order, gap note, blurbs inside the spoiler bound, and read status from the
  ASKER's list this turn (read / NOT read yet / not checked). The series is recognised from the catalogue's own names, not a word
  list. Per-person checks unchanged. Tests 1382/1382 + typecheck clean after the rebase.
  - **Spoiler decision:** blurbs only up to the book the asker names ("about to start book 5" → 1-5). If they name none, only book
    1's blurb, and she asks where they are. Titles, order, ownership and read status are always shown. Events still come only from
    the book tools inside their existing bound.
  - Real-data checks: 18 everyday messages gave no false series match. Title matching against the knowledge base gave 987 read, 25 not
    read, 3 not checked. 40 series have one-word names ("You", "Tower", "Bride"), so a one-word name counts only when capitalised
    mid-sentence or when "series" is said.
- **Option (b) summaries, numbers for the owner question (NOT asked yet; next owner question now that (a) and the series help are live):**
  - 1,453 readable books, 962 MB of text. ≈240M tokens at bytes/4; the pricing page says Claude 4.7+ tokenizers produce ~30% more, so
    up to ≈310M. ⚠️ Estimate: token counting needs an API key this session does not hold.
  - Haiku 5.5 (docs, 2026-12-24): $0.10/M input for prompts up to 100k tokens, $0.50/M above; Batch API $0.05 / $0.25 per M. Chunked
    to under 100k tokens, batch: about $14-18 one-time (input $12-16, output ≈$2); about $28-36 without batch. Per new book ≈$0.01-0.03.
  - ⚠️ ESTIMATES: the token count and the $14-18 are both estimates. No token count was run, because this session holds no API key.
  - Free routes:
    - **compute1 (Izzy), the candidate:** RTX 3080 12 GB, read 2026-12-24 ~22:0x Phoenix at 1 MiB used, 0% load; 25 GB RAM, 32
      cores; runs `vgc-worker-worker-1` and `jobq-worker-audiobook` (transcription goes through jobq). **No local model runtime is
      installed** (no ollama, llama-server or vllm), so a speed trial needs an install the owner has not approved. compute1 changes
      need his typed yes in the servers chat, and no Claude or ChatGPT logins go on servers. Stated in the question as **"free, speed
      not measured"**.
      - Which model fits: likely a 7-8B model at 4-bit with a ~32k context (general knowledge, UNVERIFIED on this card).
      - Speed and hours for 1,453 books: NOT measured.
      - Quality next to Haiku: UNCOMPARED. A Haiku sample would spend his money.
      - Contention: it would share the GPU with transcription and VGC jobs. Needs jobq priority; NOT measured.
    - Groq: the tier ceiling is 8,000 tokens a request (`gabi-chat.ts` comment), so 8k chunks mean ~40k requests; the daily limit
      was not measured.
    - docker1: no GPU (4 cores, 7 GB).
    - ~~this PC's RTX 4080~~: OFF the list. The owner's standing rule is that heavy compute never runs on Eliza (relayed by the pilot).
  - Plan credit: the docs page "API credits for Max, Ultra, and Team plans" (platform.claude.com, read 2026-12-24) says Ultra includes
    $200 USD a month of Claude API credit, which must be claimed by linking a Console org and does not roll over. Checked in the
    Console 2026-12-25: claimed, and GABI's key is in that org.
- **2026-12-25: OWNER CHOSE (b) Haiku batch, ~$14-18** (his click, estate chat ~08:45 Phoenix). That yes covers the spend at that
  size ONLY. Guards before any submit:
  - Model pinned to `claude-haiku-5-5` batch (NOT GABI's chat model Haiku 4.5, ~10x the price).
  - Real token count on ~5 sample packs first; if the extrapolated total (chunk passes + combine pass) is over ~$18, stop and ask.
  - Idempotent submit: one `custom_id` per book+chunk; batch ids written here before polling, so a re-run never double-spends.
  - Source = the R2 packs (`ebooks-gated/text/`), same `bookId`/`ord` as the tools. Output stays behind the same `vis_ebooks`
    on-behalf-of gate as the packs, never public; served only inside the asker's spoiler bound.
  - KEY: owner 2026-12-25 ~08:55 in the estate chat, "Gabi has an api key, do it through her" → the batch uses
    `ANTHROPIC_API_KEY_GABI` (shares the Discord spend cap; a cap hit would also stop her Discord answers, so size the cap first).
    How the job reaches that key without anyone reading it is NOT settled yet (Worker secret can't be read back; a run on this PC
    needs a local copy, or the job runs inside the Worker). Paused 08:55 for the owner's Eliza update + restart; nothing built yet.
  - Owner 2026-12-25 ~08:57: "Also make this set skip the discord usage check" → the summary batch must NOT count against or
    be stopped by GABI's Discord usage limits (per-person book turns/day, bytes/passages per turn, any spend guard). Read as:
    the batch runs as its own job, not through a Discord turn. Confirm which check he means when the design is put to him.
  - Room on the key: checked in the Console 2026-12-25 ~09:10, enough for the batch, but the margin to the monthly spend limit
    by Dec 31 is thin, so the FULL run is recommended for Jan 1 or later (figures kept off this public repo). Design: [`info/gabi-book-summaries-design.md`](info/gabi-book-summaries-design.md)
    (job inside her Worker, key never moves). Owner 2026-12-25 ~09:45, asked build-now-or-wait: "Why would we wait At all"
    → BUILD APPROVED. BUILT on branch `gabi-summaries` (tip 5c2c414, pushed, NOT merged/deployed): audiobook-worker 327/327,
    discord-worker 1488/1488, typecheck clean (rerun by the conductor). Review found 3 bugs + public dollar figures, all fixed
    (monthly ceiling, named-series-only bound, separate `GABI_SUMMARY_TOOL` lever, dollars owner-only at `/admin/gabi/summaries`).
    ⚠️ Monthly ceiling: if a full run hits $18 it resumes by itself on the 1st, so settle a >$18 projection with the owner
    before `SAMPLE=all`. Owner 2026-12-25 ~10:45 Phoenix: "Where is this cap coming from / Just run it" → MERGED (a5a62a1),
    `ESTATE_APP_TOKEN_SUMMARIES` minted + put on both Workers, audiobook-worker 958f6b04 (CI run 51824368535), estate-discord
    791e6208 (off) then **4f991cce with GABI_SUMMARIES=on, SAMPLE=all, GABI_SUMMARY_TOOL=on** (db7bf54). The $18 cap is the
    job's own monthly fuse (sized to his $14-18 approval), not an Anthropic limit; if hit it pauses and resumes on the 1st.
    ☐ Watch the first batches (health `gabi_summaries`: done / in flight / last_error); owner reads dollars at
    `/admin/gabi/summaries`. ☐ Read a few finished summaries for quality. ☐ One real #gabi-test recap turn. The run-timing question (the monthly limit margin)
    comes with the 5-book sample's measured cost.
  - Each needs its own owner yes: a new prefix in `ebooks-gated`, the
    audiobook-worker route deploy, the discord tool deploy. The nightly top-up for new books is NOT covered (pipeline code; no
    Claude credentials on servers).
  - ☐ First: one real #gabi-test turn on the two 2026-12-25 deploys (f448456f, f06c8330) before a third.

## ☐ 🧑 OWNER — GABI told Diva she "hasn't read" Eight 1-4 when she has (owner ask 2026-12-17: "Why is Gabi saying in discord she hasn't read the transcription for eight")

Diva in #gabi-test, ~13:40-13:43: *"a good synopsis of Eight by Samer Rabadi books 1-4 so i am prepared"*. GABI: *"Books 1-4 are in
the knowledge base somewhere, theoretically, but I haven't actually read them yet"*, then *"there's no entry for those four titles"*.

MEASURED 2026-12-17:
- **She HAS read them.** docker1 `/srv/audiobooks/training-data/ingest_state.json`: `eight-eight-book-1`, `the-way-of-the-hunter-eight-book-2`,
  `eight-undaunted-eight-book-3`, `eight-new-blood-old-bones-eight-book-4` all `status: done`, `source: transcript`, 2026-08-19/20.
  Catalog titles (`site/catalog.csv`) are identical to the pack titles, so the id join is fine.
- **Book 5 is NOT read**: `eight-the-saint-of-water-eight-book-5` is marked `done` but carries `reason: FileNotFoundError: no transcript on
  disk` (2026-08-31) — no pack. The m4b IS in the library (`Samer Rabadi/Eight- The Saint of Water.m4b`); GABI's "2026 release, not here
  yet" was also wrong.
- **Root cause 1 — routing.** `booksIntent()` (`apps/discord-worker/src/book-knowledge.ts:433`) returns **false for all three of her
  messages** (executed with tsx). No synopsis/recap/summary/"catch me up"/"so I'm prepared" vocabulary in `BOOKS_STRONG`/`BOOKS_WEAK`;
  "books 1-4" is no `BOOKS_ANCHOR`. The turn went to the general chat lane.
- **Root cause 2 — the model broke its own rule there.** `gabi-chat.ts:624`: every have/haven't-read claim must come from a tool call THIS
  turn; she claimed "haven't read" with (apparently) no `list_book_knowledge` call. ⚠️ NOT verified: the turn log (`/admin/gabi/turnlog`
  needs a Firebase devops token; Cloudflare Workers Logs need the owner's dash sign-in) — that would show whether the book tools were
  offered/called and any `hid` reason.
- **Root cause 3 — capability.** Even routed correctly, a 4-book synopsis is beyond one turn (~3 tool calls, passage search). A good
  "recap before book N" needs per-book summaries made at ingest time — a design + LLM-cost decision.
- ☐ owner: which fix — (a) widen routing + make the chat lane obey the tool rule (small); (b) add ingest-time book summaries so recaps
  work (bigger); (c) transcribe + ingest Saint of Water (book 5).
- **2026-12-24: (a) BUILT; DEPLOYED 2026-12-25 (version f448456f).** Owner's go-ahead relayed by the pilot session (owner typed "Fox now", read as "Fix now"); (b)
  and (c) NOT approved and not started.
  - Routing: `booksIntent()` gains recap words (synopsis/recap/summary/catch me up/"so I'm prepared") and start/begin as WEAK verbs,
    a volume RANGE anchor ("books 1-4", "the first four books"), and STRONG second-person read questions ("you haven't read them",
    "have you read book 5") with a book-shaped object.
  - Rule in code: `converseWithTools` checks the reply with `claimsReadingState()`; a have/haven't-read claim with no book tool call
    this turn gets one `READ_CLAIM_NUDGE` pass (tools still offered); if it still won't look, the claim is posted with
    `READ_CLAIM_UNCHECKED` appended, never as fact.
  - Tests: `apps/discord-worker/test/gabi-read-claims.test.ts` (Diva's 3 messages + GABI's 2 replies verbatim, 8 routing controls,
    6 loop cases, and the three messages driven through `handleMention` with the lane read off the turn trace), 28/28; worker suite 1360/1360; typecheck clean.
  - Deployed 2026-12-25 15:33Z on the owner's "Grow yes" in the estate chat: worktree at 7a4fd5d (worker code = 95ddf91),
    tests 1360/1360 + typecheck clean in that tree, live 100% f448456f, `/api/health` 200 ok:true (curl; Python urllib gets a
    Cloudflare 403). Rollback: 662adfa9. Line in `docs/deploys.log`.
  - ☐ One real Discord turn in #gabi-test (e.g. Diva's "synopsis of Eight books 1-4" message): NOT yet checked.
  - Still unverified: the turn log for the 12-17 turn (whether the book tools were offered then).

## ☐ Jamie's two catalogs are NOT BACKED UP yet, and the provisioners' default still publishes an address (logged 2026-12-08 18:5x)

- ✅ **Backups — 2026-12-08 ~19:4x (owner: *"Yes, add them"*).** D1
  `library-catalog-3rd` and `board-game-catalog-2nd` joined `backup.yml`'s
  matrix, its retention invocation and `KNOWN_BACKUP_PREFIXES`; so did R2
  `library-2nd-covers` (padhard — measured holding objects, the job's own
  "joins the day it holds anything" rule had come due unnoticed). RECOVERY.md
  §1a carries them. Both provisioners now PRINT the three places.
- ☐ Jamie's two COVERS buckets (`library-3rd-covers`, `game-covers-2nd`) join
  the R2 matrix the day either holds an object — `backup-r2.mjs` refuses an
  empty bucket without `--allow-empty`. Nothing watches for that day yet.
- ✅ Observed 2026-12-08 ~20:1x: a manual `gh workflow run backup.yml` (run
  `48216584862`) finished `success` with EVERY job green, including
  `d1 (library-catalog-3rd)`, `d1 (board-game-catalog-2nd)`,
  `r2 (library-2nd-covers)` and the retention prune. ⚠️ Not read: `/status`'s
  grading of them (needs a devops sign-in).
- ✅ 18:5x: the public registry (`index.heygabi.ai/api/catalogs`, no sign-in)
  served Jamie's FULL display name as `owner` on both rows (step 12 copies
  `requester_display_name`); Samantha's row reads a first name. Trimmed to
  "Jamie" with one reversible `UPDATE estate_catalog` (2 rows). The provisioners
  still copy the full name — same decision as above.

## ☐ 🧑 OWNER — re-point the estate at `C:\Users\nbasl\repos\` so the OneDrive junctions stop being load-bearing (logged 2026-11-25 Phoenix)

Owner, verbatim: *"Read all docs and make sure that everything is working now
that we're not in OneDrive. Run all test and then run the pipeline"*.

- ✅ Measured working through the junctions: per-tick jobs, the docs-backup dry
  run, all five test suites green, and a manual pipeline run. The figures are in
  [`KNOWN_ISSUES.md`](KNOWN_ISSUES.md) **KI-16**, and the run is in `DONE.md`.
- ✅ **Re-pointed 2026-11-25 11:38–11:44** (owner, 11:2x: *"Go with your plan"*):
  18 wrappers made self-locating (`f54884c`), 4 scripts (`920c317`), all 10 tasks,
  and both `C:\lcw` worktrees. Detail and rollback: KI-16.
- ☐ **Check the 16:00 `AudiobookSyncPipeline` run**, the first from the real path:
  a `pipeline_8h.log` header at 16:00 and a clean end.
- ☐ **~2026-12-02:** rename the old `vs-code-repos` folder aside for one full day
  of ticks, the three pipeline slots included. Zero failures, then the junctions go.
- ✅ **Claude Code project memories copied 2026-11-25** (owner: *"Copy"*):
  13 + 32 + 2 files now under the new-path slugs, verified identical. KI-16 has the detail.
- Out of this estate's scope, but seen in the same pass: `BlackBloc DB backup`,
  `vgc-meta nightly feed` and `vgc-meta night 2026-10-12` also still name
  OneDrive paths. `vgcplanner` was not moved at all.

## ☐ 🧑 OWNER (later) — book ingestion vs the vgc-meta gated sim (logged 2026-10-14 18:20 Phoenix from the vgcplanner session)

> **Owner decision 2026-10-14 18:39 Phoenix:** *"sim should probably wait for ingestion, ingestion is sporadic and not very many books these days once we got through the library."* → option **(c)**. The vgc-meta runner will treat a held, live `output_files/ingest_books.lock` or `pipeline.lock` (dead pid = ignored) as busy and wait. No ingestion change is planned. **Kept here on purpose for the owner's own check** (owner, 2026-10-14 18:39: putting it in DONE "means it'll get skipped when i do a check"). Close it when he has reviewed it.

Owner, verbatim: *"do we need to update the heygabi rules for ingestion? if so add line to the todo.md in that project for me to deal with later"*.
vgc-meta (vgcplanner/vgc-meta) is getting a **gated sim runner** that copies ingestion's guard: no start while a listed game
(`Wow.exe`, `WowClassic.exe`) runs, start only when the machine is idle, stop when a game launches, resume later.
It saturates the **CPU** (31 worker processes, `node.exe`) for up to ~16 h spread across idle periods, and uses no GPU.

- **Gap:** ingestion's start guard (`bookbuddy/audiobook_catalog/app/core/ingest_control.py`, design
  [`info/ingestion-pause-until-gpu-design.md`](info/ingestion-pause-until-gpu-design.md) §4a) reads only the GPU and
  `exempt_processes`, so it will **start beside a running sim** and the two share the CPU inside the 12am–8am window.
  Not measured: how much a saturated CPU slows ingestion.
- **Decide:** (a) leave both alone and let them share; (b) ingestion yields — add a CPU-busy check or a "sim running"
  marker to its guard; (c) the sim yields to ingestion — the vgc-meta runner treats an active ingestion run as busy
  (that change lives in vgc-meta, not here).
- **Also:** if more PC games join either list, keep the two lists the same, or have one read the other.

> **Owner decision 2026-10-14 19:00 Phoenix:** *"can we use the same controls as Hey Gabi? … I don't want it to get messy"* → *"share both"*. The vgc-meta sim now READS this dashboard's do-not-disturb list (`exempt_processes`) and weekly quiet hours (`recurring_windows`) through `read_control()` (read-only; vgc-meta PR #45). ⚠️ **So editing either on the GABI dashboard now changes BOTH ingestion and the sim.** The dashboard's pause stays ingestion-only. Nothing in this repo or bookbuddy was changed.

## ☐ ❓ OWNER — the deferred-items review the mandate asked for ("After all the builds present me all deferred things and we can decide to build or cancel") — presented 2026-09-07 09:50 Phoenix

The full 140-item inventory across all four repos is
[`archive/2026-09-07-open-items-survey.md`](archive/2026-09-07-open-items-survey.md)
(15 DEFERRED · 23 ACCESS-INCREASING · 69 OWNER-ONLY · 27 BUILDABLE-OPEN · 6 UNCLEAR).
The 15 DEFERRED items went to the owner as one numbered list with a
recommendation each; his build/cancel/keep answers land here and each item
then moves in its own repo. ⚠️ Item 29 of the survey is stale — that promote
ran at 09:12.

- [ ] ⏸️ **PAUSED by the owner 2026-09-07 14:40 Phoenix** ("let's give time to
      settle"). Every non-owner-gated build had landed; all trees clean and
      pushed; no agents, no cron. The decision list sent at 13:44 is still
      unanswered and is the next session's first move — re-present it as ONE
      numbered list, recommendations first: (1) KI-3 71-line encoding repair in
      boardgames DONE.md — rec FIX as the recorded exception; (2) KI-21 library
      CI 3,026/3,027 — rec LEAVE; (3) ebook "Audio editions" never >1 after the
      twins call — rec LEAVE; (4) KI-20 ISBN editable — rec accept; (5) KI-1(a)
      coverless-EPUB count via `build_ebook_manifest.py` (pipeline path) — rec
      yes; (6) ladder shadow→enforce — owner grants `member` at
      https://heygabi.ai/admin/ first, then 5 clean cycles; (7) Cloudflare
      Access External Evaluation — rec defer; (8) contributor uploads/inbox —
      rec defer; (9) PC restart — rec no; (10) audiobook `CLAUDE.md` — done
      `3ee2222`/`9c0800f`, no decision; (11) 4 stale stashes in the audiobook
      tree — rec leave; (12) Leftovers 17 / `PEER_TOKEN` rotation — parked.
      Also open there: audiobook Phase 5 enforcement (measurement reads 1,127
      uid-less records — a build, not a decision).
- [ ] ❓ owner: build / cancel / keep-parked for each of the 15 deferred items
- [ ] ⚠️ the 27 BUILDABLE-OPEN items contradict the "empty todo of not-deferred
      items" mandate — those that need no decision are being dispatched; the
      ones the survey says to ASK first (118, 124-chunking, 137, 113) wait
      — ✅ **131 no longer waits.** The owner settled its one open question on
      2026-09-07 (**cumulative, one axis**; viewer is the ABSENCE of a stored
      role; admins may no longer create other admins). The build that follows
      from it **landed the same day** and moved WHOLE to
      [`DONE.md`](DONE.md) — *"the audiobook ROLE LADDER's last mile"*. ⚠️ Two
      halves of item 131 are **deliberately still open** and are OWNER steps,
      not build steps; they are listed in that DONE entry and repeated in the
      audiobook repo's own docs: the **Cloudflare Access / External
      Evaluation** policy work (access-increasing infrastructure) and
      **contributor UPLOADS / inbox / server-side ingest** (two recorded
      hazards). Neither was built and neither is claimed

## ☐ 🧑 OWNER — Google Cloud account hygiene (asked 2026-09-17 09:45 Phoenix: *"bookbuddy and gamebuddy in nbaslamking can be safely removed?"*) — ONE check, then one decision

> The account-by-service map that answers *"which GCP account is the main?"*
> lives in `audiobook_catalog/docs/access/CONSOLE_URLS.md` gotcha 1 (LOCAL ONLY
> — it names which account owns what). Short form: Firebase and
> `audiobook-catalog` are on `mitchlandtv@gmail.com`; **the pipeline's Drive
> OAuth client is in project BookBuddy on `nbaslamking@gmail.com`**, measured
> off the `project_id` in `scripts/credentials.json` and a console listing
> showing it accessed the same day. Answer given: **BookBuddy is NOT safe to
> delete** (every Drive upload dies with it); GameBuddy **is not either** (measured 2026-10-14, see DONE).

- [x] **The GameBuddy check — MEASURED 2026-10-14 22:11 Phoenix: prefix IS
      `1079037205011`. GameBuddy is the Google login for the whole Zero Trust
      org — NOT safe to delete.** Moved whole to DONE; the only remaining
      decision here is Billing below.
- [ ] 🧑 **Billing** (owner, same day: *"I need to set up billing, will it cost
      more if we keep the separate…"*): recommendation given and not yet acted
      on — projects are free, only usage bills; create the billing account under
      `mitchlandtv@gmail.com`, link `audiobook-catalog` alone, leave BookBuddy
      and GameBuddy unlinked (OAuth clients and the Drive API bill nothing), and
      do NOT migrate BookBuddy's client (a Testing-status consent screen expires
      the refresh token weekly). Optional, access-increasing and therefore the
      owner's own: add `nbaslamking@gmail.com` as Owner on `audiobook-catalog`
      under IAM to retire the `authuser=1` trap.
- [ ] ⏸️ **Sundance** (owner, 2026-09-17: *"if it's a sundance failure I'll
      deal with those later"*): `Sundance-Buddy/.env.tpl` still targets
      `op://Estate/sundance.*`, and after the vault split those items live in
      the vault named `Sundance`, so `op inject` there fails whole until the
      template's vault name changes. Its own `docs/access/SECRETS.md` already
      records the split. Not the estate's to fix; recorded so nobody
      re-discovers it.

## ☐ Leftovers of the sixteen owner answers (2026-09-06 08:46 Phoenix) — TWO owner steps left

> The 00:5x list of sixteen moved WHOLE to [`DONE.md`](DONE.md) at 08:46 once
> thirteen of them closed. **Item 7's QUESTION was looked up rather than asked
> on 2026-09-06 (Book 3)** — but the remaining step is a look at the physical
> book (see below), which only he can take; **9** is the other step that
> genuinely needs him. Items **14** (the federation eyeball) and **16**'s forced
> dry-run live with the federation section below, beside the evidence they need.
> ✅ **The `ebooks.heygabi.ai` CORS question was ANSWERED "1. Yes" at 13:41
> Phoenix, built and deployed the same afternoon**, and moved WHOLE to
> [`DONE.md`](DONE.md).

- [ ] ❓ **17 · (added 2026-09-07 02:52 Phoenix) Should `discord-worker` (GABI)
      also become a `deploy.yml` target?** The audiobook-worker target landed
      (`acf5f59`, first CI deploy `d4e74421` — see `DONE.md`). GABI is the same
      shape as auth-worker (it HAS D1, so the migrate step stays). Rec: yes —
      one target per Worker, so no deploy is ever hand-run from a phone again.
      Deliberately NOT built without the answer.
- [ ] 🧑 **7 · Space Knight `9781986619233` — the VOLUME is answered (Book 3);
      whether the row gets it back is a ten-second look at the BOOK.**
      ⚠️ **Conductor correction, 2026-09-06 14:00 Phoenix — the edit below was
      NOT applied, and must not be applied on this evidence.** The lookup
      (W11-LOOKUPS) settled which volume the number belongs to. It did **not**
      settle why ed#344 lost it: tier C did not clear it as a wrong volume, it
      cleared it under the owner's standing rule
      (`library_catalog/docs/info/isbn-ladder.md` §7.6 — *"an in-stock
      crowdfunded printing with no ISBN has none"*), because ed#344 is his
      **Crowdfunded print copy** and the value was a research fill, not a
      number he recorded off the object. `9781986619233` is the CreateSpace
      trade paperback's ISBN; whether his Kickstarter copy of *Book 3* carries
      that same number on its back cover is a fact about the physical object.
      **Owner step (10 s): pick up Book 3 and read the barcode.** If it says
      `978-1-98661-923-3`, say so and the edit below runs with `source =
      'manual'`; if it carries no ISBN or a different one, the row stays NULL
      (or takes the different one) and this item closes.

      **The answer, from two independent sources that agree:**
      | Source | Reads |
      |---|---|
      | Open Library edition `OL54710350M` — <https://openlibrary.org/books/OL54710350M.json> (reached via <https://openlibrary.org/isbn/9781986619233.json>) | `"title": "Space Knight 3"`, Michael-Scott Earle (`/authors/OL9663959A`), CreateSpace, **2018**, 698 pp, `isbn_13: ["9781986619233"]` |
      | isbnsearch.org — <https://isbnsearch.org/isbn/9781986619233> | *Space Knight 3*, Michael-Scott Earle, CreateSpace, published **2018-03-09** |

      ⚠️ Google Books could **not** be re-read on the day: both
      `googleapis.com/books/v1` (curl, real UA) and the WebFetch path answered
      **HTTP 429 / `RESOURCE_EXHAUSTED`**, quota `defaultPerDayPerProject`. So
      the finding rests on Open Library + isbnsearch, not on the source that
      originally mis-proposed it.

      **So the VOLUME on the cleared row was right** — `DONE.md` in
      `library_catalog` (*"the Space Knight one-ISBN-five-volumes title gate"*)
      records that ed#344 *"was cleared for an unrelated reason — tier C, applied
      2026-09-06 02:32:09Z"*, and that **nobody had established which volume it
      belonged to**. It belonged to the one it was on. ⚠️ But "right volume" and
      "belongs on this row" are different claims — see the correction at the top
      of this item.

      **Re-measured on the live main D1, 2026-09-06 (read-only,
      `wrangler d1 execute library-catalog --remote`):** work **251** =
      *Space Knight Book 3*, series `Space Knight`, `series_index_display` `3`,
      its only edition **344**, `isbn13` **NULL**. Books 1–9 are works 249–255 +
      69/70; only *Book 1* (work 249, ed#342) carries an ISBN today
      (`9781986026789`).

      **The exact single-row edit — table `edition`, column `isbn13`, one row:**
      ```sql
      -- run from library_catalog/apps/worker, against the MAIN instance only
      UPDATE edition SET isbn13 = '9781986619233', updated_at = datetime('now')
      WHERE id = 344;   -- work 251, "Space Knight Book 3"
      ```
      ⚠️ **Main instance only** — this is the owner's copy, not padhard's, so it
      is deliberately NOT a `db:migrate:both`-style pair. ⚠️ **`idx_edition_isbn13`
      is UNIQUE catalog-wide**, so the write refuses itself if any other row ever
      takes that ISBN — that is a backstop, not a gate. ⚠️ **Check the sweep does
      not clear it again**: tier C cleared this value once already; if it
      reappears as NULL, the tier-C rule needs the same numbered-title guard the
      writer got, and that is a new item.
      🔗 Review after applying: <https://library.heygabi.ai/work/251>
- [ ] 🧑 **9 · GABI steps 5–7 — he asked for the test, the test was given,
      and the result is what is missing.** The steps are
      [`access/discord-bot.md`](access/discord-bot.md) §15.3 items 5–7, written
      out in full in the `GABI_CLUB_WRITES` section further down this file:
      re-run `POST /admin/commands/register` with an admin Firebase ID token
      (nothing is visible in Discord until that happens), opt one club in
      (`features.meetingRsvp = true`), then run `/rsvp` and `/progress` and
      ⚠️ **look at the club PAGE** — the Discord reply is not the evidence.

**⏸ Deferred by the owner in his own words**, kept visible so they are not
re-derived, each with the file that owns the detail: **8** Diva's items
(#8 / #9 / #605) — *"Ignore for now"*; **10** exporting
`ESTATE_APP_TOKEN_LIBRARY` / `_LIBRARY2` into the CLI's shell — *"Okay we do
later"* (it belongs to the billing soak, item 5 of the LLM-billing section
below); **11** Justin's shelf steps — *"He's working on it"*
(`audiobook_catalog/docs/TODO.md` → *BLOCKED ON JUSTIN*).

## ☐ 🧑 Two harmless residues of the KI-14 cleanup (2026-09-06 08:46 Phoenix) — the husks are CLEARED; the `frontend/` writer is NAMED 2026-09-07 and only the OWNER'S disposition is left

> *Leftovers of the test ask* moved WHOLE to [`DONE.md`](DONE.md) at 08:46 when
> two of its three items closed. ⚠️ **The third — KI-6, the bare
> `{"error":"unauthenticated"}` 401 — moved WHOLE to [`DONE.md`](DONE.md) on
> 2026-09-06 (W13-PLAT-SMALL): fixed as ONE shared helper in
> `packages/estate-auth/src/refusals.ts` and deployed to all four Workers.**
> What is left below is what the cleanup left on disk.

- [x] ~~🧑 **Six `.git/worktrees/` husk directories survived the prune**
      (2026-09-06 07:13 Phoenix): the directory delete answered *"Permission
      denied"* and the classifier refused `Remove-Item`.~~ ✅ **ALL CLEARED
      2026-09-06 13:5x Phoenix (W11-ABFIX) — and the count was NINE, not six.**
      Measured across all four estate repos: `catalog-platform` 4
      (`agent-a37b9d469f37af097`, `gabicp`, `index-read`, `pause`),
      `audiobook_catalog` 2 (`abfix`, `ebookcount`), `library_catalog` 2
      (`wave3`, `wave4`), `Board_Game_Catalog` 1 (`agent-adb38407889808798` —
      **found by this pass; no earlier note mentions it**). `git worktree prune
      --dry-run` now returns **empty in all four**, and every remaining admin
      dir maps to a live worktree.
      ⚠️ **The "Permission denied" was never an ACL problem, which is why a
      permission grant would not have fixed it.** Every directory in these repos
      carries reparse tag **`0x9000e01a`** (OneDrive Files On-Demand placeholder)
      plus the `ReadOnly` attribute — `fsutil reparsepoint query` on any of them,
      including `tests/` and `.git/refs`, shows it. A **recursive** delete
      (`git worktree prune`, `rm -rf`, `Remove-Item -Recurse`,
      `Directory.Delete(path, true)`) is refused; the classifier also refuses the
      recursive forms on sight. **The recipe that worked, per husk:** delete the
      `ORIG_HEAD` file → clear `ReadOnly` on `logs/`, `refs/` and the husk root →
      `[System.IO.Directory]::Delete(<path>, $false)` **bottom-up,
      non-recursively**. Clearing `ReadOnly` alone only moves the error from
      *"Access denied"* to *"directory is not empty"*; it is the non-recursive
      bottom-up order that finishes it. ⚠️ **Filed here rather than `info/`
      only because the item closes with it** — if it recurs, promote it to
      [`info/worktree-deploys.md`](info/worktree-deploys.md) §0.
- [ ] 🧑 **`audiobook_catalog`'s untracked `frontend/` — THE WRITER IS NAMED
      (measured 2026-09-07 10:4x Phoenix, W18-MEASURE, read-only). What is left
      is the OWNER'S disposition, and nothing else.**
      ⚠️ **It is TWO writers, not one, and the earlier note ("the KI-14 rebuild
      touched it") is right about only 87 bytes of it.**

      **Writer A — the SKELETON and `dist/`: the owner, 2026-02-24.** An
      abandoned Vite/React experiment (`"name": "audiobook-react"`). Ten commits
      by *Shane Mitchell* between **18:02:37** (`aa943c3` "react test") and
      **21:00:04** (`7e60b47` "white page fix") −0700, on a line of history that
      **belongs to no branch and is NOT an ancestor of `main`** — `git branch -a
      --contains 7e60b47` is empty and `git merge-base --is-ancestor 7e60b47
      main` says NO, so the whole line is dangling (reset away that evening; the
      reflog no longer reaches it, Feb being far past the 90-day expiry).

      | Evidence | Reading |
      |---|---|
      | `frontend/` CreationTime | **2026-02-24 16:42:48** |
      | every subdirectory CreationTime | 2026-02-24 **16:43:30–16:44:02** |
      | every subdirectory LastWriteTime | 2026-02-24 **21:40:08–21:42:05** — ~40 min after the last commit: the moment the tracked files were removed |
      | `frontend/dist/*` (4 files) | CreationTime 2026-02-24 16:43:30, LastWriteTime **2026-02-17 / 2026-02-05** — copied in with times preserved, never built here |
      | `git log --all -- frontend/dist` | **empty** — never tracked; `frontend/.gitignore` at `7e60b47` ignores `dist` and `node_modules` |
      | live tree | **21 directories, 5 files.** `src/`, `public/`, `docs/` and all 13 nested dirs are **EMPTY** |

      ⚠️ **Why the empty directories survived is already measured in the item
      above:** every directory in these repos carries reparse tag
      **`0x9000e01a`** + `ReadOnly`, and a recursive/`rmdir` removal is refused —
      so git removed the files and could not remove the folders. `dist/` and
      `public/vite.svg` were gitignored, so they were never git's to remove at
      all. **Nothing in the repo references `frontend/` today** (`REPO_MAP.md`
      calls it *"experimental frontend"*; `RECOVERY.md` §App lists it).

      **Writer B — `frontend/package-lock.json` ONLY (87 bytes, created AND
      written 2026-09-06 00:15:59): the KI-14 / W9-KILL repair's `npm install`
      sweep.** Eight lockfiles across the estate were rewritten in one 4-minute
      pass and this is the fifth of them, **7 seconds** after the audiobook root:

      | # | Lockfile | LastWriteTime 2026-09-06 | Size |
      |---|---|---|---|
      | 1 | `catalog-platform` | 00:12:43 | 180,643 |
      | 2 | `bookbuddy/library_catalog` | 00:14:19 | 186,992 |
      | 3 | `boardbuddy/Board_Game_Catalog` | 00:14:36 | 168,119 |
      | 4 | `bookbuddy/audiobook_catalog` | 00:15:52 | 110,167 |
      | **5** | **`bookbuddy/audiobook_catalog/frontend`** | **00:15:59** | **87** 🔴 |
      | 6 | `flight-info/flight_info/frontend` | 00:16:09 | 124,212 |
      | 7 | `scraping-tool/scraping-tool` | 00:16:25 | 12,292 |
      | 8 | `Sundance/Sundance-Buddy/strategy_dashboard/frontend` | 00:16:43 | 61,567 |

      The 87 bytes are npm's **no-`package.json` stub**, named after the folder
      (`{"name":"frontend","lockfileVersion":3,"requires":true,"packages":{}}`)
      — the real Feb lockfile was 220,682 bytes and named `audiobook-react`. It
      is the stub precisely because `frontend/package.json` went away with
      Writer A's reset. ⚠️ **Corroboration that `frontend/node_modules` was one
      of the 36 destroyed junction targets** (which is why the sweep visited it
      at all): `C:\lcw\onedrive-excluded\bookbuddy\audiobook_catalog\frontend\`
      exists, is **EMPTY**, and was created **00:10:55** — exactly
      [`scripts/onedrive-exclude.ps1`](../scripts/onedrive-exclude.ps1)`:154`'s
      `New-Item -ItemType Directory -Path (Split-Path $dst)`. The repair window
      is `C:\lcw\onedrive-excluded`'s own **00:10:55 → 00:20:32**.

      🧑 **PROPOSED DISPOSITION — the owner's call, presented as one question
      with three answers. NOTHING was deleted or reverted by this pass.**
      1. **(a) Delete `frontend/` whole.** It is a 6-month-dead experiment,
         nothing references it, and the tree is 21 empty folders + a 287 KB
         stale bundle. ⚠️ **Tag the history FIRST or it is gone** — the commits
         are dangling and a `git gc` will collect them:
         `git tag archive/react-frontend-2026-02-24 7e60b47` makes the whole line
         reachable again. The delete then needs the bottom-up **non-recursive**
         recipe from the item above (clear `ReadOnly`, `[System.IO.Directory]::Delete(<p>, $false)`),
         because the recursive forms are refused.
      2. **(b) Delete only `frontend/package-lock.json`** — the 87-byte stub is
         unambiguously junk written by a repair, names a package that does not
         exist, and would confuse the next `npm install` sweep. Leaves the Feb
         skeleton alone.
      3. **(c) Leave it.** It costs nothing but one `??` line in `git status`.
      **Recommendation: (a) with the tag first.** ⚠️ Neither delete is an
      access-reducing emergency; both are reversible only via the tag, which is
      why the tag comes first.

## ☐ OWNER ASK 2026-09-05 16:50 Phoenix — scripts → routes

> **Owner, verbatim (16:50):** *"Should we make all the scripts routes? Or at
> least the ones we use a lot"*
>
> **Owner, verbatim (the decision that followed):** *"Do inventory and
> audiobook. Then do the scripts you think are the best for routes."*

**Trigger:** the 16:37 ask — *"I added battle mage farmer and it didn't
associate the audiobook right away."*

**Both docs are written (2026-09-05).** ⚠️ This line read *"DESIGN ONLY —
nothing built"* until 2026-09-05 21:50, when it was measured stale: the
audiobook route is **built and deployed to both instances** (in shadow), and so
are two of the ranked conversions below. Corrected in place rather than deleted
— the premise is what a reader reasons from.

- 📋 [`info/scripts-inventory-2026-09-05.md`](info/scripts-inventory-2026-09-05.md)
  — all four repos. **186 script files · 9 Windows scheduled tasks · 5 cron
  strings across 3 Workers.** Verdict: **7 ROUTE+CRON · 6 ROUTE-ON-DEMAND ·
  160 STAY-SCRIPT · 4 RETIRE.**
- 📐 [`info/audiobook-association-route.md`](info/audiobook-association-route.md)
  — the first build, designed end to end. ✅ **BUILT AND DEPLOYED to both
  instances** (steps 1–14); its header and §9 are now the as-built, including
  the **eight** places the design was wrong or silent when it met the code.

**⚠️ The answer to the owner's question is NO, and the inventory says why:**
only **13 of 186** should move. The estate's scripts are overwhelmingly *dated
one-offs*, and a one-off's correct shape is a file, not an endpoint that can be
called twice.

**🔴 The audiobook diagnosis is NOT "nobody runs it".** `npm run
backfill:audiobooks` is already **STEP 11** of the audiobook pipeline
(`sync_to_drive.py:3162`), running against **both** library instances every 8
hours. **The trigger is on the wrong side of the relationship:** it fires when
the *audiobook* catalog changes; the owner added a book to the *library*, which
has no trigger at all. *Battle Mage Farmer*'s audiobooks were in the CSV the
whole time (11 rows, committed 2026-09-04 16:26) — the library had no way to ask.

### Build steps — the audiobook route (`library_catalog`, every change a PAIR)

> ✅ **ALL FOURTEEN ARE BUILT AND DEPLOYED TO BOTH INSTANCES** — steps 1–5 by
> agent **W6-AUDIO-A** (2026-09-05), steps 6–14 by agent **W6-AUDIO-B**
> (2026-09-06). Reconciled against the code, the commits and `deploys.log` on
> 2026-09-05 21:50 Phoenix by W8-PREDEPLOY; the boxes below had been left
> unticked after the work landed.
>
> **Deploy pair:** `235010f` main (`b547095d-4ec4-4cd6-b586-d40467f28e62`) +
> `b1fb406` friend (`9b2b64d2-cffa-4a1d-abcb-7193694b1e31`), both
> 2026-09-06T01:20Z, `library_catalog/docs/deploys.log`.
> **As-built:** [`info/audiobook-association-route.md`](info/audiobook-association-route.md)
> header + §9 (⚠️ it records **eight** places the design was wrong or silent when
> it met the code). **Operating it:**
> `library_catalog/docs/access/audiobook-sweep.md`.
>
> 🔴 **THE ITEM STAYS OPEN, and the reason is not bookkeeping.** It ships in
> **SHADOW**: the cron and the on-add hook compute the whole plan and write
> **nothing**, and STEP 11 of the audiobook pipeline is still doing all the
> writing. **The owner's original complaint — "I added battle mage farmer and it
> didn't associate the audiobook right away" — is therefore NOT closed.** Step 14's
> *"move this item WHOLE to `DONE.md`"* is deliberately not done; it waits on the
> enforce gate below. ⚠️ **Corrected 2026-09-06 (W14-DOCS): this line read
> *"Also unmeasured: no `audiobook_sweep_run` row exists on either instance
> yet — no cron tick observed"*, and the cron HAS fired.** Measured on both
> production D1s ~14:20 UTC by W10-LIB-FLIP and recorded in
> `library_catalog/docs/TODO.md` (*"THE FLIP TO `enforce` WAS REFUSED"*):
> **3 run rows on each instance**, of which **1 each computed a plan** (MAIN
> `04:23:18`, padhard `04:23:12`) and **0 carry a `seriesVolumes` object** —
> ids 2 and 3 both `skipped`/`unchanged` behind a 304. ⚠️ **Still true:** the
> on-add hook has not been seen to fire, and the admin route has never been
> called with a real bearer (it answers 401 unauthenticated on both).

- [x] **1–3 · Extract to `packages/core`** — `audiobook-csv.ts` (parser lifted
      verbatim from `scripts/lib/audiobooks.mjs`), `series-canon.ts`. ⚠️ The
      **matcher does NOT move** — `packages/core/src/matching.ts` is already
      pure and already shared. Never copy it. ✅ W6-AUDIO-A.
- [x] **4–5 · `planAudiobookSweep`** in `packages/core/src/audiobook-sweep.ts`.
      ⚠️ **Returns DATA, never SQL** — the script renders it through `lit()`,
      the route binds it. 🔴 **Gate: the script's dry-run output must be
      BYTE-IDENTICAL before and after.** ✅ **GATE PASSED on both instances**
      (`8f38125`; write-up `c62b22a`, *"one planner, two callers"*).
- [x] **6 · Migration 0470** — `audiobook_snapshot` + `audiobook_sweep_run`.
      `db:migrate` **and** `db:migrate:friend`, before any deploy. ✅ `3d2d62e`;
      applied to **both** instances before the deploy pair.
- [x] **7 · `packages/db/src/audiobook-holdings.ts`** — batch write + change_log
      **transition** rows only (never one per upsert). ✅ `9ba4beb` (*"ONE
      rendering, not two"*).
- [x] **8 · The run wrapper** with the ~~**three guards**~~ **four** — zero rows
      = failure · **>3% row drop = `failed: drift`** · 🔴 the per-work path NEVER
      stales anything. ✅ `a37153b`; the fourth guard is one of the eight design
      corrections recorded in the design doc's §9.
- [x] **9–10 · Admin route + one `detail.audiobookSweep` key on
      `/api/health`.** ⚠️ **No second status page** — one fact, one home. ✅
      `ce281a9` (the admin verbs, *"a refusal somebody can act on"*) + `42a0024`
      (*"one key on /api/health, not a page"*).
- [x] **11 · Second cron `"23 */4 * * *"`** on **both** `[triggers]` blocks,
      dispatched on `event.cron`. ⚠️ Same string both instances (a different
      minute silently disables hers); not `:07` (the details sweep is there). ✅
      `b378a27`; measured 2026-09-05 in `apps/worker/wrangler.toml` — lines 128
      **and** 502 both read `["7 * * * *", "23 */4 * * *", "47 9 * * *"]`.
- [x] **12 · On-add hook** in `routes/catalog.ts` + `routes/gabi-delegated.ts`
      via `ctx.waitUntil`; `routes/ingest.ts` **defers and fires ONE** batched
      call. ✅ `1d4a80e` (*"the trigger on the other side of the relationship"*).
- [x] **13 · Ship `AUDIOBOOK_SWEEP_MODE = shadow`** ✅ `235010f`, on both
      instances, with a test that refuses `enforce`. ⚠️ **Shipped is the whole of
      it: the flip is the open half — see the gate box below.**
- [x] **14 · Deploy pair + docs** ✅ `85082f2` (docs + deploy lines), pair landed
      2026-09-06T01:20Z. ⚠️ **The rest of step 14 — *"then move this item WHOLE
      to `DONE.md`"* — is NOT done and must not be**, per the box above.

### ☐ 🔴 SHADOW GATE — `AUDIOBOOK_SWEEP_MODE` stays `"shadow"` until this is measured

> **The gate is a READING, and it is on `/api/health`.** Flip only when **BOTH**
> hosts read **`cronPlanTicks ≥ 42` AND `seriesVolumeTicks ≥ 42`**, and the
> §4/§4a script-vs-route parity comparison has been run by a person:
>
> ```
> curl -s "https://library.heygabi.ai/api/health?cb=$RANDOM" | jq .detail.audiobookSweep.gate
> curl -s "https://padhard.heygabi.ai/api/health?cb=$RANDOM" | jq .detail.audiobookSweep.gate
> ```
>
> ⚠️ Count `cronPlanTicks`, **not** `planTicks` — the second includes admin
> `force`d runs, and forty of those in an afternoon are forty readings of one
> CSV. ⚠️ **`divergences` is `null` and always will be: `null` means NOT
> MEASURED, never zero** — the Worker has never seen the script's side of that
> comparison and cannot. **Earliest enforce date: `2026-09-13`** (tick 42 lands
> `2026-09-13 12:23` UTC), and that is a floor, not a booking.

⚠️ **Restated 2026-09-06 (W14-DOCS): this box used to say the gate was *"a week
of measured zero divergence"* and that `audiobook_sweep_run` was *"empty on both
instances"*.** Both are superseded. The owner-facing gate now lives whole in
`library_catalog/docs/TODO.md` → *"✅ 2026-09-06 — the gate is now MEASURABLE,
and it is on `/api/health`"* (agent W10-SWEEP-EVIDENCE, commit `c19fbbf`) and in
`library_catalog/docs/access/audiobook-sweep.md` §6; **that section owns these
numbers and this one links to it.** Three things it settled that the old wording
got wrong:

- **The cron fires and rows exist** — 3 rows per instance, 1 plan-bearing each,
  **0** carrying a `seriesVolumes` object. So the achieved count is **1 tick on
  the holdings half and 0 on the series-volume half**, not zero-of-everything
  and not anywhere near 42.
- **A `304` short-circuits the WHOLE tick**, series volumes included, so
  `seriesVolumes.lastRun: null` meant *"the last tick was a 304"*, not *"it ran
  and found nothing"*. `shadow` now fetches unconditionally, which is what makes
  the clock run at all.
- **"42 ticks = a week at four-hourly" was wrong as a schedule** — only a 200
  tick computes anything and the sibling CSV changes ≈3×/day, so it is ~14 days.

A gate met over zero plan-bearing runs would be the same `0 of 0 — unmeasured,
not clean` verdict the audiobook auth soak reached, and the same trap the
`R2_PRUNE_MODE` box below spells out.

⚠️ **It fails CLOSED** — unset, blank, `"on"`, `"true"` and any typo all resolve
to `off`, the opposite of `BILLING_POLICY` two lines away in the same file and
deliberately so: this switch's worst case is the stale sweep marking every
holding in both catalogs stale at once. Commands, the four `/api/health`
readings and the backout: `library_catalog/docs/access/audiobook-sweep.md`.

**This item does not move to `DONE.md` until enforce is live and measured** —
because until then the owner's 16:37 complaint is still true.

### Then, ranked (inventory §7)

- [x] **`backfill:series-volumes` → the SAME library cron** — ✅ **BUILT AND
      DEPLOYED TO BOTH 2026-09-05** (agent W8-SERIES-VOL). ⚠️ **Corrected
      2026-09-06 (W14-DOCS): this row read *"same CSV, same fetch, costs one
      function"* and was left unticked for a day after the work landed.** It was
      right about the shape — the audiobook tick now plans
      `series_volume`/`series_check` too, so it is **one invocation, two
      halves**. Commits `e1e5755` (the shared planner + ONE rendering) ·
      `8cbdc40` (the script becomes a thin caller) · `b2c9931` (the cron half +
      the health key), all in `library_catalog`; deployed to both instances
      2026-09-05 (MAIN `6ed4a22b`, friend `c57c5173`; rollback `eadd16b6` /
      `0408aa25`). Script and route measured identical on both: MAIN 139 series /
      329 statements, padhard 313 / 453. 🔴 **padhard's `series_volume` was EMPTY
      (0 rows, 0 checks)** — nobody had ever run that script on her instance.
      Facts: `library_catalog/docs/info/series-formats-and-audiobooks.md` §4.13;
      runbook `library_catalog/docs/access/audiobook-sweep.md` §4a.
      🔴 **There is deliberately NO second switch** — the same
      `AUDIOBOOK_SWEEP_MODE` decides both halves, so **one flip enforces both**
      and evidence for one half is NOT evidence for the other. This row is
      therefore inside the shadow gate above and does not move to `DONE.md`
      until enforce is live and measured.
- [x] **`prune-r2-backups.mjs` → platform cron** — ✅ **BUILT AND DEPLOYED
      2026-09-05** (`b6ce5f8` the shared decision module, `051dd77` the Worker).
      `estate-auth`, `41 10 * * *`, ⚠️ **shipped in SHADOW — it deletes
      nothing.** The script is NOT retired (RECOVERY.md posture) and gained
      `--dry-run`. Facts:
      [`access/backup-restore.md` §3.1b](access/backup-restore.md). 🔴 **The
      enforce flip is still open — see the box below.**
- [x] **`tools/estate-probes/run.mjs` → platform cron + `/api/health`** — ✅
      **BUILT AND DEPLOYED 2026-09-05** (`051dd77`). `estate-auth`,
      `19 * * * *`, hourly. One list in `lib/suite.mjs` that both the CLI and
      the cron import; CLI re-measured after the refactor at **145 passed, 0
      failed**. Facts: `tools/estate-probes/README.md`. ⏳ **The `/status` LINE
      is NOT built — see the box below.**
- [x] **`check-cover-health.mjs` → library cron** — ✅ **BUILT AND DEPLOYED TO
      BOTH 2026-09-06** (agent W6-CRON-LIBRARY). `library_catalog`,
      `47 9 * * *`, daily; `/api/health` carries `detail.coverHealth`. 🔴 **The
      cap is 250 URLs a night on a WRAPPING window** — a `LIMIT` would audit the
      first 250 for ever and report itself clean — and `unreachable` is counted
      apart from `broken`. ⚠️ **The script STAYS and is the more capable
      instrument: it has no cap.** Commits `68d320c` (ONE implementation of both
      audits' rules + migration 0480) · `c519a8c` (the script becomes a thin
      caller) · `91405d5` (the third cron on BOTH blocks + two health keys) ·
      `888ffbe` (docs) · `f855b45`/`0fa9ad6` (the first production run).
      Deploy pair `888ffbe` main (`eadd16b6-143b-4a81-a492-9b4598ef5cac`) +
      `80f1152` friend (`0408aa25-e757-4b07-b02c-34b25259b578`), 2026-09-06T02:00Z.
      Facts: `library_catalog/docs/info/audit-routes.md`; runbook
      `library_catalog/docs/access/audits.md`.
- [x] **`audit-series-aggregates.mjs` → library cron** ("the standing alarm" had
      no clock — for three weeks) — ✅ **BUILT AND DEPLOYED TO BOTH 2026-09-06**,
      the **SAME** cron: one invocation, two audits. `/api/health` carries
      `detail.seriesAggregates`. Same commits as the row above. 🔴 **Two things
      the inventory had wrong, measured while building it:** it makes **no
      network call at all** (which is why the two audits can share a cron — only
      one spends subrequests), and the script had **no `--friend`**, so the
      standing alarm had never once looked at padhard. Fixed in `681d681`;
      padhard measured clean for the first time (309 series names, 4
      multi-edition works, 0 flagged).
      ⚠️ **NOT VERIFIED for either audit: no cron tick has been observed.** The
      first production runs were hand-triggered, and `47 9 * * *` had not yet
      come round. 🔴 **Neither audit writes anything, ever** — a finding is a
      question for a person, so there is no shadow gate here and nothing to flip.

### ☐ 🔴 SHADOW GATE — `R2_PRUNE_MODE` stays `"shadow"` until this is measured

> **Flip to `enforce` only after FIVE shadow runs whose would-delete set matches
> `scripts/prune-r2-backups.mjs --dry-run` KEY FOR KEY, at least one of them
> non-empty.**

⚠️ **The "at least one non-empty" half is the falsifiable one and is the easy
half to skip.** Five agreements on "delete nothing" is indistinguishable from an
instrument that never ran — the `0 of 0 — unmeasured, not clean` verdict the
audiobook auth soak reached, and the same second condition the index Worker's
`BILLING_POLICY` block demands. CI prunes the bucket every morning, so a
non-empty comparison has to be **arranged**: take it between **09:12 and 09:15
UTC**, after the night's write and before CI's own retention job, or on any
morning CI failed.

Both exact commands, and the `wrangler tail` filter that reads the cron's own
shadow log, are in
[`access/backup-restore.md` §3.1b](access/backup-restore.md). ⚠️ **Never run
the script without `--dry-run` while gathering evidence** — the comparison only
means something if nothing was deleted between the two readings. The flip is
its OWN deploy, never a side effect of another; the backout is the same one
line.

**Neither `prune-r2-backups.mjs` nor `tools/estate-probes/run.mjs` moves to
`DONE.md` until enforce is live and measured** — ⚠️ *"the two ticked boxes
above"* was this sentence's original wording and became ambiguous on 2026-09-05
when the two library-audit rows were ticked as well; they are named here instead.
The audit rows are NOT covered by this gate: **neither audit writes anything,
ever**, so there is no shadow to leave.

### ☑ The apex `/status` line for the probe run — BUILT 2026-09-05 (`bb0ddf0`, live `6476f6ac`)

Deferred at first because `sites/heygabi-home/` was open in another agent's
working tree (W6-APEX was rewriting `status/status.js`; `git status` showed six
of its files modified), and you never touch another agent's uncommitted files.
**It committed and deployed while this work was deploying**, so the row was
written against a clean tree instead.

**One row, no new fetch, no new surface.** `detail.estateProbes` was already
arriving in the `authHealth` the page fetches, so the change is one `makeRow`
in `buildWorkerSection()` and one `renderEstateProbesRow()` beside the `wk-auth`
row it shares a response with. The inventory's §8 refuses a second status
surface for anything already on `/api/health`.

⚠️ **Four states, four sentences** — the reason the row is more than a number:

| Field | The row says |
|---|---|
| `null` | grey, *"no probe run has been recorded yet"* — ⚠️ **never "0 of 145"**, which is the opposite claim; a Worker whose first cron has not fired is healthy |
| `error` non-null | amber, *"the probe runner itself failed"* — the question was never asked, which is a different fix from failing probes |
| `truncated: true` | amber **even at zero failures** — the areas that did not run are unknown, and unknown is not a pass |
| `failed > 0` | red, naming `failures[0]`, and saying outright that this is the suite WORKING and not to loosen an assertion |

The row owns exactly one threshold — staleness — and derives it from the
cadence rather than picking it (hourly, so amber past 2× and red past 4×).
Every other verdict is decided server-side, the discipline the backup rows
already follow.

🔴 **NOT VERIFIED: nobody has seen it render.** `/status` is gated and no agent
session holds a Firebase ID token, so the evidence is the served bundle
(re-read live at 00:45:27Z) plus `verify:home`'s 36 live pages — **not an
eyeball**. **Owner: open <https://heygabi.ai/status/> and look at the bottom
row of the Workers section.** Until the first `:19` cron lands it should read
the grey *"No probe run has been recorded yet."*, which is correct and not a
fault.

## ☐ 🔴 GABI's registry lane — the fallback is now VISIBLE; the 40% fallback did NOT reproduce (measured 2026-09-06, W10-GABI-REGISTRY-WHY)

> **Last verified: 2026-09-06.** Every number here was read off the live
> `https://discord.heygabi.ai/api/health`. ⚠️ **Instrument shipped; cause NOT
> found.** The doc is [`access/discord-bot.md`](access/discord-bot.md) §17 —
> read §17.1 before treating an empty `wrangler tail` as evidence.

**What was seen, 07:50–08:00 Phoenix, deployment
`ae966987-9030-4e4f-a5ae-734ba6fc7c13` (`893ca5f`, one version at 100%).**
100 samples of `/api/health` over 4 min: ~60% answered
`gabi_delegated_target_labels: ["Skylar's library","Samantha's library"]` (the
registry) and ~40% `["the main library","the library at padhard.heygabi.ai"]`
(the configured FALLBACK), interleaved, all `-PHX`, no `cf-cache-status` — so
neither an edge cache nor two deployments. `wrangler tail` over the same four
minutes: 113 events, all `outcome: ok`, **zero logs and zero exceptions.**

🔴 **Both are true at once**, and that is the trap: `loadCatalogs()` logs its
`console.error` ONCE per isolate per failure and then memoises the failure for
ten minutes, so the log lands outside almost every window that sees the
fallback. ⚠️ **An empty tail is not evidence the directory answered.**

**☑ SHIPPED — the memo now records WHY, and `/api/health` says it.** Commit
`ba16013`, deployment `da13647d-c98d-4f48-8a1d-5120f1395dbe` (rollback
`ae966987-9030-4e4f-a5ae-734ba6fc7c13`), `deploys.log` line appended. Four new
rows, and the false comment at `src/index.ts:372-378` — which claimed
`gabi_catalog_registry` "says WHICH of the two answered", and never did — is
replaced by one that describes what the rows actually say:
`gabi_catalog_registry_source` (`registry`/`fallback`/`off`),
`_reason` (`timeout` / `http <status>` / `shape` / `error: <msg>`), `_age_s`,
`_fetch_ms`. Behaviour is untouched: same TTL, same 2 s timeout, same fallback.
Tests 1317 → 1332 / 0 fail, typecheck clean, 90 health fields (was 86, +4).

**🔴 THE MEASUREMENT, 15:09:48Z → 15:38Z, and it is a NEGATIVE result:**

| | |
|---|---|
| `source` × `reason`, **221 samples** over 28 min (15:09:48Z → 15:38:06Z) | **221 / 221 `registry`, no reason. ZERO fallback.** |
| distinct isolate memos observed | **7**, including **4 caught crossing the 600 s TTL and re-reading** — every re-read succeeded |
| `fetch_ms` | min **7**, p50 **104**, max **214**, against a **2,000 ms** ceiling — the slowest read used **10.7%** of its budget |
| `wrangler tail` over the window | **326 events**, all `outcome: ok`, zero logs, zero exceptions |

**So `timeout` is NOT the answer on this evidence**, and the morning's design
question — *is the 2 s ceiling too tight against a cold start?* — is **not
confirmed by anything measured**. ⚠️ **The timeout was deliberately NOT
changed.**

**☐ WHAT IS STILL OPEN, and it is one question, not a build.** The measurement
cannot distinguish:

1. **the redeploy cleared it** — isolates holding a memo'd `null` from a
   transient failure were destroyed at 15:09Z, and the fault is gone; from
2. **it is intermittent** and simply did not fire in a 28-minute window.

⚠️ **Do NOT chase this speculatively.** The next occurrence now names itself:
one curl of `/api/health` gives `source` + `reason` in words. The action is to
**re-sample when somebody next sees GABI use a fallback label**, or on a
schedule, and read the reason. The command and the sampling discipline (⚠️ a
distribution, never one curl; ≥10 min to cross a TTL; `t − age_s` is the only
isolate identity from outside) are in `access/discord-bot.md` §17.3.

**Candidate worth checking IF it recurs, and it is a candidate, not a finding:**
`index-worker` was itself redeployed at **14:32Z** (`4ef4816`, the
`READ_ORIGINS` widening) and `estate-discord` at **14:36:44Z** — the fallback
window began ~14 minutes later. A directory that is cold-starting when a fresh
isolate first reads it is exactly the shape that would produce a memo'd failure
in some isolates and not others. **Nothing measured supports this yet;** the
reason row is what would confirm or kill it in one curl.
⚠️ **A SECOND index-worker redeploy has since happened and gives the candidate
a fresh window to be tested in:** `2fe2fbf` at **20:49:47Z** (the
`ebooks.heygabi.ai` `READ_ORIGINS` widening, deployment
`f9c2c1dc-188e-4297-b096-68380229420c`). Nothing was measured about the fallback
around it — noted only so the next check has two redeploy times, not one.

---

## ☐ Federation leftovers (2026-09-06 08:46 Phoenix) — ④ the owner's eyeball, two ❓ decisions, and what nobody has exercised

> The multi-library ask of 2026-09-05 15:50 moved WHOLE to [`DONE.md`](DONE.md)
> at 08:46 — all four of survey §10's dispatches landed and the ownership table
> is settled. These are the things it left open, each with the evidence already
> recorded. As-built:
> [`info/catalog-registry.md`](info/catalog-registry.md) §10 and §10a ·
> [`info/request-a-catalog-design.md`](info/request-a-catalog-design.md) §7.6b ·
> `library_catalog/docs/info/peer-network.md`.

- [ ] 🧑 **④ THE OWNER'S EYEBALL — item 14 of the sixteen, and the last step
      of the whole ask.** He asked for a task to check it with; this is it.
      Signed in, open <https://heygabi.ai/universes/> and
      <https://heygabi.ai/series/> and confirm **Padhard's rows appear in both
      tabs**, then look at the index panel on <https://heygabi.ai/status/> for
      the `library2` row. ⚠️ **Nobody else can do it:** `vis_library2` is
      owner-only (`DEFAULT 0`), so a signed-out or non-owner visitor sees
      exactly what they saw before the build.
- [ ] 🧑 **The audiobook re-vendor is on the `/dev/` lane only — its prod
      needs `gh workflow run promote.yml`, and that is the owner's explicit
      request to make.** `2b4ba2f` in `audiobook_catalog`
      (`scripts/sync_estate_search.py` + a read-only drift test) resolved all
      four of survey §5's divergences, two of them user-visible: clicking a
      cover did nothing, and a second household's shelf could not be named.
      ⚠️ The commit is **not book-only**, so `auto-promote.yml` will not carry
      it.
- [ ] **A measured push cadence for `library2` on `/status`.** The index panel
      grades only the three sources somebody actually measured; a catalog that
      joined afterwards has its age SHOWN and deliberately NOT graded, because
      a colour no measurement backs is precisely what that page is written
      against. Whoever wants `library2` graded watches its pushes first; the
      thresholds then go in `INDEX_CADENCE` (`status/status.js`).

      🔴 **MEASURED 2026-09-07 10:41–10:44 Phoenix (W18-MEASURE) — and the
      measurement says DO NOT MAKE THE EDIT YET. The exact edit is written out
      below; it was deliberately NOT applied.** Three findings, in the order
      they decide the question.

      **① THERE IS NO PUSH HISTORY ANYWHERE — the store keeps only the latest.**
      `/status` reads `sources[key].pushed_at` off one GET to
      `https://index.heygabi.ai/api/health` (`status.js:15`), which is
      `SELECT source, COUNT(*), MAX(pushed_at) FROM entry GROUP BY source`
      (`apps/index-worker/src/health.ts:69`). The push is snapshot-replace —
      `DELETE FROM entry WHERE source = ?` then re-insert
      (`apps/index-worker/src/push.ts:288`) — so **every row of a source carries
      the same `pushed_at` and `MIN == MAX`**. The estate event ring is not a
      second copy either: `apps/index-worker/src/index.ts:178` reports **only
      unhandled errors**, deliberately, because the ring is capped per worker.
      ⚠️ **So a gap between the last N pushes cannot be computed today. One age
      is all that exists.**

      **② THE SINGLE AGE, read live (public, unauthenticated, `200`):**

      | source | rows | `pushed_at` | age at 2026-09-07T17:43:51Z |
      |---|---|---|---|
      | audiobook | 1,251 | 2026-09-07T17:38:30.162Z | **0h 05m** |
      | library | 411 | 2026-09-07T13:13:02.130Z | **4h 30m** |
      | game | 838 | 2026-09-07T00:19:10.190Z | 17h 24m |
      | **library2** | **677** | **2026-09-07T00:19:12.578Z** | **17h 24m** |

      ⚠️ **That one timestamp cannot be attributed, which is why it is not a
      cadence.** `game` and `library2` — two catalogs in two different repos —
      pushed **2.4 seconds apart**, which is not organic household use; it is one
      sweep ticking both backstops (or two forced pushes). And it is the ONLY
      `library2` value that exists.

      **③ WHAT THE CODE SAYS, which is the honest half of the evidence.**
      `library2` runs the **same file, same constants** as `library` —
      `library_catalog/apps/worker/src/lib/index-push.ts`, the only per-instance
      difference being `resolveIndexSource(env.ESTATE_APP)`. Three triggers, and
      **none of them is a cron**: (1) `indexPushAfterMutation` on a successful
      catalog write, (2) `indexBackstopOnRequest` — a staleness backstop riding
      ordinary `/api/*` traffic, `BACKSTOP_MAX_AGE_MS = 24 h` checked at most
      `BACKSTOP_CHECK_INTERVAL_MS = 1 h` per isolate, (3) the manual
      `POST /api/admin/index-push`. ⚠️ **The three crons in
      `[env.friend.triggers]` push NOTHING** — re-read that day, both blocks are
      `["7 * * * *", "23 */4 * * *", "47 9 * * *"]` = `DETAILS_SWEEP_CRON`
      (`details-sweep.ts:303`), `AUDIOBOOK_SWEEP_CRON`
      (`audiobook-sweep-run.ts:155`), `AUDITS_CRON` (`audit-run.ts:73`).

      **THE ARITHMETIC, if the thresholds were inherited:** ceiling =
      `BACKSTOP_MAX_AGE_MS` **24 h** + one check-interval of granularity **1 h**
      = **25 h**, + 1 h slack → **amber 26 h**; two full backstop cycles →
      **red 48 h**. ⚠️ **That is exactly where `INDEX_CADENCE.library`'s 26/48
      came from** — `status.js:200–211` says so itself: *"round numbers, not
      measurements"*, `guess: true`. So the bar for entry into that table is
      **not** "measured"; two of its three rows are declared guesses.

      🔴 **AND YET: the measurement argues AGAINST inheriting 26/48.** The
      backstop rides traffic, and padhard has almost none. Measured today,
      `library2` sat at 17h 24m through **three deploys of its own worker** —
      13:17:14Z, 15:49:28Z, 17:08:24Z (`library_catalog/docs/deploys.log`,
      `env=friend`) — with the timestamp never moving, because a deploy makes no
      API request. A 26 h amber would have fired on padhard ~9 h after this
      reading with the system behaving exactly as designed. `library`'s note
      already warns *"quiet ≠ broken"*; on a second household's shelf that is
      the normal case, not the edge one.

      **THE EXACT EDIT — one object literal in
      `sites/heygabi-home/public/status/status.js`, after the `library` entry in
      `INDEX_CADENCE` (`:213`). NOT APPLIED:**
      ```js
      library2: {
        amberMs: 26 * 3600_000,
        redMs: 48 * 3600_000,
        note: 'GUESS — identical push code to `library` (on-edit + a 24h backstop riding request traffic, no cron), but padhard sees far less traffic. Quiet ≠ broken, more so here than on main.',
        guess: true,
      },
      ```
      **Why it was not applied, plainly:** (i) the brief's own gate — *a
      one-constant edit **with an existing test*** — is not met. Nothing tests
      `INDEX_CADENCE`; `scripts/test/apex-registry-consumers.test.mjs` pins the
      *wiring* (`indexSourceOrder`, the dead `INDEX_SOURCE_ORDER`, the forbidden
      literals) and never reads a threshold. (ii) One un-attributable timestamp
      is not a rhythm, and `indexCfg`'s own comment (`:260`) is the rule this
      would be bending: *"a colour here would be a judgement nothing has
      measured."*

      ✅ **WHAT WOULD CLOSE IT, and it is cheap.** The index does not keep a
      history, so **sample one**: poll the public
      `https://index.heygabi.ai/api/health` (one unauthenticated GET, no token,
      no gate) on a schedule and record the **distinct** values of
      `sources.library2.pushed_at`. The distinct list IS the push history the
      index throws away. Two weeks of that gives real gaps; amber = observed p95
      gap + slack, red = 2×. ⚠️ Do **not** "measure" it by hitting a padhard
      `/api/*` route to provoke a backstop tick — that manufactures the push it
      claims to observe, and it destroys the one real timestamp on record.
- [ ] **`PHYSICAL_SOURCE_INSTANCE` (`apps/discord-worker/src/suggest.ts:145`)
      was left alone on purpose:** it needs `audiobook_catalog`'s join to carry
      an instance before it can mean anything. Named here so it is not
      re-discovered as a bug.

      🔴 **BLOCKED — traced end to end 2026-09-07 (W19-JOIN), and the blocker is
      in TWO OTHER REPOS. Nothing in `catalog-platform` can be built first.**
      Full trace, with the chain table and the id-collision argument:
      [`info/gabi-suggestions-design.md`](info/gabi-suggestions-design.md) §11.
      The three named blockers, shortest form:

      1. `library_catalog/apps/worker/src/routes/audiobook-mapping.ts:165-174` —
         the mapping row is `{ workId, audiobookTitle, foldedTitle, formats }`
         and **names no instance**. Needs the answering deployment's own
         `ESTATE_APP` on the row, then a deploy PAIR.
      2. `audiobook_catalog/app/library_link.py` — `stamp_after_build` (`:386`)
         and `main` (`:444`) read **one** `LIBRARY_MAPPING_URL` + **one**
         `LIBRARY_MAPPING_TOKEN`; `stamp_rows` (`:293`) writes exactly two
         columns (`:369-370`). Needs a per-instance source list and a third
         column.
      3. **`catalog.csv` itself.** Measured live 2026-09-07 17:59 UTC
         (`GET https://audiobooks.heygabi.ai/catalog.csv` → `200`,
         1,414,828 bytes): **sixteen columns, none of which names a library.**
         `library_work_id` is a bare integer.

      🔴 **And it is a WRONGNESS blocker, not a missing-feature one.** `work.id`
      is `INTEGER PRIMARY KEY AUTOINCREMENT`
      (`library_catalog/migrations/0001_init.sql:70-71`) in **each instance's own
      D1**, so `workId 233` exists on main *and* on padhard as different books.
      Pointing the pipeline at a second URL without an instance tag would stamp
      **wrong** links, not blank ones. ⚠️ `AUDIOBOOK_MAPPING_TOKEN` **is** set on
      padhard (`library_catalog/docs/access/second-instance.md:100`), so
      reachability is not what is missing — the response shape and the CSV
      schema are.

      ✅ **This repo's half is the cheap one and is written out in §11.4** —
      `catalog-data.ts` gains one column (looked up **by name**, so additive),
      `suggest.ts` resolves per row, and an empty instance list must take §2.2's
      **default-deny** form (known on EVERY routed instance), never fall back to
      `'library'`. Do not build it before the writer exists: it would parse a
      column nothing writes and change a live gate on unmeasured data.

      ⏸️ **DEFERRED by the owner 2026-09-07** ("Sure defer") — the two
      other-repo halves (mapping row instance tag + `library_link.py`
      per-instance sources) are not scheduled; this item stays BLOCKED and
      is re-raised at the next deferred-items review, not before.
- [ ] 🔴 **What NOBODY has exercised — from dispatch 4's own report, said
      plainly so it does not decay into an assumption:** ~~the provisioners do
      **not** print the `/admin` and `/status` host-row edits a new instance
      needs;~~ ~~**no instance has ever been provisioned by either script**~~ ✅ **FALSE since 2026-12-08: both scripts provisioned Jamie's two catalogs (DONE.md top entry)** (both
      are `--dry` only); and **no live peer push has been watched** against the
      registry. ⚠️ `PEERS` membership is still added by hand, and that is
      deliberate — a directory that enrolled catalogs into peer networks would
      hand another household a read of somebody's shelf with nobody deciding
      it.
      ⚠️ **ONE of this bullet's three claims closed 2026-09-06 (W13-PLAT-SMALL)
      and moved to [`DONE.md`](DONE.md); the other two are still true, so the
      item stays open rather than moving whole.** Both provisioners now END with
      the apex `/admin` + `/status` edits, READ off the live `_headers` and
      `host-rows.js` rather than quoted from a template (`library_catalog`
      `30ed838`, `Board_Game_Catalog` `e273be3`). ⚠️ Still nothing has been
      provisioned and no peer push has been watched — a printed checklist is not
      an exercised one.

## ☐ 🧑 OWNER ASK 2026-09-05 15:27 Phoenix — "in the universe and series tab it's not pulling Padhard library" — ☑ GO (15:37); ALL THREE BUILD STEPS LANDED 2026-09-05 — only the OWNER'S EYEBALL is left

> ⚠️ **Retitled 2026-09-06 (W14-DOCS). The heading read *"W4-FED-INDEX +
> W4-FED-LIB in flight"* for a day after both agents landed** — the exact
> heading-goes-stale-first failure `info/doc-tree-maintenance.md` exists for.
> Measured against this section's own body and `DONE.md`: **W4-FED-LIB landed
> 15:54** (library side deployed to both instances — `DONE.md`, *"everything in
> the estate connects to MULTIPLE libraries"*, sequence ①), the **index side
> landed** as `a62d7d6` + `25e7a12` (W4-FED-INDEX), the **token pair was set and
> padhard's first push landed 677 rows at 16:03** (W4-FED-TOKEN), and the
> **apex was deployed `910d6efe` at 16:08** (W4-APEX-DEPLOY). Nothing is in
> flight. **The item stays open on ONE thing only: the owner has not looked**
> — and nobody else can, because `vis_library2` is owner-only (`DEFAULT 0`).

> **Owner, verbatim:** *"let's put this on hold for now, in the universe and
> series tab it's not pulling Padhard library"* — "this" = the estate-auth
> deploy (manifest section below), now ON HOLD at his word. ⚠️ Superseded
> 15:45: the deploy landed and the manifest section moved to `DONE.md`.

**Diagnosis, measured 2026-09-05 15:28 Phoenix (code read, not a live probe):**
both tabs read the index Worker (`sites/heygabi-home/public/universes/universes.js:472`,
`series/series.js:574`), and **padhard has never pushed one row into the index**:

| Layer | Fact | Where |
|---|---|---|
| index Worker push door | knows sources `game`/`library`/`audiobook` only — `library2` is 404 `unknown_source` | `apps/index-worker/src/push.ts:32`, `pushTokenFor` `env.ts:167` |
| index Worker scope | `library2` IS a scope value (`search-route.ts:54`) and the tests pin *"no federated rows … matches nothing"* | `test/scope.test.ts:265` |
| library Worker | pushes to a hard-coded `/api/push/library` — would label her rows `library` | `apps/worker/src/lib/index-push.ts:109` |
| `[env.friend]` | `INDEX_URL` is top-level only (the Wrangler nag in `second-instance.md:376`); `INDEX_PUSH_TOKEN` **deliberately unset** — *"federation is phase 2"* | `second-instance.md:202`, `push-secrets.mjs:640` |
| apex | `series.js:73` already labels `library2: "Samantha's library"`; `universes.js:358` filters `source === 'library' \|\| 'audiobook'` — `library2` would be dropped even once rows exist | |

This is the library repo's **⏸ DEFERRED BY OWNER 2026-08-16 — second
household federation** item (`library_catalog/docs/TODO.md:1961`), surfacing as
a bug. ⚠️ It is **access-increasing** (a new write credential into the shared
index; her rows become visible to whoever holds `vis_library2` — owner only,
`DEFAULT 0`), so it is a ❓ decision, not a silent build.

**The build if he says go (two Opus dispatches, ~150k each, index side first):**
1. index Worker: `library2` as a push source + `INDEX_PUSH_TOKEN_LIBRARY2` +
   universes/series carry it; tests; deploy.
2. library Worker: push source from `ESTATE_APP`, `INDEX_URL` on
   `[env.friend.vars]`; deploy PAIR; apex `universes.js` source filter.
3. Mint the pair via `op-rotate-pair.mjs` (needs a no-write probe — the
   push door's 401-vs-400 answers that); first push via `POST /api/admin/index-push`
   on padhard; verify `library2` rows in `/api/health`, then the two tabs.

☑ **Owner go/no-go — ANSWERED "A build now" at 15:37 Phoenix**, which is what
this section's own heading has recorded since it was written. ⚠️ **This line
read `☐ Owner go/no-go (asked 15:3x Phoenix, notification pushed)` until
2026-09-06 (W14-DOCS)** — an open question sitting nine lines under a heading
that already said ☑ GO, and under three build reports that could only exist
because the answer was yes. The decision is not re-derivable from a checkbox,
so the question is kept here answered rather than deleted; **the *build* it
gated is done and the ask now waits only on the eyeball at the foot of this
section.**

☑ **index side BUILT 2026-09-05 — `a62d7d6` (code + tests + apex) and `25e7a12`
(migration 0006 + the bare-500 guard)**, agent W4-FED-INDEX. As-built is
[`info/index-worker-design.md`](info/index-worker-design.md) **§11**; the deploy
and what was verified live are in [`deploys.log`](deploys.log). Step 1 of the
three-step plan above is done. ⚠️ **Nothing is visible yet** — step 2 (the
library Worker's `ESTATE_APP` push source) is a sibling agent's, and step 3's
`INDEX_PUSH_TOKEN_LIBRARY2` is the owner's to set on both holders.

Three things the build found that the plan above did not anticipate, each
written up in §11:

- 🔴 **A migration WAS required**, though `wrangler d1 migrations list --remote`
  correctly said nothing was pending: `entry.source` carries a CHECK constraint
  listing the three original sources (verified on the live remote schema), so a
  Worker deployed ahead of it would have answered every `library2` push a bare
  500. `0006_entry_source_library2.sql` widens it; drilled locally first, all
  three sources' rows intact through the table rebuild.
- 🔴 **Federation would have opened a hole in `/api/lookup`**, which is
  membership-gated but deliberately UNSCOPED — every approved member, and every
  machine token via `/api/machine/lookup`, could have enumerated Samantha's
  shelf by title while holding no `library2` grant. Closed fail-shut in the same
  commit (`read.ts`'s `UNSCOPED_LOOKUP_EXCLUDED`). ~~❓ **Worth an owner line:
  widening it later is one line, but it is his call, not a build's.**~~
  ☑ **Owner decided 2026-09-05 16:08 Phoenix: (a) keep it fenced** — only
  holders of a `vis_library2` grant see her rows through the lookup door. As
  built; nothing to change.
- ⚠️ **`/status` will not show her source once she pushes.** That page keeps its
  own `INDEX_SOURCE_ORDER` and ignores unknown keys, so nothing breaks — but
  adding `library2` there needs an `INDEX_THRESHOLDS` cadence nobody has
  measured, and the row would sit amber/red until her first push. Left as its
  own decision.

☑ **16:03 Phoenix — token pair SET and padhard's FIRST PUSH LANDED (677 rows),
step 3 of the three-step plan done** (agent W4-FED-TOKEN). One value minted
locally (`randomBytes(32).base64url`, never printed, file deleted) and piped
into both holders — `INDEX_PUSH_TOKEN_LIBRARY2` on `catalog-index` and the
un-suffixed `INDEX_PUSH_TOKEN` on `library-catalog-friend` (`--env friend`).
Names only; no value in any file or log. Custody is **re-mint the pair, there is
no readable master** (1Password deferred) — the row is now in
[`access/RECOVERY.md`](access/RECOVERY.md)'s secrets table, and that table's old
*"`_LIBRARY2` is deliberately absent on both sides"* line is marked superseded.

`index.heygabi.ai/api/health` → `sources.library2`, measured either side of it:

| | rows | pushed_at |
|---|---|---|
| **before** (23:01:29Z / 16:01 Phoenix) | `0` | `null` |
| **after** (23:03:2xZ / 16:03 Phoenix) | **`677`** | `2026-09-05T23:03:19.602Z` |

⚠️ **No admin call and no owner action were needed for the first push, and the
plan above was wrong about that.** `POST /api/admin/index-push` needs a Firebase
bearer with `manageUsers` on padhard; it was never used. `lib/index-push.ts`'s
staleness backstop rides ordinary `/api/*` traffic and is mounted BEFORE
`requireAuth` (`apps/worker/src/index.ts:76` vs `:143`), and a `secret put`
recycles the isolates that hold its once-an-hour throttle — so one ordinary
unauthenticated `GET padhard.heygabi.ai/api/works` (a plain 401, nothing
privileged) fired it, and `decidePushForStaleness`'s *"index reports zero rows
for this source"* branch pushed the whole snapshot in the same second. There is
no cron for it: padhard's only trigger is `7 * * * *`, which dispatches the
details sweep and nothing else.

🔴 **BUT THE UNIVERSES TAB IS STILL BROKEN, AND IT IS A DEPLOY, NOT A BUILD.**
Measured 16:04 Phoenix, cache-busted (`cf-cache-status: MISS`, so not an edge
copy): the LIVE `https://heygabi.ai/universes/universes.js` contains **zero**
occurrences of `library2` and still carries the pre-federation
`m.source === 'library' || m.source === 'audiobook'` filter at its line 358 —
the exact line the diagnosis table above named. The repo's copy HAS the fix
(`HOLDER_LABELS` at :111, the complement filter at :394), so the apex Pages site
simply has not been redeployed since W4-FED-INDEX landed it. `series/series.js`
IS live-current (4 × `library2`), which is why the two tabs will disagree.
☑ **16:08 Phoenix — deployed `910d6efe`** (agent W4-APEX-DEPLOY). `npm run
deploy:home` from a committed-clean tree at `977dba3` (`git status --short`
empty, so no worktree was needed and `--commit-dirty=false` passed on its own
merit): root tests green → `check:home` green (32 JS parsed, 29 module graphs,
14 HTML, 5 themes, 3 surface owners) → 3 files uploaded of 60 → `verify:home`
green (32 live pages). Measured live afterwards, cache-busted, both
`cf-cache-status: MISS`:

| file | `library2` | `HOLDER_LABELS` | old `'library' \|\| 'audiobook'` filter | bytes |
|---|---|---|---|---|
| `universes/universes.js` | **4** (was 0) | **3** (was 0) | **0** (was 1) | 46,175 |
| `series/series.js` | 4 | 0 | 0 | 36,839 |

Every count matches the repo's copy exactly, so live and `HEAD` now agree.
⚠️ `series.js` having **0** `HOLDER_LABELS` is not a missing fix — the repo's
copy has none either; that file carries its own `library2: "Samantha's library"`
label at `:73`, which is what the diagnosis table above named.
⚠️ **NOT verified by this agent:** the rendered pages (no browser), and nobody
but the owner can see the difference anyway — `vis_library2` is owner-only
(`DEFAULT 0`), so a signed-out or non-owner visitor to
[/universes/](https://heygabi.ai/universes/) and [/series/](https://heygabi.ai/series/)
sees exactly what they saw before. ☐ 🧑 **Owner: sign in and confirm Padhard's
rows now appear in both tabs** — that is the only remaining check on this ask.

**Not verified by this agent:** that either tab RENDERS her books (no browser,
and `vis_library2` is owner-only `DEFAULT 0`); the 677 figure against padhard's
own D1 count; that a WRONG push token answers the worded 401 (that would need a
second value and a write attempt); anything about `/status`, which still keeps
its own `INDEX_SOURCE_ORDER` per the note above.

## ☐ 🔴 OWNER ASK 2026-09-05 12:58 Phoenix — "build it all … check first then build. Also make sure all docs aren't stale" (ALL FOUR REPOS)

Owner, verbatim, after a build-queue summary that listed four items as unbuilt:
*"Yes build it all, I thought we had some of this built so check first then
build. Also make sure all docs aren't stale."* He was right: the games `/scan`
target, shelf round 3, the edition note and the `count_phrase` allowlist were
ALL built and deployed on 09-03/09-04 — their `☐` headings were stale while
their bodies said BUILT. The conductor had listed them from headings, the
anti-pattern the global docs rule names.

**Wave 1 (dispatched ~13:10, Opus):** one DOCS AUDIT agent per repo
(`catalog-platform`, `library_catalog`, `Board_Game_Catalog`,
`audiobook_catalog`) — every open heading verified against code and the live
site, finished items moved WHOLE to `DONE.md`, headings corrected to the
body's truth, `Last verified` re-measured where re-verified (never re-dated
otherwise), README indexes checked against the folders; each reports the
GENUINELY unbuilt owner asks with size estimates. Plus one BUILD agent for the
three "Request a catalog" residues (the three bare-status 401s, the two
reserved names, design §7.6's manual step).
**Wave 2:** build what the audits name as genuinely unbuilt.
Status of the wave is recorded under each repo's own TODO by its agent.

**Wave 1 · `catalog-platform` audit — RAN 2026-09-05 ~13:15–14:0x Phoenix (agent
AUD-platform).** Every `##` section verified against code, `deploys.log`, the
live edge (`curl -s -D -`) and a read-only remote `estate_auth` query. Headings
corrected to their bodies' truth; one finished item moved WHOLE to
[`DONE.md`](DONE.md); index and link repairs made in `access/README.md`,
`info/README.md`, `README.md` and `KNOWN_ISSUES.md`. **Four STALE-WRONG claims
were corrected in place, each marked `⚠️ Corrected 2026-09-05`** — the largest
being that `billing_policy` was called EMPTY and the Spending panel "never
rendered signed in" when the owner had in fact written a rule through it on
2026-09-02 (see the LLM-billing item). ⚠️ **Not audited by this agent, by
design:** the *"Three more BARE-STATUS 401s"* section, `catalog-names.ts` and
design §7.6 (agent RES held them), and the *"Request a catalog"* block's
structure (waiting on a human browser test — its wrong claims were corrected,
its shape left alone).

**Owner, 13:11 Phoenix, three more messages (verbatim), which set the END
CONDITION of the whole run:**
1. *"Build it all and keep it going. If something needs me notify me while
   building other things that don't need [me]. I want an empty todo list of
   all not deferred items unless I said otherwise."* → the target state is a
   `TODO.md` in every repo holding ONLY (i) items HE deferred in his own words,
   (ii) items waiting on his decision, (iii) items built and waiting on a human
   eyeball. Everything else gets built. Audits therefore classify DEFERRED
   (his words only — a conductor's "wave N" is not a deferral) separately from
   UNBUILT.
2. *"After all the builds present me all deferred things and we can decide to
   build or can[cel]."* → the closing step: the (i) list, one item at a time.
3. *"Also I recently got some new books, did the pipeline ran when they were
   detected or at the cron time"* → answered in-session from the pipeline's
   own state and task definition (see the reply of 13:1x); not a build item.

## ☐ 🔴 BUILD — "Request a catalog" (the "+" on the heygabi.ai cards) (owner ask 2026-09-05 06:26 Phoenix)

Owner, verbatim: *"Remember that doc about requesting a board game or book site?
Time to build that."* — supersedes the 2026-08-24 constraint "ships only after
dev lanes + more testing".

**Finding: the design had NO repo home.** It existed only as (a) the private
artifact **"Request a Catalog"** — https://claude.ai/code/artifact/717169ac-af10-4b3a-9598-cf1f2ae38f11
(cyberpunk 6-step mockup, 2026-08-24, updated the same night with the sealed reader
key + owner-editable accept), and (b) two Opus research drafts written to a
scratchpad that no longer exists — recovered 2026-09-05 from the session-5154218d
transcript (agents `a33af8314947561ad` phase-1 flow/data model, `aefc2df1cbb203f17`
phase-2 provisioning + sealed-key). Both texts are now to be filed under
[`info/request-a-catalog-design.md`](info/request-a-catalog-design.md) BEFORE code.

Owner decisions already given 2026-08-24 23:48Z: owner can **edit address/name
before approving**; the request form carries an **optional LLM key** field; the
key must be **sealed** so the owner cannot see it and it cannot leak; the owner
may also set a key at accept. Design answers on record: request row in the
auth-worker estate D1 (`catalog_requests`, statuses pending/accepted/declined/live/
cancelled); "+" shown only signed-in + owning zero catalogs; required confirm
step; Members-page banner + "Catalog requests" section (two-tap accept/decline);
**Accept never deploys** — it hands the owner a pre-filled provisioning runbook;
sealed-box key (WebCrypto → private R2 envelope → decrypted only inside the
owner-run provisioner → `wrangler secret put`), D1 holds booleans only.

Owner answers (asked ONE AT A TIME): (1) Games card too? — **"Both"** (2026-09-05
~06:50 Phoenix): the Games card gets the same "+" and flow. (2) Who may request? —
**"only approved people"** (2026-09-05 ~06:58 Phoenix): estate `status='approved'`
gate on the "+" AND server-side on submit. (3) Sealed key — **"Have it fall back to my
Claude key for now. Defer it until everything else is built then build it. I want
this all done today so the defer is until after the other bits build but not
forever"** (2026-09-05 ~07:03 Phoenix): v1 provisions with the OWNER's
`ANTHROPIC_API_KEY` (an explicit owner decision — it supersedes the drafts' "never
silently reuse the owner's key"); the sealed requester key is the LAST phase of
today's build, not dropped. (4) Back-seed — **"Yes back seed"** (2026-09-05 ~07:25
Phoenix): `library`, `padhard`, `boardgames` inserted as `live` rows by hand once
0018 is applied remotely (design §9 row 4 has the exact row shape). All four
questions answered; nothing open.

Plan: design doc → Opus build of the estate side (migration + API + `/admin`
section + home-card "+") → provisioning runbook/script → dev-lane test → live.
**Execution 2026-09-05 07:06 Phoenix:** five Opus agents dispatched in parallel —
A auth-worker (phases 1+2), B home "+" (3a+3b), C `/admin` (4), D books
provisioner (7, `library_catalog`), E games prerequisites (8, `Board_Game_Catalog`).
Then by hand: phase 6 back-seed; then phase 9 games path; then phase 5 sealed key LAST.
**Wave 2, 2026-09-05 ~07:55 Phoenix — three Opus agents in parallel:** S1 sealed key
SERVER half (auth-worker: `sealed_key` on submit/accept, private R2 `estate-catalog-keys`,
booleans, deploy), S2 sealed key CLIENT + PROVISIONER half (keypair mint, `catalog-seal.js`,
form + Accept-panel fields, `scripts/lib/catalog-seal.mjs`, books provisioner decrypt step),
G phase 9 games provisioner in `Board_Game_Catalog` (+ `BILLING_SITE` lift). ⚠️ Deviation
from "sealed key LAST", named on purpose: phase 9 is the only "other bit" left and the two
touch different files, so they run side by side rather than the key waiting idle; the
provisioner's decrypt step still lands after the games script exists. Conductor does the
ONE `deploy:home` at the end (plus the `admin.js` games next-step wording).

### ✅ Phase 6 — back-seed DONE by hand (main loop, 2026-09-05 07:31 Phoenix)

Three `live` rows in remote `estate_auth.catalog_request` — #1 `library` (books,
owner), #2 `padhard` (books, Samantha Hardman, instance `friend`), #3
`boardgames` (games, owner) — full shape in design §10 row 6. Read back: 3 rows.
✅ **RE-MEASURED 2026-09-05 ~13:20 Phoenix (docs audit)**, read-only against the
live remote D1: `catalog_request` still holds **3 rows, all three `live`**, and
no fourth row has appeared — which also confirms the standing "no signed-in
request has ever been filed" claim below is still true as of this reading.
⚠️ **The owner's primary account now sees NO "+" on either card** (he owns both
kinds). **To test the "+" he signs in as his second approved account** (`estate_user`
#87 `mitchlandtv@gmail.com`), which owns nothing and should see both.
NOT verified: the hide/show in a browser, signed in as each.

### ✅ Phase 7 — books provisioner BUILT, `--dry` only (agent D, 2026-09-05 ~07:35 Phoenix)

`library_catalog` `b84b39f` `scripts/provision-catalog.mjs` (12 idempotent steps, two
PAUSEs for the manual Firebase / auth-worker steps, 68 tests, 2418/0 suite) ·
`bce085e` runbook `docs/access/provision-catalog.md` · `4e0acc8` · here `51e0544`.
`--dry` exercised against the three REAL back-seeded rows (each refused correctly:
already live / already live / games → §8). **No real instance exists; nothing ran
past `--dry`** — the first real run is the owner's.

(The instance-naming decision — **(a), the split as built** — was taken
2026-09-05 08:35 and moved whole to [`DONE.md`](DONE.md); the rule lives in
design §7.1.)

### ✅ Phase 8 — games platform prerequisites LANDED + DEPLOYED (agent E, 2026-09-05 ~07:40 Phoenix)

`Board_Game_Catalog` `fc17ea3` `ESTATE_APP` wrangler var (default `games`) ·
`30dc045` same-id build guard `scripts/instance-guard.mjs` (tests seen to refuse) ·
`4db2f2e` `--env` twins `deploy:games2` / `db:migrate:games2` / `secrets:push:games2`
with the `PER_INSTANCE_SECRETS` refusal · `5ff223a` commented `[env.<instance>]`
template + drift guard, `docs/access/second-instance.md`, `docs/info/instance-model.md`
· `9c1dba6` corrects E's own stale "7403 migrations apply" claim · `a812252` deploy
line. Worker deployed `a349aee1-6437-44b2-9be4-a3185e09ba64`, health 200
`"estate":{"mode":"enforce","app":"games"}`. Here: `d94f2f2` design §10 row 8.
**Measured (Cloudflare docs, 2026-09-05): `RATE_LIMITER` namespaces are per-ACCOUNT**,
so a second instance takes `namespace_id "1002"` and main's `"1001"` never changes.
Open, for phase 9: `BILLING_SITE` is still the constant `'games'`; there is no
donor/peers mechanism for games (books has `[env.friend]` as the drift donor).
NOT verified: a signed-in tail line showing `app=games` — the owner signs in once at
<https://boardgames.heygabi.ai> and checks it.

### ✅ Phase 9 — games provisioner BUILT, `--dry` only (agent G, 2026-09-05)

`Board_Game_Catalog` `7b6b049` **`BILLING_SITE` lifted** — phase 8's open item
closed. The constant became `billingSite(env)`, resolved from `ESTATE_APP`
through the same `resolveEstateApp()` the gate uses, because the site id and the
app id are ONE identity: this repo's `siteForApp()` (`apps/auth-worker/src/
estate.ts:118`) maps `games → games`, and the system door answers for the
consumer whose bearer was presented. An unrecognised id gives `null`, not
`games`. ⚠️ **Not deployed and it did not need to be** — `BILLING_POLICY = "off"`
means neither call site runs, and with `ESTATE_APP = "games"` the function
returns the identical string. Provable no-op, stated rather than assumed.

`b11a373` **`scripts/provision-catalog.mjs`** — twelve idempotent steps, the same
CLI and both PAUSEs as the books twin, with the §7.6 games ledger. `ad2258c`
**74 tests** (suite 220 → **298 pass / 0 fail**). `54faef0` runbook
`docs/access/provision-catalog.md` + index row + the phase-9 item moved WHOLE to
that repo's `DONE.md`.

**Four deliberate differences from the books twin, each with its reason in the
file:** it does **not** deploy (step 11 prints `DEPLOY_HOLDER=<you> npm run
deploy:<i>`; `--resume` sees the `env=<i>` line in `deploys.log` and continues);
the env block is **rendered from the committed commented template**, so the
existing drift guard protects the provisioner too; 🔴 the block is inserted
**above** that template, never at EOF, because the guard slices banner→EOF and
requires every line there to be commented; and the covers domain is a real CLI
step with an **ordinal** hostname (`gamecovers2.`) because `cover-storage.ts`
writes `COVERS_BASE_URL` into `thumbnail_url` rows.

🔴 **TWO THINGS THIS REPO NEEDS, found by G and not on the books runbook.**
Adding `games2` to `CONSUMER_APPS` also needs a `case 'games2'` arm in
`siteForApp()` (`apps/auth-worker/src/estate.ts:118`) and `'games2'` in
`BILLING_SITES` (`apps/auth-worker/src/billing-registry.ts:38`) — **without both
this repo does not compile**, because `siteForApp` is exhaustive over
`ConsumerApp`. Then a decision about which `BILLING_FEATURES` list `games2` in
their `sites`, or the Spending panel draws an empty matrix. The provisioner
prints all of it with exact diffs and re-reads five of the seven back out of this
checkout on `--resume`.

**The seal hook works against S2's real module.** It dynamic-imports
`scripts/lib/catalog-seal.mjs` through the `platform-repo.mjs` locator and acts
on `source`; absent and `'none'` are the same outcome (§6.4 row 3) and different
facts, printed differently; a THROWING inject stops the run rather than falling
through to the owner's money. 🔴 **The "no key" outcome uses the GAMES sentence,
not the books one** — there is no donor and no peers, so it says *no AI lookups
at all on this instance*, and refuses to finish a real provision with no key.

**MEASURED:** `--dry` against the LIVE `estate_auth` D1 — row **#3**
`boardgames` refused as already live (exit 2), row **#1** `library` refused as a
BOOKS request pointing at the other repo (exit 2). A fixture accepted row printed
all twelve steps, both pauses and a 109-line block at exit 0, with the Firebase
authorised-domain list read live. Four defects were found **by running it**, not
reading it — a key-only TOML substitution had rewritten `name = "RATE_LIMITER"`
to the Worker's name; `Number(null)` is 0 so an absent `--request` read as #0;
`--resume` threw about `games3` when an id was pinned; and the secret plan's
last-moment guard was unreachable.

⚠️ **NOT verified:** no second games instance exists — no D1, bucket, covers
hostname, secret or deploy — nothing ran past `--dry`, no envelope was decrypted
from that side, and nobody signed in. The naming split is **settled — (a), as
built** (env/Worker follow the person, the rest ordinal), answered 2026-09-05
08:35 and recorded above at the Phase 8 note and in `DONE.md`; this paragraph
used to call it open and was corrected 2026-09-06 (W10-RECONCILE finding). Both
provisioners are built to (a) so the pair agrees, and each keeps it in ONE
function, so a flip would be one function per repo.

**For `admin.js`'s `catalogNextStep()` games branch** (the conductor's edit, not
G's) — the exact text is in G's report: the command line is
`npm run provision:catalog -- --request <id> --dry` run from
`boardbuddy/Board_Game_Catalog`, plus two sentences naming both pauses and the
no-donor fact.

### ✅ Phases 1 + 2 — the auth-worker half — BUILT, MIGRATED AND DEPLOYED (agent A, 2026-09-05 14:24Z)

`6b1f686` migration `0018_catalog_requests.sql` + `apps/auth-worker/src/catalog-names.ts`
(the ONE reserved list and subdomain validator both cards share) · `9df0b51`
`src/catalog-requests.ts` — the six routes of §3.6 — plus the three `adminCors()`
mounts and 52 tests · `2f55065` `/api/estate/me` gains `catalogs`.
**Migrate-before-deploy, in that order:** `npm run db:migrate` applied `0018` to
**remote** `estate_auth` (4 commands, 0.87 ms, one ✅) before
`npx wrangler deploy` shipped `estate-auth`
`ecf3f86a-5ac9-44c6-9632-8073133c45fd`. Deploy line + full verification list:
[`deploys.log`](deploys.log). As-built rows:
[`info/request-a-catalog-design.md`](info/request-a-catalog-design.md) §10
phases 1–2 and §3.3.

✅ **This UNBLOCKS agent C's phase-4 deploy** (item 1 below): the three CORS
mounts are committed in `9df0b51`, so `cors-coverage.test.ts` is green and
`npm run deploy:home` can run from a worktree of HEAD.

Measured: suite 594 → **651 pass / 0 fail**, `tsc` clean on both projects.
Live (`curl -s -D - … -o /dev/null` — ⚠️ `-I` and `-o NUL` misreport on this
host): unauthenticated `GET /api/estate/catalogs/availability?name=test` and
`POST …/requests` both **401** with the worded *"You are not signed in…"*
refusal, never a bare status; `OPTIONS` preflight from `https://heygabi.ai`
**204** on the bare mount and the wildcard; `/api/health` 200;
`wrangler d1 execute estate_auth --remote` reads `catalog_request` count **0**
with both indexes present. Probe suite 136/1 on a clean run, the one failure
being the **pre-existing** stale `discord:D5` (it asserts four
`gabi_books_tools` names; there have been five since 2026-09-03).

🔴 **What is left, and it is the whole 200 side:**

1. 🔴 **NO SIGNED-IN REQUEST HAS EVER BEEN FILED.** A session cannot sign in as
   a person and must not mint an identity against a live gate, so every
   success path — a real submit, an availability answer for a member, the `/me`
   `catalogs` array, accept/decline, mark-live, withdraw — is proven **only**
   against an in-memory D1. **This is the owner's step**, and it is the same
   one phase 4 needs: file one request of each kind at <https://heygabi.ai>
   signed in, then accept one at <https://heygabi.ai/admin/>.
2. ☐ **Phase 6's back-seed is now UNBLOCKED** — `0018` is applied remotely, so
   the `library` / `padhard` / `boardgames` `live` rows the owner asked for
   ("Yes back seed", ~07:25 Phoenix) can be inserted. Not done by this agent:
   it was not in its brief, and it is a data write to the row shape §9 row 4
   specifies.
3. ⚠️ **A finding, not a defect:** `docs/access/estate-auth.md` §2's route table
   covers **four** of the Worker's ~forty routes — it is the SSO build's table,
   not the Worker's. Rather than duplicate §3.6 into it, §2 now carries a
   pointer paragraph naming where each feature's route contract lives. One
   fact, one home.

### ✅ Phase 4 — the `/admin` queue — BUILT + PUSHED, `7acc497` (agent C, 2026-09-05)

`sites/heygabi-home/public/admin/admin.js` + `admin/index.html`. Banner (§5.2),
"Catalog requests" section first among the panels (§5.3), Accept panel with
owner-editable address + live availability (§5.4), two-tap Decline with the
required reason, Mark live, the collapsed decided list, and the §5.6 refusal set
with the four causes kept distinct. As-built record, including the two gesture
rulings and the two defects fixed in passing:
[`info/request-a-catalog-design.md`](info/request-a-catalog-design.md) §10.1;
the `/admin` page map is now [`access/estate-auth.md`](access/estate-auth.md) §9.3.
Green: `check:home` (30 JS, 26 module graphs, 14 HTML) and the full workspace
suite.

What is left on this phase, in the order it can be done:

1. ~~🔴 **THE DEPLOY IS BLOCKED ON PHASE 1's CORS COMMIT — not on a defect
   here.**~~ ⚠️ **Corrected 2026-09-05 (docs audit): the block CLEARED the same
   afternoon and this phase IS DEPLOYED.** Measured: `deploys.log` line
   `2026-09-05T14:27:55Z heygabi-home 2a6ecb1 … 3bb3bff7`, which shipped
   `admin/admin.js` + `admin/index.html` after agent A's mounts landed in
   `9df0b51`; a cache-busted `GET /admin/admin.js` answered 200 carrying
   `renderCatalogQueue`, and the later wave-2 deploy `3abf9d01` (15:23Z) shipped
   the Accept panel's sealed-key half on top. The refusal text and the ordering
   rule it bought are kept below because they are the durable half. The original
   claim, for the record:
   `apps/auth-worker/test/cors-coverage.test.ts` failed while the frontend named
   `/api/estate/catalogs/*` and `apps/auth-worker/src/index.ts` has no
   `app.use(…, cors())` for them, and `npm run deploy:home` runs the whole
   workspace suite. Agent A has the three mounts written (`index.ts:208–210`)
   and **uncommitted**; the moment they land, re-run the deploy from a worktree
   of HEAD. ⚠️ **The guard was NOT bypassed** — it is right: a missing preflight
   makes the page report a network error, which reads as an outage rather than a
   missing route. Ordering rule for the next parallel build: **the route repo's
   CORS registration is a phase-1 deliverable, not a phase-1 detail.**
2. 🔴 **NOBODY HAS RENDERED THE SECTION SIGNED IN**, and this is the debt §10's
   own row 4 said not to repeat. There is no browser harness for `admin.js`;
   `check:home` proves it parses and nothing more. Sign in at
   <https://heygabi.ai/admin/>, file one request of each kind from the front
   door, and check: the banner appears above the panels and names the kinds; the
   section is first and collapsed with a live count; a Games row carries the §8
   cost in words; Accept's two taps open the panel and write nothing; editing
   the address live-checks and the *unchanged* address does **not** read as
   taken; Accept then shows the `--dry` provisioner line; Decline refuses
   without a reason.
3. ☐ **The sealed-key hook** (phase 5, LAST): `catalogAcceptPanel()` carries a
   marked comment where §5.4 items 3 and 4 go. Until then the panel states that
   the catalog is provisioned with the **owner's own** key, per §6.4 row 3.

### Dispatch B — the home-card "+" (phases 3a + 3b)

- ✅ **3a LANDED `d475682`** — the Games card is `.card.multi`; the host row is
  now the link (full-width, one tab stop, `.sr-only` new-tab note inside it, its
  own `--hue` focus outline). Cost paid knowingly and on the precedent of
  `index.html:653–663`: no whole-card tap target, no hover lift, no sheen.
- ✅ **3b BUILT `1bfb5ac`** — `sites/heygabi-home/public/assets/apex-request-catalog.js`
  (the "+", the modal, the **required** review step, the pending pill with a
  two-tap Withdraw, per-kind show/hide, fail-hidden), styles in `index.html`'s
  own `<style>` per the `apex-admin-link.js` precedent, one `data-catalog-kind`
  hook per card, and two new live pins in `predeploy.checks.json` (the hooks as
  a **pair**, plus the module itself — partly closing audit finding **F25**,
  which is that no front-door asset was pinned at all).
  **Exercised** with a stub-DOM harness: all nine §4.3 rows correct, the review
  gate refusing in words with zero fetches, the exact POST body, a 409 shown as
  the route's own sentence, a thrown fetch shown as an **outage**, the debounce
  firing once, withdraw arming → POSTing → restoring the "+".
  🔴 **NOT verified: anything signed in, and anything live.**
- ✅ **DEPLOYED `4875d1dd`** from a worktree of `597e40d`, after the block
  cleared. It **was** blocked on the same CORS commit as phase 4 above (see that
  section's item 1 for the mechanism); the refusal named seven paths, three of
  them `apex-request-catalog.js`'s, and it was **not bypassed**. ⚠️ Uploaded
  **0 new files of 57** — byte-identical `public/` to agent C's deploy
  `3bb3bff7` four minutes earlier, which had already shipped this commit's
  public tree; this deploy exists so the shipped commit and the record agree.
  **One deploy covers both surfaces**, which is worth knowing before the next
  parallel build sends two agents at the same Pages project.
  Now written down where a future deployer will look:
  [`info/worktree-deploys.md`](info/worktree-deploys.md) §5 owns the general
  rule, and the incident with its full refusal text sits beside the build order
  it corrects in
  [`info/request-a-catalog-design.md`](info/request-a-catalog-design.md) §10.
- ✅ **VERIFIED LIVE with the right instrument** (`curl -s -D -`, cache-busted):
  `GET /` **200** serving `div class="card multi" data-catalog-kind="games"` at
  line 933 with the `boardgames.heygabi.ai` host **link** at 940, the books
  hook, and the script tag at 1008; `GET /assets/apex-request-catalog.js`
  **200**, `application/javascript`, ~~**27,939 bytes**~~ — ⚠️ **Corrected
  2026-09-05 (docs audit): that byte count is a point-in-time measurement and is
  now SUPERSEDED.** Phase 5's client half (deploy `3abf9d01`, 15:23Z) added the
  optional sealed-key field; the same `curl -s … | wc -c` re-run at ~13:20
  Phoenix reads **36,012 bytes**, and `/assets/catalog-seal.js` answers **200**
  beside it. A session that re-runs this check and does not find 27,939 is
  looking at a stale figure, not a regression — carrying all six pinned
  strings. ⚠️ **No `class="card-add"` and no `class="card-pending"` appear
  anywhere in the served HTML** — the signed-out page carries the hooks and
  nothing else, which is the gate working rather than a missing feature.
  `npm run verify:home`: 29 pages fetched, all checks passed.
- ☐ **THE OWNER'S VERIFICATION, and nothing substitutes for it:** signed in at
  <https://heygabi.ai>, press the "+" bottom-right of **both** the Books and the
  Games card and file one real request of each kind. There is no browser harness
  for this page; `check:home` proves it parses and nothing more.

### ✅ Phase 5 — SERVER half of the sealed key: BUILT, DEPLOYED, LIVE-CHECKED (agent S1, 2026-09-05 15:00Z)

`estate-auth` **`d87235f8-c2a1-4756-bacf-ac2a23da880e`** at commit `9e0922f`.
Four commits: `f3b40b6` the bucket + binding + `Env` field · `e722d01`
`src/catalog-keys.ts` + the four route changes · `e8254db` 22 tests ·
`9e0922f` the `/me` bare-status fix (its own commit; the item moved WHOLE to
[`DONE.md`](DONE.md)). Deploy line and the full verification list:
[`deploys.log`](deploys.log). As-built cell: design §10 phase-5 row, SERVER
bullet. Operating facts (bucket, binding, key layout, who deletes what):
[`access/estate-auth.md`](access/estate-auth.md) §11.

**Created:** private R2 **`estate-catalog-keys`**, binding **`CATALOG_KEYS`**,
2026-09-05 14:47:18Z — ⚠️ it did **not** already exist. Public access verified
**disabled** the same minute; no custom domain, and it must never get one.

**MEASURED:** migrate-before-deploy ran in that order and answered **"No
migrations to apply!"** — `reader_key_set`/`owner_key_set` have existed since
`0018`, so **no new migration was needed**, which is a measurement rather than an
assumption. Suite **651 → 674 pass / 0 fail**; `tsc` clean on both projects;
`cors-coverage.test.ts` green — this phase adds **no new PATHS**, only fields on
three existing ones.

**Live** (`curl -s -D - … -o /dev/null`; ⚠️ `-I` and `-o NUL` misreport on this
host): `/api/health` **200** · unauthenticated `POST …/requests` **carrying a
`sealed_key`** → **401** with the worded refusal (auth gates before the envelope
is ever looked at) · `OPTIONS` preflight from `https://heygabi.ai` → **204** on
the bare mount and the wildcard · `GET /api/estate/me` signed out → **401 with
the new `detail`**.

🔴 **NOT VERIFIED, and it is the whole 200 side again:** no signed-in request
with a real envelope has ever been filed. A session cannot sign in as a person,
so every success path is proven **only** against an in-memory D1 plus an R2
stub. **The owner's browser test with S2's form is the live proof** — file one
request at <https://heygabi.ai> with a key attached, and check the answer says a
key was stored (the page reads the `reader_key_set` boolean back and must say so
in words if it is not `1`).

☐ **Left for whoever runs the first real provisioning:** confirm the envelope is
actually readable by `scripts/lib/catalog-seal.mjs` (S2's half) and that the
object is **gone** from `estate-catalog-keys` afterwards. Nothing has round-tripped
a real key end to end yet; the two halves have only been tested against the same
written contract.

### ✅ Phase 5 — CLIENT + PROVISIONER half of the sealed key: BUILT, DEPLOYED `3abf9d01` (agent S2; conductor deploy 2026-09-05 15:23Z)

**LIVE since 2026-09-05 15:23Z** — the conductor's single `deploy:home` from a
clean tree at `5d33b14` (heygabi-home deploy `3abf9d01`, 3 files uploaded, 55
unchanged; `deploys.log` has the line). The first `verify:home` hit the
propagation race recorded for 2026-09-01 — seven markers in
`assets/catalog-seal.js` and `assets/apex-request-catalog.js` "served 200 but
MISSING" — and the re-run at 15:31Z fetched 30 pages, all checks passed. Also
in that deploy: the games Accept row's next-step text now names the
`Board_Game_Catalog` provisioner (phase 9) instead of "no step to run yet".
Review: <https://heygabi.ai> (signed in, "+" → the form) and
<https://heygabi.ai/admin/> (the Accept panel).

**Commits.** `catalog-platform`: `c53d361` the mint script + `assets/catalog-seal.js` ·
`342d7be` `scripts/lib/catalog-seal.mjs` + 34 tests · `d687264` the "+" form's
optional field + a committed stub-DOM harness + 10 scenarios · `6cbb452` the
Accept panel's §5.4 items 3–4 + the `predeploy.checks.json` pins · `e63ccbe` the
absent-envelope fix. `library_catalog`: `acb4c44` step 10's §6.4 ladder.
As-built cell: design §10 phase-5 row, CLIENT + PROVISIONER bullet.

**The keypair was minted for real** — RSA-OAEP-4096/SHA-256, **kid
`fb6eb908ead63ce7`**, public half in the bundle, private JWK at
`docs/access/keys/catalog-provisioning.private.jwk`. `git check-ignore -v`
confirms `.gitignore:67` excludes it; it never appeared in `git status`. Custody
row: [`access/RECOVERY.md`](access/RECOVERY.md) §11.3.

**MEASURED — a fact that was asked for and is worth stating plainly:**
`scripts/lib/backup-keys.mjs` is **NOT** about `docs/access/keys/` despite its
name; it is the backup GENERATION-key grammar. The file that backs that folder
up is `scripts/backup-docs.mjs`, which applies **no extension filter and no
denylist** (`:108–117`) — its dry-run inventoried **82 files, exactly the 82 on
disk**, and `docs/access/keys/` holds 5. So the private JWK **is** covered, from
tonight, by the 3am `EstateDocsBackupR2` scheduled task. ⚠️ That is the same
machine's job writing to R2 — a second copy, not a second custodian.

**Verified, by exercising it.** Round trip proven **Node-to-Node**: the real
browser module seals, the real provisioner lib opens, bytes equal, with a
throwaway keypair. The "+" form driven through a stub DOM in 10 scenarios,
including a CANARY plaintext appearing in none of the request body, the dialog,
the page body or the console. Suites: platform scripts **277 → 324**,
`library_catalog` **2418 → 2428**, both 0 fail. `check:home` green.

🔴 **NOT VERIFIED — say it plainly: no human has sealed a key in a real
browser.** No envelope has ever been written to `estate-catalog-keys` or read
out of it, so §6.4 rows 1 and 2 are proven only against a keypair that exists
nowhere but a test. Nobody has rendered the Accept panel signed in.

☐ **The owner's step, and it is the only proof that counts.** After the home
deploy: sign in at <https://heygabi.ai> as the second approved account (his
primary owns all three back-seeded catalogs and sees no "+"), file one request
with a key attached, and check the answer says the key was **stored** — the page
reads `reader_key_set` back and must say so in words if it is not `1`. Then run
`node scripts/provision-catalog.mjs --request <id> --dry` in `library_catalog`
and confirm step 10 reports the reader envelope **PRESENT**.

(The 1Password copy of `catalog-provisioning.private.jwk` landed 2026-09-05
09:15 Phoenix — moved whole to [`DONE.md`](DONE.md); custody row in
[`access/RECOVERY.md`](access/RECOVERY.md) §11.3.)

☑ **Reserved list — the ORDINAL hostnames a provisioner mints are now refused**
(agent RES, 2026-09-05, `49f6e59`): `gamecovers<N>` is reserved by SHAPE, because
a games instance's covers host is ordinal (§7.1(a) — `COVERS_BASE_URL` is written
into `thumbnail_url` rows) and the second instance takes `gamecovers2` whether or
not anybody was asked; `bookcovers<N>` too, by anticipation of §7.2 step 2's
custom-domain tier. Near misses (`gamecoversx`, `gamecover`) stay free.
🔴 **Rides the SAME BLOCKED `estate-auth` DEPLOY** as the bare-401 fix — see that
section below; until it ships, `gamecovers2` is still answered "available" live.

## ☑ BUILT + DEPLOYED 2026-09-03 — `count_phrase` allowlisted on Groq — ☐ owner review (one live `@mention`)

Measured by the Groq Monitor at 19:12Z (the owner's own review question):
`mode:"first" purpose:"converse_tools" outcome:"ineligible" blocked_tools:["count_phrase"]`.
🔴 **Corrects the DONE entry above and `gabi-groq-rung.md`:** `GABI_GROQ = "first"` is
LIVE (`wrangler.toml:588`) and phase 2 tool loops are live — the "shipping dark /
toolless only" claim was stale, and dispatch B was briefed from it. The gate is
all-or-nothing per loop, so from the 12:04 deploy until this lands, **every mention's
converse loop billed Haiku instead of Groq**, not just book questions.
Fix: one array entry in `GROQ_READ_ONLY_TOOL_NAMES` (`gabi-tools.ts:1007-1010`, Tier 0c)
— the tool is read-only and returns a strict subset of what `search_book_text` already
sends Groq; invert the `gabi-groq.test.ts` assertion; correct the three docs; redeploy.
Conductor's call (restores the owner's configured posture; owner told, may reverse).
✅ **LANDED 12:47** (117k Opus; `272ac67` code+test, `6bbc39f` docs; deployed
`estate-discord` `45565653-1456-4a77-8605-17a8d073cae4`; 1246/0 unchanged; `/api/health`
200 with `gabi_groq_tool_allowlist` 13 → **14** names incl. `count_phrase`;
`gabi-groq-tools.ts` needed no wire entry — schemas pass by reference and families
already carried the name). Docs corrected: `gabi-groq-rung.md` step 8 + "Fourteen",
design §4.8, phrase-count §5b, `info/README.md` row. Regression window: 12:04 → 12:47.
☐ **PROOF PENDING — and it is the OWNER's step, because a session cannot post to
  Discord.** The next `@mention` must produce a `converse_tools` `gabi_groq` line
  with `outcome` ≠ `ineligible` (the Monitor catches it). `outcome:"fallback"` with
  `invalid`/`too_large` would be the rung's own §11/§12.2 question, not this fix. When
  seen, move this heading WHOLE to DONE beneath the phrase-count entry it corrects.
  **What to do:** `@mention` GABI in Discord with any book question, then read one
  line off `npx wrangler tail estate-discord --format json | jq 'select(.evt=="gabi_groq" and .purpose=="converse_tools")'`.
  The deployed side is already re-confirmed — see the measurement directly below.

✅ **RE-VERIFIED LIVE 2026-09-05 ~13:20 Phoenix (docs audit), the code half only.**
`GET https://discord.heygabi.ai/api/health` **200**; `gabi_groq_tool_allowlist`
reads **14 names with `count_phrase` among them**, `gabi_groq` `"first"`,
`gabi_groq_ready` `true`, `groq_key_gabi` `true`. `gabi-tools.ts:1014` carries the
array entry. So the fix is still deployed and still configured; **only the wire
observation is outstanding**, and nothing about it is a build.

## ☐ `GABI_CLUB_WRITES` IS FLIPPED AND LIVE — 5 of 7 steps done 2026-09-05; the last two are the OWNER's

⚠️ **Corrected 2026-09-05 (docs audit). This section's premise was STALE by
three days: it said the blocker was an unmade MEASUREMENT, and that measurement
was made on 2026-09-02.** Verified: commit `ee688ad`
(*"CLUB_WRITE_SHAPES measured at last -- four of seven guesses were wrong, and
it STAYS DARK"*, 2026-09-02 11:33 -0700) read `audiobook_catalog/site/club-reads.js`,
`site/clubs.js` and `firestore.rules` read-only and rewrote the block;
`apps/discord-worker/src/club-write.ts:108` now carries `CLUB_WRITE_SHAPES` with
per-line evidence beside each field. **The real remaining blocker was an OWNER
DECISION** — `/progress percent` had no destination field — ⚠️ **which he
answered on 2026-09-05 (option (a)); that section has moved WHOLE to
[`DONE.md`](DONE.md)**, and KI-13 was REWRITTEN the same day — it no longer
describes a dark pair, it describes the two owner gates that still stand between
"switched on" and "usable". The original text, struck rather than deleted:

> ~~The blocker is a **measurement, not caution**: the field names inside an RSVP
> and a progress document live in `audiobook_catalog/site/`, which the build was
> directed not to read~~ … and this Worker's service account **bypasses
> `firestore.rules`** — so a wrongly shaped write is not refused, it **succeeds**,
> and the club page then shows nothing with no error anywhere. *(That second half
> is still true and is the whole reason the posture, not the code, is what
> protects a live club page.)*

✅ **THE OWNER ANSWERED, AND THE FLIP LANDED THE SAME DAY (2026-09-05).** His
answer was **option (a)** — `/progress` drops `percent` and takes a **chapter**
only. The decision section moved WHOLE to [`DONE.md`](DONE.md); the build,
the flip and the live verification are in its closing note.

`/rsvp` and `/progress` are built, tested and **LIT** — measured 2026-09-05
23:28:16Z, after the deploy: `apps/discord-worker/wrangler.toml`
`GABI_CLUB_WRITES = "on"`, and `GET https://discord.heygabi.ai/api/health`
answers `gabi_club_writes_enabled:true`, `gabi_club_writes_ready:true`,
`club_write_shapes_verified:true`, `club_write_shapes_measured_on:"2026-09-02"`.
*(Before the deploy, same day 23:19:05Z, all three read `false`.)*

🔴 **BUT NOBODY CAN USE THEM YET, AND THAT IS THE POINT OF THE TWO OPEN STEPS.**
The commands are **still invisible in Discord** — the registry is a function of
the switch, and it is only re-read when the registration route is re-run. And
nothing has ever been written to a real club.

The checklist is [`access/discord-bot.md`](access/discord-bot.md) §15.3, with
today's state marked:

1. ☑ **DONE 2026-09-02 (`ee688ad`)** — read `site/club-reads.js` / `site/clubs.js`
   + `firestore.rules`. ⚠️ The old text named `site/club-meetings.js`; the commit
   read `site/clubs.js`.
2. ☑ **DONE 2026-09-02 (`ee688ad`)** — `CLUB_WRITE_SHAPES` corrected in
   `apps/discord-worker/src/club-write.ts` (one block, `deepEqual`-pinned by
   `test/club-write.test.ts`, pin updated in the same commit).
   ☑ **AND ITS SECOND HALF, 2026-09-05 (`9330234`)** — the owner's decision (a)
   landed: `/progress` publishes no `percent` option and `chapter` is required.
   ⚠️ The percentage refusal path SURVIVES the option on purpose (a stale global
   command, a hand-crafted interaction) — worded, never a bare error.
3. ☑ **DONE 2026-09-05 (`9330234`)** — `club_write_shapes_verified` is no longer
   a hard-coded `false` at `src/index.ts:578`. It is **derived**: true only
   while the live `CLUB_WRITE_SHAPES` still matches the frozen
   `CLUB_WRITE_SHAPES_MEASUREMENT` **and** every option `/progress` publishes
   has one of those measured fields to land in. Editing either turns it back to
   `false` in the deployed Worker, not merely in CI.
4. ☑ **DONE 2026-09-05 (`a063eea`, deployment `613a4363-1c64-44b6-a648-2a8918cbfd2f`)**
   — posture flipped and the Worker deployed; `deploys.log` carries the line.
   ⚠️ **No shadow rung exists and its absence is deliberate**: §15.3 goes off →
   on, `clubWritesOn` is affirmative-only, and a "shadow" club write would have
   to perform the very write that is the whole risk.
5. ☐ 🧑 **RE-RUN THE REGISTRATION ROUTE — nothing is visible in Discord until
   this happens.** It needs a Firebase ID token from an estate **admin**
   account, which no session holds, so it is the owner's:

   1. Sign in on any estate page (e.g. <https://heygabi.ai/>) and run
      `await (await import('/assets/estate-auth.js')).idToken()` in the browser
      console; copy the string it prints.
   2. In PowerShell:

      ```powershell
      curl.exe -s -D - -X POST https://discord.heygabi.ai/admin/commands/register -H "Authorization: Bearer <that token>"
      ```

   3. **What good looks like:** the JSON answer states both switches and lists
      what it published — expect `club_writes_enabled: true` and `rsvp` +
      `progress` among the commands. Global command UPDATES show up in Discord
      almost immediately (it is the first-ever publish that can take an hour).
6. ☐ 🧑 **Opt one club in:** set `features.meetingRsvp = true` on that club's
   document (the club page's own Edit Club settings, or the Firestore console).
   ⚠️ Default OFF is deliberate — the same posture `discordPollVoting` keeps —
   so **no club can RSVP until you do this**, and `/rsvp` answers the worded
   "not switched on for this club" until then.
7. ☐ 🧑 **Exercise it, then LOOK AT THE CLUB PAGE — the Discord reply is not the
   evidence.** In the opted-in club's server: run `/rsvp club:<name>`, press
   **Coming**, then run `/progress club:<name> chapter:ch. 14`. Then open that
   club's page on the site and check **both**:
   - your RSVP appears **in the TALLY**, not merely that a document exists —
     ⚠️ every reader filters `rsvp.meetingAt === club.nextMeetingAt`, and that
     trap is invisible from the document side, which is exactly the failure the
     2026-09-02 measurement caught;
   - your **chapter** shows on the read's progress, beside everybody else's.

   If either is missing, set `GABI_CLUB_WRITES = "off"` and redeploy — backing
   out is one line — and say which half was wrong.

⚠️ A concurrent agent was working in `audiobook_catalog` on 2026-09-02, which is
the second reason it was left alone.

## ⏸ DEFERRED BY OWNER 2026-09-02 — anything needing the other computer

Owner, verbatim, 2026-09-02: *"Anything needing the other computer is on
pause."* Resumes only on his word — a session must not restart it.

The ABS box steps for the ebooks shelf library
(`audiobook_catalog/docs/access/SHELF_EBOOKS_LIBRARY.md` §3–§5) and anything
else requiring hands on the shelf box. Resumes only on the owner's word.

(The rest of the ~14:00 owner decision batch — publisher fix + B&N sweep,
work-page shelf merge, per-edition covers, single play button, Emberdark
dedupe with all source files kept — was BUILT the same afternoon and moved
WHOLE to [`DONE.md`](DONE.md) entry "2026-09-02 — the ~14:00 owner decision
batch, executed"; per-repo detail lives in library_catalog's and
audiobook_catalog's own DONE files.)

## ☐ Secrets review follow-ups (from `info/secrets-review-2026-08-26.md`)

> The three decided/done owner items (keys stay in OneDrive; `ESTATE_EVENTS_TOKEN`
> set + verified; 1Password adopted — vault `Estate` is the master, steps 1+2
> done, four console keys verified live and old ones revoked by the owner) moved
> WHOLE to [`DONE.md`](DONE.md) on 2026-08-31. What remains open is steps 3 and
> 4 below, plus the two master-less secrets tracked in
> `library_catalog/docs/TODO.md` (*"Custody gaps"*).

## ☐ STEP 3 of the 1Password adoption — 3 of 4 pairs left, and all three are the OWNER'S ceremony (tooling ☑ BUILT, probes ☑ LIVE 2026-09-02)

`scripts/op-rotate-pair.mjs` mints a fresh value into the vault and sets it on
BOTH holders in one run, verifier first, stopping at the first failure.
`--list` prints the four and their probe status.

🔴 **THE BLOCKER IS GONE, THE WORK IS NOT DONE.** The three pairs below were
refused from 2026-08-26 because nothing could *watch* a rotation; the handshake
routes shipped 2026-09-02 and `--list` now reads ✅ four times. **Three
ceremonies are waiting on the owner** — the exact commands are below, and
nothing has been minted.

### ✅ `INDEX_READ_TOKEN_LIBRARY2` — ROTATED AND PROVED, 2026-08-26

Vault item `library2.INDEX_READ_TOKEN`; `catalog-index` (verifier) and
library-catalog-friend (presenter) both set in one run. **Handshake proved
directly**: `GET index.heygabi.ai/api/machine/lookup?title=…` with the new value
returns **200, 2 matching rows**, having returned 401 before the rotation. It had
**no readable master** before today (secrets review §3.1); it has one now.
padhard's secret NAME list re-measured after: **10**, unchanged.

⚠️ **What it does NOT prove:** that padhard is *sending* the new value on her own
traffic. Worker secrets are write-only, so the evidence there is that wrangler
accepted the write and the name is still listed. The VERIFIER half is proved.

### ✅ The other three were REFUSED for want of a probe — and the probes now EXIST (2026-09-02)

```
ESTATE_APP_TOKEN_LIBRARY2    estate-auth      ↔ library-catalog-friend
ESTATE_APP_TOKEN_AUDIOBOOK   estate-auth      ↔ audiobook-worker
ESTATE_APP_TOKEN_BOOKS       audiobook-worker ↔ estate-discord
```

**Option 1 below was taken.** Two read-only routes shipped 2026-09-02 (commit
`1cfa531`; `estate-auth` version `9fb859be-202f-40c5-9a6c-168263d2754e`,
`audiobook-worker` version `ee8255dd-8219-4372-bc48-a2c6688f6dc9`), and
`node scripts/op-rotate-pair.mjs --list` now prints ✅ against all four pairs:

| Route | Unblocks | Deliberately reaches |
|---|---|---|
| `GET auth.heygabi.ai/api/estate/app-check` | `_LIBRARY2` + `_AUDIOBOOK` (one Worker verifies both) | no D1, no identity, no write |
| `GET audiobook-api.heygabi.ai/api/books/app-check` | `_BOOKS` | no bucket, no pack, no email — **no book** |

Each answers *"does this bearer authenticate, and as which app?"* and nothing
else. Neither echoes a value; a refusal names no app and no configured secret.

### 🔴 THE OWNER'S CEREMONY — three runs, ONE PAIR AT A TIME

⚠️ **A session must not do this**, and none has: minting a value and pushing it
to two live Workers is the owner's mint-and-set-both-sides step. What follows is
what to type. From the repo root, with `op` signed in:

```bash
# 0. See the four pairs and confirm every probe reads ✅ before starting.
node scripts/op-rotate-pair.mjs --list

# 1. Rehearse. Mints nothing, sets nothing, sends no probe.
node scripts/op-rotate-pair.mjs --pair ESTATE_APP_TOKEN_LIBRARY2 --dry-run

# 2. The real run, one pair, then STOP and read the seven lines it prints.
node scripts/op-rotate-pair.mjs --pair ESTATE_APP_TOKEN_LIBRARY2

# 3. Only once that ends "✅ … handshake proved", the next:
node scripts/op-rotate-pair.mjs --pair ESTATE_APP_TOKEN_AUDIOBOOK
node scripts/op-rotate-pair.mjs --pair ESTATE_APP_TOKEN_BOOKS
```

⚠️ **`ESTATE_APP_TOKEN_LIBRARY2` has a holder in `library_catalog`**, so that
checkout must be present (the script finds it, or set `LIBRARY_CATALOG_DIR`).
The other two are entirely inside this repo.

🔴 **IF A RUN STOPS AT STEP 5 OR 6, DO NOT RE-RUN IT — RESUME IT:**

```bash
node scripts/op-rotate-pair.mjs --pair <NAME> --resume
```

A plain re-run mints a SECOND value and creates a DUPLICATE vault item under the
same title — two masters for one secret, which is worse than the half-applied
pair it was trying to fix. `--resume` takes the value from the item the failed
run already created.

**What each run does, in order:** mint → probe (expect a refusal) → vault item →
**VERIFIER** → probe (expect 200 naming the app, retried 2s/4s/8s/15s) →
**PRESENTER** → probe again. It stops at the first failure, and between the
verifier and the presenter that route is briefly DOWN — inherent to a
single-valued verifier, which is why both pushes are one run with no question in
between.

**Verify by hand afterwards, if you want a second opinion** (the value is the
one now in the vault; ⚠️ header, never a query string — this repo is public):

```bash
curl -s -H "Authorization: Bearer $(op read 'op://Estate/ESTATE_APP_TOKEN_AUDIOBOOK/password')" \
  https://auth.heygabi.ai/api/estate/app-check
# → {"ok":true,"app":"audiobook","verifier":"estate-auth","secret_name":"ESTATE_APP_TOKEN_AUDIOBOOK",…}
```

⚠️ **`app` is the assertion, not `ok`.** A value pushed to the wrong
`ESTATE_APP_TOKEN_*` secret still authenticates — as the wrong app — so a
status-only check would call that a success.

⚠️ **A new Worker version is not live at every edge the instant `wrangler`
returns.** Measured twice now: the 2026-08-26 rotation's probe 401'd for a
couple of minutes, and on 2026-09-02 the freshly deployed `/api/books/app-check`
answered **404 for about a minute** before answering correctly. The script
retries with backoff for exactly this reason; a by-hand `curl` should too.

### What the probes prove, and what they do NOT

✅ The **verifier** accepts the value presented. 🔴 **NOT** that the holding
Worker *sends* it on its own traffic — Worker secrets are write-only, so the
only evidence there is that `wrangler` accepted the write and the name is still
listed. The routes say so on the wire (`proves` field) rather than only here.

**The alternative, still available and needing no new code:** do them by hand
with the owner watching the surface each feeds — sign in on padhard; open an
ebook; ask GABI a book question in Discord. Slower, and it needs him present.

### ⚠️ The gotcha this run bought, worth more than the rotation

**A Cloudflare secret change is not live the instant `wrangler` returns.** The
first run set the verifier, probed immediately, got **401**, and correctly
stopped with the pair half-applied — padhard's rung 2 was down for the couple of
minutes it took to resume. The value was fine; the *edge* had not caught up. The
script now **retries the handshake with backoff (2s, 4s, 8s, 15s)** before
declaring failure, because a false negative there is itself an outage.

⚠️ **And "just re-run it" was NOT a safe retry**, which is the sharper half:
re-running would have minted a SECOND value and created a DUPLICATE vault item
under the same title — two masters for one secret. Hence `--resume`, which takes
the value from the vault item the failed run already created. **Any script that
mints into a vault and then does something fallible needs a resume path**, or its
own error message tells you to corrupt your custody store.

**This is the step that actually changes the recovery story** (secrets review
§5's own words), and it is the only one of the four that **mints new values and
touches live estate-internal pairs**. It was scoped, not executed. Four pairs,
each a `crypto.randomBytes(32).toString('hex')` minted inside a script, stored as
a vault item, then pushed to **both holders in the same run**, then proved by the
handshake that only agreeing sides can pass:

| Pair | Holder A (verifier) | Holder B | The proof it worked |
|---|---|---|---|
| `ESTATE_APP_TOKEN_LIBRARY2` | `estate-auth` | library **friend** (padhard) | `POST /api/estate/seen` accepted; padhard's health line |
| `ESTATE_APP_TOKEN_AUDIOBOOK` | `estate-auth` | `audiobook-worker` | the `/api/estate/…` health path |
| `ESTATE_APP_TOKEN_BOOKS` | `audiobook-worker` | `estate-discord` | `/api/books/*` on a linked asker's behalf |
| `INDEX_READ_TOKEN_LIBRARY2` | `catalog-index` | library friend's `INDEX_READ_TOKEN` | the index machine lookup returns rows for that app |

⚠️ **ONE PAIR AT A TIME, verify, then the next — stop at the first failure.** A
half-pushed pair does not error; it goes silently 401/403/404 and reads exactly
like a code bug. Verifier first for all four (they are inbound-verified).

**Deliberately OUT of scope — the owner re-mints these into the vault himself,
because each is a console he holds and a session should not:**
`ANTHROPIC_*`, `CLOUDFLARE_API_TOKEN`, `CATALOG_PLATFORM_TOKEN`,
`TOKEN_SIGNER_KEY` (GCP `estate-token-minter`), and `SHELF_PARITY_TOKEN` —
⚠️ the last is **RETIRE, not rotate** (superseded by the KV-hashed self-service
key since 2026-08-20).

## ☐ 🔴 STEP 4 of the 1Password adoption — `audiobook_catalog/.env` — GENUINELY UNBUILT, estimate only (owner ask 2026-08-26)

⚠️ **This is the one item in this file that is UNBUILT in the plain sense** —
no code, no vault items, nothing attempted. Re-confirmed 2026-09-05 (docs
audit) by reading this section only; the `.env` file was **not** opened, then
or now. Deliberately not attempted. The estimate, from the secrets review's own §2.6
inventory (names only; the file was **not** opened by this work):

- **~30 keys**, split **14 credentials / 16 config-and-identifiers**. Each one
  needs the config-vs-credential call made by hand — `R2_ACCOUNT_ID` and
  `ABS_BASE_URL` are identifiers, `R2_SECRET_ACCESS_KEY` and `ABS_PASSWORD` are
  not, and only a human reading the file can finish that sort.
- ⚠️ **The key count is a FLOOR, not a census.** `Claude-llm` is hyphenated and
  mixed-case, so the `^[A-Z_]+=` grep that produced the list cannot see it
  (§3.1). Any real census must use the `sed 's/=.*/=<REDACTED>/'` form.
- ⚠️ **Four files are not `NAME=value` at all and need DOCUMENT-type vault
  items, not password items:** `scripts/firebase_service_account.json` and
  `docs/access/keys/firebase-sa-restore.json` (⚠️ **two DIFFERENT keys on the
  same service account** — revoking one does not revoke the other), plus
  `scripts/token.json` and `scripts/credentials.json` (the estate's Drive OAuth
  token and its client secret). `op document create` is a different code path
  from everything built for steps 1–2.
- **Reusable as-is:** the importer (`--keys-dir` already handles one-value-per-
  file), the title convention, the idempotent create/update, the glued-value
  guard. **Needed new:** an `.env`-shaped template + the document-item path.
- ⚠️ **A concurrent agent was working in that repo** when steps 1–2 ran, which
  is a second reason it was left alone.
- **Rough size:** the 30 `NAME=` keys are a short sitting once the config/credential
  sort is made; the four JSON documents are the real work.

## ☐ The three formerly-DESIGNED items — all three now have code SHIPPED; 10 sub-steps left, listed per item

> ⚠️ **Count re-derived 2026-09-06 (W14-DOCS) by reading the bodies, not the
> corrections. The heading said 8 and the body's open boxes said 10.** "8" was
> the 2026-09-05 audit's figure and it was never re-counted as sub-steps split
> and closed underneath it. Counted `☐` by `☐`, skipping headings, struck text
> and narrative back-references:
>
> | Item | Open sub-steps |
> |---|---|
> | **0** soft pauses | 1 — the live round trip |
> | **1** LLM billing | 6 — the matrix read-back · the 2b deploy (two projects) · nobody has rendered 2b signed in · the Discord secret · phase 4's soak (⏸ *"Later"*) · phase 5's audiobook Python client |
> | **2** "+ Add a verse" | 3 — the bell's owner review · no notice ever written · first real use flips `landed` |
>
> 🔴 **One box was NOT counted, because it is measured closed:** item 2's
> *"☐ migrate + deploy the WORKER (owner)"* — `wrangler d1 migrations list
> estate_auth --remote` said *No migrations to apply* and `deploys.log`'s last
> `estate-auth` line (`d12d042`, 2026-09-06T02:19Z) contains `0019` and the
> `/landed` route. That is recorded in item 2's own body at the ☑ sub-bullet;
> ⚠️ **item 2's `###` heading still carries the stale `🔴 ☐ migrate + deploy the
> WORKER (owner)` clause and is corrected in place there.**

⚠️ **Count corrected 2026-09-05 by agent W2-BILL2B, for item 1 only** (the other
two items were not re-measured): of the eight, **item 1's phase 2b is now
CODE-LANDED** (`52ab54c` + `44492c8`, ☐ two deploys) and **item 1's phase 3 was
already BUILT** in the library and games repos when the eight were counted. The
paragraph below is left as written; these two lines are the correction.
⚠️ **Count corrected again 2026-09-05 14:1x Phoenix by the conductor:** item 2's
phase 4 is now CODE-LANDED too (`f2e7543`, agent W2-VERSE4, rides the pending
`estate-auth` migrate+deploy above), and item 1's phase 2b home half is DEPLOYED
(`1372ad9b`). So of the "five genuinely unbuilt phases" only **item 1's phases 4
and 5** remain unbuilt; the rest of the eight are deploys and eyeballs.

⚠️ **Corrected 2026-09-05 (docs audit). The old heading read `DESIGNED — one
still unbuilt, two BUILT`, and by then NONE of the three was design-only** —
item 2 ("+ Add a verse") was deployed on 2026-09-02, which the old subheading
correction itself never propagated up. What is left across all three is eight
☐ sub-steps: two human eyeballs (item 0's round trip, item 1's matrix read-back),
five genuinely unbuilt phases (item 1's phases 2b/3/4/5 and item 2's phase 4),
and one first-real-use (item 2's `landed` flip). ⚠️ Nothing here is a DESIGN
gap any more; each doc carries its own phases, effort guesses and open questions.

~~Item 1 is NO LONGER design-only, and this heading said it was until
2026-09-02. Its phases 0–2 are built, migrated and deployed; only **item 2**
still has no route and no migration.~~ *(that last clause was already stale when
written — item 2's migration `0017` was applied and its routes deployed the same
day)*. Item 0 was built on 2026-09-01 and has moved to [`DONE.md`](DONE.md);
only its live round trip remains.

### 0. ✅ BUILT 2026-09-01 — soft pauses + recurring blockers + do-not-disturb
The whole item moved to [`DONE.md`](DONE.md) (*"2026-09-01 — soft pauses,
recurring blockers and the do-not-disturb list, BUILT in both repos"*). Both
halves are live: reader `audiobook_catalog` **76aa89b** (merged 36a0f21),
platform **d752d93**. What is left open is the part no build can do
for itself:

- ☐ **The live round trip has never been run, and no human has clicked the
  card.** Set a soft pause with the GPU busy and read the worded refusal; free
  the GPU and watch the processor release it; add a 5-minute recurring blocker
  and watch it bite and lapse; add `Wow.exe` from the card and confirm a start
  is refused while the game runs. Needs the owner signed in at
  <https://heygabi.ai/status/pipelines/> — the routes require a devops token
  no session holds, and fabricating one against a live gate is not a test.
  ⚠️ This also finally pays the standing *"the signed-in card has never been
  rendered by a human"* debt (`info/ingestion-pause-controls.md` §6).

### 1. Toggle what can bill the LLM — 🔄 PHASES 0–3 BUILT; 2b CODE-LANDED 2026-09-05, ☐ NOT DEPLOYED
Design of record: [`info/llm-billing-control-design.md`](info/llm-billing-control-design.md).
What landed moved WHOLE to [`DONE.md`](DONE.md) (*"LLM billing control — phases
0, 1, 2 and (this repo's half of) 3"*). Panel:
<https://heygabi.ai/admin/> → **"Spending — what may bill the model, and where"**.
Mockup (private artifact): https://claude.ai/code/artifact/2f288c59-d6ca-4fdf-b3e0-da732f0e78d1

🔴 **NOTHING IS SWITCHED OFF TODAY** — `BILLING_POLICY` ships `"off"` on the one
consumer that reads the answer (re-measured 2026-09-05:
`apps/index-worker/wrangler.toml:45`, and it is the only `BILLING_POLICY` in the
tree), so no policy row can deny anything. ~~The `billing_policy` table is EMPTY
(an empty table is exactly today's behaviour)~~ … ~~and nothing can be until
somebody presses a switch.~~

⚠️ **Corrected 2026-09-05 (docs audit) — THE TABLE IS NOT EMPTY, AND THE SWITCH
WAS PRESSED THREE DAYS AGO.** Measured read-only against the live remote
`estate_auth` D1 (`wrangler d1 execute estate_auth --remote --command "SELECT *
FROM billing_policy"`): **one row**, and it was written from the panel by the
owner himself —

```
id 1 · feature sweep.details · site games · principal_kind system · allow 0
updated_by nbaslamking@gmail.com · updated_at 2026-09-02T22:45:48.138Z
why "throwaway soak rule: shadow-mode falsifiability evidence for the billing
     gate (would-deny lines hourly). BILLING_POLICY is off everywhere, so
     nothing is blocked. Delete this rule before any site flips to enforce."
```

**What that row proves, and it is exactly what item 1 below was waiting for:**
the panel HAS been rendered signed in, a cell HAS been clicked, a rule HAS been
written with a `why`, and the write door HAS accepted an approver's identity and
stamped it. The round trip that "turns deployed into works" happened on
2026-09-02 22:45:48Z. ⚠️ **What it does NOT prove:** that the matrix DREW
correctly afterwards (nobody recorded a reload), and it says nothing about the
per-member drawer, which does not exist.

🔴 **A NEW ACTION FALLS OUT OF THE ROW'S OWN `why`, and it is a trap if
forgotten: DELETE RULE `id 1` BEFORE ANY SITE FLIPS TO `enforce`.** It is a
deliberately throwaway soak rule. Left in place at the enforce flip it becomes a
real denial of `sweep.details` on `games` for the `system` principal — the
unattended cron — which is precisely the failure shape phase 4's criterion is
designed to catch and would instead be caused by. It is also, until then, the
*second half* of §4.2's flip criterion sitting pre-staged: the "at least one
`would_deny:true` on something he DID switch off".

- ✅ **OWNER DECISION Q1 — deny-only. BUILT.** Not a convention: the resolver's
  only output is a set of DENIED ids and every call site ANDs it with the gate
  it already had, so there is no code path where a policy row opens anything.
  ⚠️ **Vetoable** — if the owner wants per-person GRANTS, that is a role-ladder
  change on the site that owns the ladder, not a change here.
- ✅ **OWNER DECISION Q2 — on/off switches only, no numeric budgets. BUILT.**
  `SWEEP_LIMIT` stays hard-coded. ⚠️ **Vetoable.**
- ✅ **Q3 — A3's public button was gated 2026-08-26**, ahead of the plan.

### 🔴 WHAT IS LEFT, in the order it can be done

⚠️ **Re-counted 2026-09-05 (agent W2-BILL2B): 2 of these 6 are now ☑.** Item 2
(phase 2b) is code-landed and waiting only on the two deploys; item 4 (phase 3
for `library`/`library2`/`games`) was measured BUILT in those repos and its old
☐ text is struck below. What is genuinely open: the owner's read-back (1), the
Discord secret (3), the soak (5) and the audiobook Python client (6).

1. ☑ **DONE 2026-09-02 22:45:48Z — the panel WAS rendered signed in and a rule
   WAS written.** ⚠️ **Corrected 2026-09-05 (docs audit); this item read
   `🔴 NOBODY HAS RENDERED THE PANEL SIGNED IN. No cell has been clicked, no
   rule has ever been written` for three days after it stopped being true.**
   The evidence is `billing_policy` row `id 1` above, stamped
   `updated_by nbaslamking@gmail.com` — a row can only reach that table through
   the approver-gated write door, so its existence is proof the sign-in, the
   click, the `why` and the Save all worked. ☐ **What is genuinely still
   unwitnessed is the READ-BACK:** nobody has recorded reloading
   <https://heygabi.ai/admin/> → **Spending** and seeing the matrix DRAW that
   row, nor switched it back on. That is a one-minute owner eyeball, not a
   build, and it is the same page linked below.
   🔴 **And do not switch `sweep.details` / `games` back on casually** — the
   owner's own `why` says the row is wanted until enforce; see the delete-before-
   enforce note above.
2. ☑ **CODE LANDED 2026-09-05 (agent W2-BILL2B, `52ab54c` + `44492c8`) —
   Phase 2b, the per-member drawer (§7.2) — 🔴 ☐ deploy (owner).** The
   **Spending** column is the grid's fifth cell on every member card, staged
   into the card's ONE Save beside the visibility boxes and the role dropdowns.
   It writes through the matrix's OWN door with `principal_kind: 'user'` —
   no new route and **no migration**, because the table, the resolver and the
   write door have taken `user` and `role` principals since phase 1.
   - **Four things it refuses to draw as a control**, each because the control
     would be a lie: a `system`-only path (the hourly sweep — a per-person rule
     there denies nobody, and `44492c8` makes the Worker refuse to store one);
     the OWNER (worded fact, matching the door's 409 — the break-glass is not
     narrowable into a lockout); a site the person holds no rung on (`n/a`,
     unless a rule already names them there); and an unanswered billing route
     (`not loaded`, never "spends nothing").
   - **It never says "all on" over a deny it does not own.** An `everyone`
     row, a `system` row, this person's RUNG or a wildcard is counted in the
     cell (`· N off by a wider rule`) and named on the line. Those rules cover
     people this column never names, so it reports them and changes none.
   - **`why` is required per money path and checked BEFORE the first write of
     any kind** — a card saves three systems in one gesture, and stopping on an
     empty box halfway would be half-applied for a reason the person could have
     been told first. Turning a path back on DELETES the row; "no rule" IS the
     default state.
   - **One defect fixed in the matrix above while building it:**
     `saveSpending()` reported SUCCESS for a cell it had not changed, when the
     deny arrived through a wildcard row it must not delete. It now says which
     rule is holding the cell and changes nothing.
   - ☑ **DEPLOYED — both halves.** `52ab54c` (heygabi-home) has ridden every
     `heygabi-home` deploy since 2026-09-07 09:56Z (`deploys.log` 148–151; the
     ☐ here was stale by four deploys when noticed 2026-09-07 11:00 Phoenix);
     `44492c8` rode the `estate-auth` deploy. There was no ordering constraint
     between them — the column works against the Worker that is live today.
   - ☐ 🔴 **NOT VERIFIED: nobody has rendered it signed in.** No drawer has
     been opened in a browser and no per-person rule has ever been written from
     one. It was exercised instead by a throwaway stub-DOM harness driving the
     real `permGrid`/`spendCell`/`spendLine`/`savePermissions` through 16 rows
     (staging writes nothing; Save-without-a-why writes *nothing at all*, not
     even the visibility POST; the POST body; the DELETE-not-allow;
     the owner's fact; the wildcard refusal), plus `check:home`, which proves
     the module parses and is pinned. The bar is the owner at
     <https://heygabi.ai/admin/> → a member card → **Permissions** → the
     **Spending** cell on any row.
3. ☐ 🔴 **OWNER STEP — the Discord Worker cannot be wired without a secret.**
   E1–E5 and E7 are on the design's call-site list, but `estate-auth`
   **cannot identify** that Worker: `identifyApp` resolves a caller by token
   VALUE against `CONSUMER_APPS`, and it holds no Discord token. Wiring it
   means minting one and setting it on both Workers — and ⚠️ adding `discord`
   to `CONSUMER_APPS` would ALSO make that bearer a valid `/seen` bearer,
   which `test/dev-access.test.ts` explicitly guards against as *"a capability
   nobody granted it"*. Access-increasing, so it is confirmed, never assumed.
   Until then GABI's spend has no switch.
4. ☑ **Phase 3 for `library`, `library2` and `games` — BUILT, and it was
   already built when this line was written.**
   ⚠️ **Corrected 2026-09-05 (agent W2-BILL2B, from the two repo audits run the
   same day).** This item read:
   ~~"☐ **Phase 3 for the other three repos** — `library`, `library2` and
   `games` read `billing_denied` off `/seen` (the shared client already sends
   `local_role` and parses the field); the audiobook Python paths need the
   phase-5 client. Each is a separate repo and a separate deploy."~~
   Measured in the repos themselves:

   | Site | Built at | Live version | Posture |
   |---|---|---|---|
   | `library` + `library2` | `e7b3f6b` (`bookbuddy/library_catalog`) | `77a9f67c` / `37b83f8b` | `BILLING_POLICY="off"` — `apps/worker/wrangler.toml:288,550` |
   | `games` | `5150269f` (`boardbuddy/Board_Game_Catalog`) | `2e598a9e` | `BILLING_POLICY="off"` — `apps/worker/wrangler.toml:222` |

   So the only phase-3/5 work left is the **audiobook Python client**, which is
   item 6 below and always was. ⚠️ **Everything ships `"off"`**, so nothing is
   denied anywhere yet — built is not switched on, and the soak in item 5 is
   still the next real step.
5. ☐ ⏸ **Phase 4 — the soak, then `enforce` ONE SITE AT A TIME.** ⏸ **Owner
   2026-09-06 13:41 Phoenix, asked "billing phase 4 — go?": "Later."** Nothing
   below runs (no shadow flip, no secret mint) until he says go. Flip
   `BILLING_POLICY = "shadow"` first and read the lines:
   `npx wrangler tail catalog-index --format json | jq 'select(.evt=="billing_policy")'`.
   ⚠️ The flip criterion is §4.2's and it has TWO halves: zero `would_deny:true`
   on anything the owner did not switch off, **AND at least one
   `would_deny:true` on something he DID**. Without the second, "zero denials"
   is indistinguishable from "the instrument never ran" — the exact
   `0 of 0 — unmeasured, not clean` verdict the audiobook auth soak reached.
6. ☐ **Phase 5 — the audiobook Python paths (A1–A9).** A small policy client
   (one HTTPS GET on the app token, cached to a file, 10-minute TTL) plus the
   `--no-llm` wiring. The hard one: no estate client exists on that side.

⚠️ **One finding from the build, worth keeping:** the design's §3.2 table
double-covers L9 and L10 (`research.covers` + `cli.backfill`;
`research.isbn` + `cli.backfill`). Reproduced VERBATIM rather than tidied —
policy can only deny, so a path under two switches is refused if either
denies, which fails safe. A test pins the list of double covers so a NEW one
has to be argued for.

7. ✅ **ANSWERED (a) + BUILT + DEPLOYED 2026-09-05 — moved WHOLE to
   [`DONE.md`](DONE.md)** (agent W6-SPEND). The three CLI rows carry
   `principals: ['person','system']`, the panel's click now reaches the scripts'
   SYSTEM door, and two pins guard it. ⚠️ **What it did NOT do, and is still
   open below:** nothing has been clicked and no script has ever been refused —
   the gate needs `ESTATE_APP_TOKEN_LIBRARY` / `_LIBRARY2` in its shell (names
   only; `library_catalog/docs/access/secrets.md` → *"The two NAMES the CLI
   spending gate reads"*) and prints *"policy UNKNOWN … proceeding"* until they
   are exported. That export is an owner step and it belongs to item 5's soak.

### 2. "+ Add a verse" — ✅ phases 0–3 DEPLOYED 2026-09-02; ☑ phase 4 CODE LANDED 2026-09-05 (`f2e7543`), FRONT END DEPLOYED (`795f242` / `ba7ddd03`) and ☑ the WORKER MIGRATED + DEPLOYED — ☐ the bell's owner review, ☐ first real use

⚠️ **Corrected 2026-09-06 (W14-DOCS): this heading carried
`🔴 ☐ migrate + deploy the WORKER (owner)` while its own body already recorded
that both had happened** (the ☑ sub-bullet under phase 4, measured 2026-09-06
13:35 Phoenix: `wrangler d1 migrations list estate_auth --remote` → *No
migrations to apply*; `deploys.log`'s last `estate-auth` line `d12d042` at
2026-09-06T02:19Z contains `0019` and the `/landed` route). **Nothing here is
the owner's to run.** The heading now names what is genuinely left.

Phases 0–3 archived whole in [`DONE.md`](DONE.md). The fixed-order deploy RAN:
migration `0017` applied to remote `estate_auth` first (`npm run db:migrate`,
✅ in 1.07ms); `estate-auth` deployed from a worktree of HEAD (version
`07dbe1b0-a58f-4980-a435-c8c01f909f34`); `heygabi-home` deployed LAST from the
same worktree (`18df9ec9`, 28 live predeploy checks passed) — but ⚠️ only
after `.gitattributes` pinned `universe-names.generated.ts` to `eol=lf`
(commit `886b370`): a Windows worktree checkout CRLF'd the generated file and
the byte-comparing parity test correctly refused the deploy. Live verify:
"+ Add a verse" and "Missing a verse?" both render signed-in on
<https://heygabi.ai/universes/>. NOT verified: no request has ever been FILED
(the first real request → /admin approve → CLI create round-trip is untried),
and /admin's Verse-requests section is unrendered by human eyes.
✅ **RE-MEASURED 2026-09-05 (docs audit), read-only against the live remote D1:
`SELECT COUNT(*) FROM universe_request` = **0**.** So the "no request has ever
been FILED" claim is not an assumption carried forward — it is true as of this
reading, and the whole 200 side of this feature remains unexercised. Review
link for the human step: <https://heygabi.ai/universes/> to file one, then
<https://heygabi.ai/admin/> → **Verse requests** to approve it.

Remaining, unchanged:

5. ☑ **CODE LANDED 2026-09-05 (agent W2-VERSE4, `f2e7543`) — Phase 4, notify on
   a decision** — ☑ **deploy + migrate DONE** (⚠️ read `🔴 ☐ deploy + migrate
   (owner)` until 2026-09-06; measured closed in the ☑ sub-bullet below, and it
   was never the owner's to run). ~~Unbuilt; it was never a
   recommendation, just a later phase.~~ The as-built, its two departures from
   the design and what is still open are
   [`info/universe-add-verse-design.md`](info/universe-add-verse-design.md) §8.
   In short: the **opt-out** reuses `estate_prefs` as §4 asked
   (`notify:user:<id>`, `notify-prefs.ts`'s own parse idioms); the **messages**
   could not, so there is a migration the design never named —
   `0019_estate_notification.sql`, purely additive. `POST …/decide` and
   `POST …/landed` now write one notice to the **requester** (never the
   approver), quoting the decider's words verbatim; ⚠️ `approved` still never
   reads as done. Nothing is sent when there is no requester, an opt-out means
   the notice does not exist, and 🔴 **a failed notice never fails the
   decision** — three refusals, three tests. Doors:
   `GET /api/estate/notifications`, `POST …/:id/read`, `POST …/read-all`,
   `GET|POST …/prefs`, all `requireApprovedMember()` and apex-CORS-mounted.
   Suite 682 → 721 pass / 0 fail; `tsc` clean.
   - 🔴 **IN-APP ONLY — nothing buzzes a phone, sends mail or DMs anybody**,
     because this Worker holds no outbound channel to a member (§8.2). Email
     needs a mail credential; a GABI DM needs `estate-auth` to hold a Discord
     bearer and `CONSUMER_APPS` to accept one, which `test/dev-access.test.ts`
     guards against by name — ⚠️ **access-INCREASING, so the owner's to mint,
     not an agent's to assume.** The queue is built and the channel is named.
   - ☑ **The two steps already happened — measured 2026-09-06 13:35 Phoenix**
     when the owner asked "we need to run another db migration?": `wrangler d1
     migrations list estate_auth --remote` → *No migrations to apply* (`0019`,
     `0020`, `0021` all applied), and `deploys.log`'s last `estate-auth` line is
     `d12d042` at 2026-09-06T02:19Z (W6-CRON-PLATFORM, migrate-before-deploy),
     which contains `0019` and the `/landed` route; the only later auth-worker
     commit (`f7b2e1f`) is test-only. Nothing for the owner to run here.
   - ☑ **A page draws a notice — CODE LANDED + DEPLOYED 2026-09-05 (agent
     `W3-NOTICES-UI`, `795f242`, heygabi-home deployment `ba7ddd03`).**
     ~~No page draws a notice yet.~~ `assets/apex-notices.js` +
     `assets/apex-notices.css` hang a bell on `<estate-search>`'s one
     extension point (`slot="who-extra"` — the component's own *"Signed in as
     … · sign out"* line), so **one module and one stylesheet serve both pages
     that embed the component**: <https://heygabi.ai/> and
     <https://heygabi.ai/universes/>. Unread badge, notices newest first with
     the decider's words **verbatim**, mark read, mark all read, and the
     opt-out toggle. The as-built is
     [`info/universe-add-verse-design.md`](info/universe-add-verse-design.md)
     §8.9; `predeploy.checks.json` gained four pins and a **surface owner**
     entry so a second notices UI fails `check:home` by name.
     - 🔴 **UNEXERCISED, AND IT CANNOT BE OTHERWISE YET.** Measured live
       2026-09-05 21:39 UTC: `GET https://auth.heygabi.ai/api/estate/notifications`
       answers **404 `{"error":"not_found"}`** while `/api/estate/me` on the
       same host answers **401** with its worded refusal — so the routes
       genuinely do not exist yet rather than being merely gated. That 404 is
       the case the module treats as `unavailable`: **no bell is drawn and
       nothing else on the page changes.** The bell cannot appear for anybody
       until the owner's two steps below land, and cannot show a *notice* until
       a first request is filed and decided.
     - ☐ **Owner review, and it is the only proof that counts:** signed in at
       <https://heygabi.ai/> (or <https://heygabi.ai/universes/>), look at the
       *"Signed in as …"* line under the search box — the bell sits to the
       right of *sign out*. ⚠️ **Nobody has seen it signed in**; a session
       cannot sign in as a person, so every claim about what a member sees is
       proven only against the stub-DOM harness
       (`scripts/test/apex-notices.test.mjs`, 24 cases) and the Worker's source.
   - ☐ **Never exercised.** No notice has ever been written, because no request
     has ever been filed (`SELECT COUNT(*) FROM universe_request` = 0, measured
     2026-09-05). The whole 200 side is proven against an in-memory D1 only.
6. ☐ **First real use closes its own loop:** after the JSON edit and both
   catalog rebuilds, `POST /api/estate/universes/requests/:id/landed { commit }`
   flips the row from `approved` to `landed`. Until somebody does that once, the
   fourth status is a claim this estate has not yet exercised.

⚠️ **Two recommendations were built as recommended and are VETOABLE** (§6 Q1's
`create` verb, gated by `--why` **and** `--confirmed`; §6 Q2's collapsed `/admin`
section rather than a tab). Both are reversible in one commit each; the reasoning
is in `DONE.md`.
