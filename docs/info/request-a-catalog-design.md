# "Request a catalog" — the "+" on the heygabi.ai cards — Information Reference

> **Audience:** Claude sessions first, the owner second.
>
> ✅ **AMENDED 2026-12-08 — BOTH PROVISIONERS HAVE NOW RUN FOR REAL.** Jamie's
> requests #4 (games → `bamie-games.heygabi.ai`, `games2`) and #5 (books →
> `bamie.heygabi.ai`, `library3`) are LIVE. Every "nothing has run past `--dry`"
> line below is history. Two gaps this design did not name, found by running it:
> (1) **a wider visibility vocabulary must reach every Worker that PARSES `/seen`
> (index, audiobook, every catalog) BEFORE the auth Worker sends it** — §7.6a's
> "migrate, deploy auth" caused a live regression for an owner account; and (2)
> each catalog repo has its own identity ALLOWLIST (`library_catalog`
> `packages/estate-auth/src/gate.ts` `ESTATE_APPS`; the games twin's
> `estate-app.ts`) that a new id must join. Record: `../DONE.md`, 2026-12-08.
>
> ✅ **AMENDED 2026-09-06 (multi-library survey dispatch 4, agent W10-FED-PROV):
> §7.6b is NEW — the estate INDEX's hand-edit ledger.** §7.6a counted nine edits
> in the auth Worker and stopped there; the survey counted the estate at **~28
> across four repos, of which the two provisioners named 3.** §7.6b carries the
> other eight, headed by the two that do not fail politely (the `entry.source`
> CHECK migration, whose diagnostic command truthfully answers a different
> question, and `UNSCOPED_LOOKUP_EXCLUDED`, which fails OPEN). Every one is now
> PRINTED by both `scripts/provision-catalog.mjs`, and step 12 of each writes
> the `estate_catalog` registry row — so the apex label maps §7 listed are no
> longer hand edits at all.
> **Status:** TRACKED — **BEING BUILT.** ⚠️ The old *"DESIGN ONLY. Nothing is
> built."* line here was true until **2026-09-05 14:24Z**, when **§10 phases 1
> and 2 landed and were deployed**: migration `0018_catalog_requests.sql` is
> applied to remote `estate_auth`, the six routes of §3.6 answer on
> `auth.heygabi.ai`, and `/api/estate/me` carries `catalogs`. Commits
> `6b1f686` (migration + names module), `9df0b51` (routes + 52 tests),
> `2f55065` (`/me`); `estate-auth` version
> `ecf3f86a-5ac9-44c6-9632-8073133c45fd`; the deploy line with its full
> verification list is in [`../deploys.log`](../deploys.log). 🔴 **NO SIGNED-IN
> REQUEST HAS EVER BEEN FILED** — see §10's phase rows for what that leaves
> unproven. The owner's ask of **2026-09-05 06:26 Phoenix** — *"Remember that
> doc about requesting a board game or book site? Time to build that."* — is
> what moved it; the work log is [`../TODO.md`](../TODO.md)'s top item.
>
> ✅ **AMENDED the same day, 2026-09-05 ~06:50 Phoenix.** The owner answered the
> first open question — *"Both"* — so the **Games** card gets the same "+" and
> the same flow as Books. §4.6, §7.6 and §8 are now DECIDED rather than
> conditional, the request row gains a **`kind`** column (§3.2), and three open
> questions remain in §9.
>
> 🔴 **THIS FILE IS THE ONLY RECORD OF THE DESIGN.** It was recovered on
> 2026-09-05 from three places, none of them a repo: the private mockup
> artifact **"Request a Catalog"** —
> <https://claude.ai/code/artifact/717169ac-af10-4b3a-9598-cf1f2ae38f11>
> (six-step cyberpunk walkthrough, 2026-08-24, updated the same night with the
> sealed key + the owner-editable Accept) — and two Opus research drafts written
> to a scratchpad that has since been recreated (agents `a33af8314947561ad`,
> phase 1: flow / data model / admin UX; `aefc2df1cbb203f17`, phase 2: the
> ten-step provisioning spec, the automatable-vs-manual ledger, the sealed key).
> The drafts' arguments are carried over; their **file:line citations were
> re-measured today and several were wrong** — every correction is listed in
> §11.
>
> Last verified: **2026-09-05**. **VERIFIED against the repos today:** the
> migration numbering (`apps/auth-worker/migrations/`), `me.ts`'s answer shape,
> `env.ts`'s `CONSUMER_APPS` / `appTokenFor()` / `EstateUserRow`,
> `middleware/auth.ts`'s four predicates, the Books **and** Games card markup in
> `sites/heygabi-home/public/index.html`, `admin/index.html`'s section ids and
> `admin.js`'s size and structure, `assets/apex-admin-link.js` in full,
> `.gitignore`'s `keys/*` rule, `library_catalog`'s `[env.friend]` block and
> `package.json` twins, `push-secrets.mjs`'s per-instance refusal lists,
> `details-sweep.ts`'s `sweepMode()`, and `Board_Game_Catalog`'s current
> single-instance shape.
> ⚠️ **NOT verified:** anything live. No production request, no D1 read, no
> `wrangler secret list`, no browser, no Cloudflare or Firebase console. Effort
> figures are **labelled guesses**. The phase-2 draft's citations into
> `library_catalog/docs/access/second-instance.md` were not re-checked line by
> line (the file exists and is current; its line numbers are carried over
> unverified and marked as such).

---

## 1. Purpose

A signed-in estate member presses a **"+"** on the **Books** card *or* the
**Games** card of <https://heygabi.ai> and asks for a catalog of their own —
`<them>.heygabi.ai`, a full second (third, fourth) instance of that app with
its own database, its own covers bucket and its own shelf. The owner sees the
request on `/admin`, can **edit the address and display name before granting**,
accepts, and is handed a pre-filled provisioning runbook.

✅ **BOTH CARDS — decided by the owner 2026-09-05 ~06:50 Phoenix ("Both").**
This was open question #1 until that morning; it is now settled, and §8 is a
build section rather than a conditional one. One request table, one form, one
admin queue, one "+" component — separated by a **`kind`** column
(`books` | `games`) and nothing else. ⚠️ **The two halves are NOT the same
size**, and the difference is entirely in provisioning, never in the product:
`library_catalog` has a working second-instance pattern to copy;
`Board_Game_Catalog` has **none of that machinery** and must grow it first
(§7.6, §8).

**The one honest headline, and the whole reason this doc is long:** standing up
a catalog today is a **~10-step operation across three consoles, a
`wrangler.toml` edit, an auth-worker code + migration change, two secret
ceremonies and a guarded deploy**. About half is API/CLI-automatable; the other
half is genuinely manual, and the two steps that must stay manual are exactly
the *access-increasing* and *code-review-gated* ones this estate already fences.
🔴 **So Accept never deploys.** It sets a status and hands over a checklist. A
button that pretended otherwise would be the shipped-≠-verified failure with a
catalog's worth of blast radius behind it.

---

## 2. The flow

### 2.1 Requester side

| # | Step | Detail |
|---|---|---|
| 1 | **The "+"** | Bottom-right of the **Books** card and of the **Games** card. Shown only when signed in **and** owning **zero** catalogs *of that kind* (§4) |
| 2 | **Modal opens** | *"Request a book catalog"* / *"Request a board-game catalog"*, anchored to the card that was pressed. The `kind` comes from which card was pressed. ⚠️ **It IS browser-supplied — there is no server-side provenance for a button press — so it is validated against the closed list `('books','games')` at the route and pinned by the `CHECK` constraint. Anything else is a 400, never a default** |
| 3 | **Identity is pre-filled, never typed** | The SSO display name + email already in hand: *"You'll be the admin of this catalog — signed in as … "*. ⚠️ **No email field exists.** The identity is the session's, so it cannot be claimed |
| 4 | **Two fields** | **Address** — `[______].heygabi.ai`, live-validated for shape and availability (§3.3). **Display name** — what shows on heygabi.ai, seeded from their first name, fully editable |
| 5 | **Optional Claude key** | *"…so your catalog runs its own AI lookups."* **Sealed on submit** — encrypted before it leaves the browser, rendered to nobody, logged nowhere (§6) |
| 6 | **Required review step** | The form **cannot POST from the fields**. A Review state restates everything, including *"the estate owner reviews every request before a catalog is created."* Buttons: Back / Submit |
| 7 | **Submit** | The "+" is replaced **in place** by a *"Requested — pending review"* pill. No double-submit |
| 8 | **Persistent** | A row in the estate directory D1 (§3), not session state — it survives reloads, redeploys and time |

### 2.2 Owner side

| # | Step | Detail |
|---|---|---|
| 9 | **Banner on `/admin`** | *"1 estate user has requested a physical book catalog. [Review →]"* — a render of the data, never a toast; gone when the last pending is resolved |
| 10 | **"Catalog requests" section** | A collapsed `<details>` with a live count, following the `#verse-queue` precedent exactly (§5) |
| 11 | **Decline** | Two-tap confirm → `declined`, with an optional worded reason. ⚠️ **The row is kept** — nothing is hard-deleted, and the requester's "+" returns so they can ask again |
| 12 | **Accept** | Two taps, then an **Accept panel** — ⚠️ **the owner may edit the address and the display name before granting** (owner, 2026-08-24 23:48Z), and may set a Claude key himself. Accepting sets `accepted` and reveals the pre-filled runbook |
| 13 | **Provision** | §7, by hand, from a dev machine. 🔴 **Accept never deploys** |
| 14 | **Mark live** | A later two-tap records the real instance + host and sets `live`. The requester is now the admin of their own catalog and their "+" is gone for good |

### 2.3 Lifecycle state line

```
        (requester)                    (owner, /admin)              (owner, dev machine)
  requested ──────────▶ pending ──┬──▶ declined            (kept; the + returns)
                                  │
                                  └──▶ accepted ──▶ provisioning ──▶ live
                                       (+ optional                    (requester = admin;
                                        Claude key)                    + gone for good)
```

- `pending` is the **only** state that raises the banner.
- `accepted` reads **"being set up"** on the requester's side — never "live".
- `live` is terminal-good; `declined` is terminal and re-requestable.

⚠️ **`accepted` ≠ `live`, and the gap is a person doing ten manual steps.** This
is the same four-status honesty `universe-add-verse-design.md` §3.4 argued for
`approved` ≠ `landed`, for the same reason: between them, somebody has been told
yes and nothing exists.

---

## 3. Data model

### 3.1 Where the row lives

**The auth Worker's estate D1** (`estate_auth`, binding `DB`,
`apps/auth-worker/wrangler.toml`) — a new **additive** migration.

⚠️ **THE NEXT FREE MIGRATION NUMBER IS `0018`.** Measured 2026-09-05:
`apps/auth-worker/migrations/` holds `0001`…`0017`, with `0016_billing_policy.sql`
and `0017_universe_requests.sql` the two most recent. The phase-1 draft proposed
`0016_catalog_requests.sql`; that number was taken while this sat unbuilt, and
`0017` was taken after it — **exactly the drift `0017_universe_requests.sql`'s
own header records.** Re-check the directory before writing the file; do not
trust this sentence either.

**Why here and not in a catalog's own D1:** the request exists *before any
catalog exists*, so it cannot live in the catalog it asks to create. The estate
directory is the one store that spans people estate-wide, the only D1 whose
write protocol is not bulk-replace, and the one `/admin` already talks to.

### 3.2 The table

```sql
-- 0018: catalog requests. PURELY ADDITIVE — one CREATE TABLE IF NOT EXISTS on a
-- new object plus its index. No ALTER, no DROP: the property that made
-- 0012/0013/0014/0015/0016/0017 safe to apply remotely and unattended.
--
-- 🔴 A ROW HERE IS A REQUEST, NOT A CATALOG. Nothing reads this table to decide
-- what exists. A catalog exists when a wrangler env block, a D1, a bucket, a
-- hostname and a deploy exist — see §7.
CREATE TABLE IF NOT EXISTS catalog_request (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  kind                   TEXT    NOT NULL DEFAULT 'books'
                                 CHECK (kind IN ('books','games')),
  requester_email        TEXT    NOT NULL,   -- lowercased; the estate join key
  requester_uid          TEXT,               -- Firebase uid at submit; recorded, never joined on
  requester_display_name TEXT,               -- SSO display-name snapshot at submit
  desired_subdomain      TEXT    NOT NULL,   -- normalised [a-z0-9-], 3-40
  display_name           TEXT    NOT NULL,   -- the catalog's public name
  status                 TEXT    NOT NULL DEFAULT 'pending'
                                 CHECK (status IN ('pending','accepted','declined','live','cancelled')),
  extra                  TEXT,               -- JSON blob, stored whole and unparsed (§3.4)
  decided_by             INTEGER REFERENCES estate_user(id) ON DELETE SET NULL,
  decided_at             TEXT,
  decline_reason         TEXT,               -- the worded reason, surfaced to the requester
  provisioned_instance   TEXT,               -- on `live`: the wrangler env actually created
  provisioned_host       TEXT,               -- on `live`: the real hostname
  reader_key_set         INTEGER NOT NULL DEFAULT 0,  -- BOOLEAN ONLY (§6)
  owner_key_set          INTEGER NOT NULL DEFAULT 0,  -- BOOLEAN ONLY (§6)
  created_at             TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_catalog_request_status ON catalog_request(status);
CREATE INDEX IF NOT EXISTS ix_catalog_request_kind   ON catalog_request(kind, status);
```

⚠️ **`kind` is a COLUMN, not a second table, and not a value in `extra`.**
It is a closed vocabulary the schema itself enforces, it decides which
provisioning ledger applies (§7.6), and §4.3's show/hide logic queries it — so
it must be indexed and constrained, not buried in a JSON blob the renderer reads
tolerantly. ⚠️ **`DEFAULT 'books'` is for the migration's own safety only** (an
insert that forgets the column lands as the kind that has a working provisioning
path, not as one that does not); the **route always sends it explicitly** and a
missing `kind` on the wire is a 400.

⚠️ **`desired_subdomain` is deliberately NOT `UNIQUE` in the schema.** Uniqueness
is enforced at submit against live catalogs **and open pendings**, so a decline
frees the name. A DB constraint would hold a declined request's address hostage
forever. ⚠️ **And uniqueness is checked ACROSS both kinds, never per kind** —
there is one `heygabi.ai` DNS namespace, so a books catalog at `amber.` and a
games catalog at `amber.` are the same hostname and cannot both exist.

⚠️ **The two key columns are BOOLEANS and can never be anything else.** No
ciphertext, no value, no hint. §6 is why.

### 3.3 Subdomain validation and the reserved list

- **Shape:** `^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$` — lowercase, 3–40 chars.
- **Reserved:** `www, auth, index, discord, docs, ebooks, audiobooks,
  boardgames, library, padhard, status, admin, api, bookcovers, covers,
  gamecovers`, plus every existing estate route.
- **Not taken:** no `live` row and no open `pending` holds the name.

✅ **AS BUILT 2026-09-05 — `apps/auth-worker/src/catalog-names.ts` is the one
module, and it holds the list, the gathering method and the dates.** *"Plus
every existing estate route"* was resolved by grepping all three repos'
`wrangler.toml` route/custom-domain blocks and the whole of
`sites/heygabi-home/` for `*.heygabi.ai`; that added **five** names the list
above does not carry — `audiobook-api`, `shelf`, `sam` (⚠️ **retired**, the
second library instance's hostname before `padhard`), `books` (⚠️ reserved
**because** [`HEYGABI_LAYOUT.md`](HEYGABI_LAYOUT.md) §1.1 decided it must not
exist) and `search`. ⚠️ **`amber` is deliberately NOT reserved** — it is §7.2's
worked example, not a routed host. The module names the source of each entry;
this list is not re-stated there, and that one is not re-stated here.
⚠️ **The list is a measurement with a date:** a new estate hostname must be
added to that module in the same commit that routes it, or the first person to
ask for that name is told it is free.

⚠️ **ONE reserved list, ONE validator, covering BOTH cards.** The list is a
property of the `heygabi.ai` namespace, not of a catalog kind — a per-kind copy
would let a games request take `bookcovers.` because the games validator had
never heard of it. Centralise it in one module that the shape check, the
availability check and both cards' live form checks all import. Two copies of a
hostname list is two copies that drift, and the drifted one is always the check
that mattered.

⚠️ **The check runs SERVER-side on submit as well as live in the form.** The
browser's copy is a convenience; the row that lands in D1 is the one that
matters. (Verbatim the rule `universe-add-verse-design.md` §3.3 established for
the alias check.)

### 3.4 Extensibility

`extra` is **JSON text stored whole and unparsed** — the `estate_prefs` (0014)
and `universe_request.payload` (0017) idiom, for the reason those two both
state: the shape will grow, and a schema naming today's fields needs a migration
the day a new one is wanted. Candidates already named: requested theme, starting
role posture, a note to the owner, a seed-import source, GABI on/off. The
renderer reads `extra` **tolerantly** — a missing key is a default, never an
error, the same tolerance `agent-board-contract.md` requires of the board
renderer.

### 3.5 Lifecycle rules

- A decision is **never un-made** into `pending`.
- **Rows are never deleted.** A declined request stays; a re-request is a second
  row. (The `estate_user` discipline, applied here.)
- A `live` row records the **real** instance and host, and is the source of
  truth for *"who owns which catalog"* — §4 depends on it existing.

### 3.6 Route contract — pinned 2026-09-05 so parallel builds agree

Mirrors `apps/auth-worker/src/universe-requests.ts` (0017's routes) in shape,
guards, error grammar (`{error, detail}` worded for a person, never a bare
status) and CORS registration (`index.ts:192–194` idiom). New module
`apps/auth-worker/src/catalog-requests.ts`; reserved list + shape check in
`apps/auth-worker/src/catalog-names.ts` (the ONE module of §3.3 — the home site
fetches the same list via the availability route rather than keeping a copy).

| Route | Guard | Body / query | Answer |
|---|---|---|---|
| `GET /api/estate/catalogs/availability?name=` | `requireApprovedMember()` | `name` | `{ok:true, name, available:bool, reason:'shape'\|'reserved'\|'taken'\|null, detail}` — `taken` = a `live` row OR an open `pending`/`accepted` row of EITHER kind |
| `POST /api/estate/catalogs/requests` | `requireApprovedMember()` — status must be `approved`; anything else is 403 with the four-cause wording | `{kind:'books'\|'games', desired_subdomain, display_name, extra?}` — missing/unknown `kind` → 400 `bad_kind` | 201 `{ok:true, id, kind, desired_subdomain, display_name, status:'pending', detail}`; 409 `already_requested` / `taken`; 400 `bad_subdomain` / `reserved` |
| `GET /api/estate/catalogs/requests` | `requireApprovedMember()` | — | `{requests:[…], scope:'mine'\|'all', is_approver}` — approver sees every row **with** requester identity; a member sees only own rows |
| `POST /api/estate/catalogs/requests/:id/decide` | `requireApprover()` | `{decision:'accept'\|'decline', desired_subdomain?, display_name?, reason?}` — accept may edit the two fields (re-validated, availability re-checked); decline **requires** `reason` | `{ok:true, id, status, …}`; 409 `not_pending` |
| `POST /api/estate/catalogs/requests/:id/live` | `requireDevops()` | `{provisioned_instance, provisioned_host, owner_key_set?, reader_key_set?}` | `{ok:true, id, status:'live'}`; only from `accepted` |
| `POST /api/estate/catalogs/requests/:id/withdraw` | `requireApprovedMember()`, own row only | — | `{ok:true, id, status:'cancelled'}`; only from `pending` |
| `GET /api/estate/me` | existing | — | **adds** `catalogs: [{id, kind, status, desired_subdomain, display_name, provisioned_host}]` — the caller's rows with status in `pending`,`accepted`,`live`, newest first; `[]` when none; the field is **absent** (not `[]`) when the table is missing, so the home site's fail-hidden path fires |

Wire row shape (both list routes): `{id, kind, status, desired_subdomain,
display_name, extra (parsed, tolerant), created_at, decided_at, decline_reason,
provisioned_host, reader_key_set, owner_key_set}` plus, for approvers only,
`{requester_email, requester_display_name}`.

---

## 4. The "+" on the home cards

### 4.1 Placement — bottom-right, on both cards

**Bottom-right** (owner, 2026-08-24 23:26Z — this **supersedes** the phase-1
draft's *top-right*, and the mockup renders it bottom-right), on the **Books**
card and the **Games** card (owner, 2026-09-05 ~06:50 Phoenix: *"Both"*).

The Books card is `div.card.multi` at
`sites/heygabi-home/public/index.html:714`, inside the `<li>` at 710–725, with
its two hardcoded destinations at 721–722 (`!Sky` → `library.heygabi.ai`,
`Samantha` → `padhard.heygabi.ai`). ⚠️ **It is a `div`, not an `<a>`** — because
it already holds two links rather than one — so a small circular `.card-add`
button in the corner is a legal, distinct tap target that leaves both links
working.

🔴 **The Games card is NOT in that shape, and this is the one piece of the
front-end work that is not a copy-paste.** `sites/heygabi-home/public/index.html:728–737`
is an `<a class="card">` wrapping the **whole cell** — and **a `<button>` cannot
be nested inside an `<a>`**: it is invalid HTML and the click target is ambiguous
in every browser. So the Games card must first be converted to the
`.card.multi` shape (a `div` holding the `boardgames.heygabi.ai` link plus the
button), which is a real, deliberate change: the card stops being a single
whole-card tap target.

⚠️ **The estate has already paid that exact cost once, on purpose, and wrote
down why** — `index.html:653–663`, when Universes & series became a two-destination
cell: *"Cost, stated because it is a real one: this card is no longer a single
whole-card tap target."* The CSS comment there names `.card.multi` as **the
generalised pattern for exactly this**, so the conversion follows an existing
decision rather than making a new one. Do it as its own commit, before the "+"
lands, so a regression in the Games link is separable from a regression in the
button.

### 4.2 The signal it needs — and it does not exist yet

🔴 **The estate has no "owns a catalog" fact today.** Measured 2026-09-05,
`GET /api/estate/me` (`apps/auth-worker/src/me.ts`, route
`apps/auth-worker/src/estate.ts:402`) answers exactly six fields:

```
status · is_approver · is_devops · dev_access · visibility[] · billing_denied{}
```

⚠️ **`visibility` is which catalogs you may SEE, not which you own** —
`CATALOGS = ['audiobook','library','games','library2','ebooks']`
(`visibility.ts:45`), and `PUBLIC_CATALOGS = ['audiobook']` (`:52`). Nothing in
the estate answers *"is this person the owner of a catalog"*.

⚠️ **The phase-1 draft listed FIVE fields.** `billing_denied` was added
2026-09-02 by the LLM-billing build (`me.ts:75`). Anything extending `/me` must
be written against the six-field answer, and against `meAnswer()`'s three
branches — owner break-glass, not-in-directory, and the row — each of which
returns the full shape.

**So this feature introduces the ownership signal**, sourced from
`catalog_request`: extend `/api/estate/me` with a `catalogs` array (or ship a
sibling `GET /api/estate/me/catalogs`), answering the caller's own `live` rows
plus any open `pending`/`accepted`. ⚠️ **Every entry carries its `kind`** —
§4.3's show/hide is a per-card question, so a flat list of hostnames is not a
usable answer.

### 4.3 Show / hide

⚠️ **The rule is PER KIND, evaluated separately for each card.** A person who
owns a books catalog may still ask for a games catalog — their Books "+" is gone
and their Games "+" is not.

| Caller state, *for that card's kind* | That card's "+" |
|---|---|
| Signed out | **not rendered** (on either card) |
| Signed in, no catalog of this kind, no open request of this kind | **shown** |
| Signed in, a `pending` or `accepted` request of this kind | replaced by a **"Requested — pending review"** pill |
| Signed in, owns a `live` catalog of this kind | **hidden, permanently** |
| The probe failed | ⚠️ **hidden — fail-quiet** (both cards) |

So the `catalogs` array of §4.2 carries the **kind** on every entry; a flat list
of hostnames cannot answer this question.

### 4.4 The auth seam it reuses

`sites/heygabi-home/public/assets/apex-admin-link.js` (81 lines, read in full
2026-09-05) is the exact seam and needs no change to be copied:

- listens for `estate-search:auth` on `#find-search` (`:50`; the event is
  dispatched by `assets/estate-search.js:612`),
- takes `e.detail.user`, dedupes on `user.uid` so it probes once per sign-in
  (`:57–58`),
- gets a token from `search.authAdapter?.idToken()` (`:59`),
- `GET https://auth.heygabi.ai/api/estate/me` with a bearer (`:62–64`),
- re-checks `probedFor !== user.uid` after the await, so a fast sign-out cannot
  land a stale answer (`:65`),
- and on **any** failure — a non-ok status or a thrown fetch — leaves the
  affordance **hidden** with a comment saying so (`:66–69`, `:77–79`).

⚠️ **Copy the fail-hidden posture, not just the fetch.** *"The links are
conveniences, the pages exist without them and enforce themselves"* — the same
sentence has to be true of the "+": the submit route enforces the gate
server-side, and the button is a curtain.

### 4.5 The confirm step is part of the button, not a nicety

The modal cannot POST from its fields (§2.1 step 6). This mirrors the estate's
confirm-lane grammar — propose → restate → confirm → apply — argued in
[`gabi-confirm-lanes-design.md`](gabi-confirm-lanes-design.md).

### 4.6 ✅ Both cards — what is shared and what is not

The owner's words on 2026-08-24 were *"a board game or book site"*; the mockup
showed Books only, and the question was left open until **2026-09-05 ~06:50
Phoenix: "Both."**

| Piece | Books | Games |
|---|---|---|
| The "+" component, the modal, the review step, the pending pill | one implementation | **the same one**, parameterised by `kind` |
| The card markup it attaches to | `div.card.multi` — ready today | 🔴 **must be converted first** (§4.1) |
| Submit / list / decide / mark-live routes | one set | **the same set** |
| Reserved list + subdomain validator | one module | **the same module** (§3.3) |
| The `/admin` queue | one section | **the same section**, rows badged by kind (§5.3) |
| Provisioning | `library_catalog`'s `[env.friend]` pattern | 🔴 **different, and larger** — §7.6 and §8 |

⚠️ **The split is: the PRODUCT is shared, the PROVISIONING is not.** Building
two of anything above the provisioning line would be the duplicate-surface
failure the estate's own rules name — one fact, one home, and that applies to
surfaces as much as to documents.

---

## 5. The `/admin` Members page

`sites/heygabi-home/public/admin/` — `index.html` (987 lines) +
`admin.js` (**3,151** lines, measured 2026-09-05; the phase-1 draft said
~2,461). Approver-gated, apex-CORS-only, backed by `GET /api/estate/users`.

### 5.1 What the page actually looks like today

⚠️ **The draft's *"three collapsible sections"* is stale as a description of the
page.** The member directory is still three `<details>` groups of `li.user`
cards (`admin.js:141–149`, `:328`), but above `#controls` (`index.html:781`) and
`#users` (`:946`) there are now three top-level collapsed panels:

| Panel | `index.html` | Rendered by |
|---|---|---|
| `#permission-map` | 711–715 | `admin.js:2171` |
| `#spending-panel` | 740–744 | `renderSpendingPanel()`, `admin.js:2261` |
| `#verse-queue` | 767–772 (with `#verse-queue-count`) | `renderVerseQueue()`, `admin.js:2614` |

✅ **A FOURTH panel landed 2026-09-05 (`7acc497`) — this feature's own**, placed
**first** among them per §5.3, with `#catalog-banner` above the four:
`#catalog-queue` / `#catalog-queue-count` / `#catalog-queue-body`, rendered by
`renderCatalogQueue()`. The line numbers in the table above shift by that
insertion; §10.1 is the as-built record.

🔴 **`#verse-queue` is the precedent to copy, not to re-invent.** It is the
same shape this feature needs — a collapsed `<details>` with a live count,
holding rows the owner decides on, fetched in the same `Promise.all` as
everything else (`admin.js:776–795`) with the **degrade-alone** rule: an
unreachable route costs that one panel and nothing else (`:782–789`). Its header
(`admin.js:2574–2585`) states the rule this feature shares almost word for word:
*"APPROVING RUNS NOTHING. It sets a status."*

### 5.2 The banner

A notice above the sections whenever any request is `pending`, carrying a live
count and a link into the section. A **render of the data, never a toast** — it
must survive a reload and disappear on its own when the last pending resolves. A
worded notice, never a bare number.

### 5.3 The "Catalog requests" section

A fourth top-level `<details>`, placed **first** among them — it is the one
thing needing action — with a live count in the `.adv-count` span, following
`#verse-queue`'s markup and render path exactly.

Each pending card shows: requester name + email, **a kind badge (Books /
Games)**, requested subdomain, display name, submitted-at, any tolerant `extra`
fields, and two controls.

⚠️ **ONE section holding both kinds, badged — not two sections.** *"What is
waiting on my decision"* is one question, and the estate's own rule is one
surface per question; two panels would be two places to forget to look. The
badge is a **fact about the row**, not a filter chip and not a control.

⚠️ **The badge must be the visible carrier of a real cost difference.** A Games
accept commits the owner to §8's prerequisite work before a single provisioning
step from §7 can run. The panel should say so in words on a games row —
*"provisioning a board-game catalog needs the second-instance machinery built
first (design §8)"* — rather than presenting two rows that look identically
cheap.

⚠️ **The two controls must obey the `/admin` interaction grammar
([`../access/estate-auth.md`](../access/estate-auth.md) §9), which allows exactly
two gestures and no third:**

| Class | Gesture |
|---|---|
| **GRANT** | touching stages, nothing is written; a **Save** button *appears on that card* and commits everything staged there |
| **STATUS** | **two taps** (`confirmBtn`, `assets/estate-controls.js`): first arms, second writes, disarms after 4 s |
| **NOT A CONTROL** | words naming the cause — never a disabled control, never a button whose outcome it cannot change |

**Accept and Decline are STATUS-class: two taps.** Approve on this page has been
two-tap since 2026-08-15 (§9.2: the one-tap exception *"was a leftover, not a
rule"*), and creating a catalog is at least as consequential as approving a
member.

Cards follow their `status` column — **nothing is hand-moved between sections** —
the same mechanic as the directory's three groups.

### 5.4 Accept — the panel, and what the owner may change

The second Accept tap **opens a panel; it does not write `live`.** The panel:

1. **restates** what is about to happen;
2. ⚠️ **lets the owner EDIT the address and the display name before granting**
   (owner, 2026-08-24 23:48Z) — *"You're not locked to what they typed"*. Both
   edited values are re-validated against §3.3 exactly as the submit route
   validates them;
3. shows a reader-attached key as **sealed** — *"you can't see it and it can't
   leak; it's injected automatically"* — with **no reveal control anywhere**;
4. offers an optional **owner key** field (*"only used if the reader didn't
   attach one"*);
5. on confirm sets `status='accepted'` and reveals the pre-filled §7 runbook.

A later two-tap **"Mark live"** records `provisioned_instance` +
`provisioned_host` and sets `live`.

### 5.5 Decline keeps the row

Two-tap, optional worded reason, `status='declined'`, **row kept**. The
requester's "+" returns on their next load and they may ask again.

### 5.6 Refusal wording

Every refusal says what happened, what it needs, and how to get it —
per the estate's own rule that ⚠️ **a person must never see a bare HTTP status**:

- taken address → *"amber.heygabi.ai is already in use — pick another."*
- signed out → the "+" is not rendered at all
- already pending → the pill has replaced the "+"
- not an approver hitting the decide route → *"Accepting a catalog request is
  the owner's call."*
- ⚠️ a 500 or a timeout → *"Couldn't reach the estate directory — that's an
  outage, not a permissions problem."* **A network failure is never rendered as
  a refusal.**

---

## 6. The sealed Claude key

Two supply points: the **requester** may attach a key at submit, and the
**owner** may set one at Accept. The requester's key must be handled so the
owner can **never see it** and it can **never leak** — and ⚠️ **all four estate
repos are PUBLIC** (`KNOWN_ISSUES.md` KI-2).

### 6.1 Where plaintext may and may not exist

| Location | The requester's key |
|---|---|
| Their browser at submit | plaintext, briefly — encrypted before it leaves |
| In flight | ciphertext only |
| **D1** | 🔴 **NEVER** — only `reader_key_set` / `owner_key_set` booleans |
| Ciphertext store (private R2) | ciphertext only |
| **The admin UI** | 🔴 **NEVER** — the owner sees only *"a reader key was provided"* |
| **Logs / `wrangler tail`** | 🔴 **NEVER** |
| **Repo / any tracked file** | 🔴 **NEVER** |
| Provisioner memory at inject | plaintext, transiently — piped to stdin, never printed or written |
| The new instance's `ANTHROPIC_API_KEY` secret | plaintext at rest in Cloudflare — its intended destination |

### 6.2 The mechanism — a sealed-box envelope

1. **Mint a provisioning keypair once.** The **public** key is a build constant
   in the public web bundle (safe by design, exactly like a Firebase web API
   key). The **private** key lives only in `docs/access/keys/` — verified
   2026-09-05: `.gitignore:67` excludes `docs/access/keys/*` with a single
   negation for the README at `:70`, and ⚠️ it is `keys/*` **not** `keys/`
   *because git never descends into an excluded directory*, which would have
   silently swallowed the README too.
2. **At submit** the browser AES-GCM-encrypts the key and seals the symmetric
   key to the provisioning public key — **WebCrypto `subtle.encrypt`, no
   external library, so it is CSP-safe**. Only the envelope is POSTed.
3. **Store the envelope in a PRIVATE R2 object** keyed by request id — not a D1
   blob. The estate already runs no-public-URL buckets and binds two of them on
   this very Worker: `ESTATE_BACKUPS` (`env.ts:21`) and `ESTATE_DOCS`
   (`env.ts:48`), whose comment records that the bucket has **no public r2.dev
   URL and no custom domain**. D1 gets `reader_key_set = 1` and nothing else.
4. **Decrypt only inside the provisioner**, in memory, and pipe straight into
   `wrangler secret put ANTHROPIC_API_KEY --env <name>` over **stdin** — the
   technique `library_catalog/scripts/push-secrets.mjs` already uses
   (~`:655–673`): *"Secrets go over stdin, never argv, so they never reach a
   process list."*
5. **Delete the R2 envelope** once the secret is confirmed set.

⚠️ **The owner never decrypts to READ — only to INJECT.** No "show me the key"
path is built, anywhere. That absence, not a policy, is the mechanical guarantee
behind *"the owner can never see it."*

### 6.3 Alternatives considered

| Option | Verdict |
|---|---|
| Sealed-box envelope + private R2 + provisioner decrypt | **RECOMMENDED** — WebCrypto + wrangler + the dev machine + the existing `keys/` custody + the private-bucket precedent. **Zero new infrastructure** |
| Cloudflare Secrets Store binding | Not chosen — solves at-rest, not *custody from an untrusted submitter*; an account admin can still read it. Possibly useful later on the destination side |
| A cloud KMS | Overkill — a new vendor, a new credential, a new bill and a new recovery item, for a Cloudflare-plus-dev-machine estate |

### 6.4 Precedence — resolved at PROVISIONING time, not at runtime

There is **exactly one** `ANTHROPIC_API_KEY` per instance. `sweepMode()`
(`library_catalog/apps/worker/src/lib/details-sweep.ts:317–321`) sets
`ai = Boolean(env.ANTHROPIC_API_KEY)`; with neither AI nor donor the sweep skips
with `"no ANTHROPIC_API_KEY"` (`:919`); with a donor but no key it runs
**donor-only** (`:923`). GABI spends the same key.

So precedence is decided by **which plaintext the provisioner pipes into that
one secret**:

| # | Condition | Result |
|---|---|---|
| 1 | The requester's sealed key is present | decrypt and set it — **the reader's key wins** |
| 2 | Else the owner supplied one at Accept | set that, by the same sealed path; D1 gets `owner_key_set = 1` only |
| 3 | Else neither | **v1 (owner decision 2026-09-05, §9 row 3): set the OWNER's `ANTHROPIC_API_KEY`** — the provisioner reads it from the owner's local secret store (never from the repo, never echoed) and pipes it over stdin; D1 gets `owner_key_set = 1`. The original design here was "leave the secret unset, donor-only sweep heals for free"; that remains the fallback once the owner withdraws the key decision |

⚠️ **Reusing the estate owner's own key is a money and blast-radius decision,
and it is the owner's to make per request or as a standing choice — never the
code's default by accident.** Standing choice on record: *"Have it fall back to
my Claude key for now"* (2026-09-05 ~07:03 Phoenix). The provisioner must still
LOG that row 3 fired (`owner key used — standing decision 2026-09-05`) so a
later reader can see which instances spend his key.

⚠️ **A mechanical guard for this already exists and must not be weakened.**
`library_catalog/scripts/push-secrets.mjs:314` declares
`PER_INSTANCE_SECRETS = ['ANTHROPIC_API_KEY', 'INDEX_PUSH_TOKEN', 'INDEX_READ_TOKEN']`
and `:317` declares `PER_INSTANCE_PREFIXES = ['ESTATE_APP_TOKEN_']`, both
**refused, always** for a non-main instance — *"a bulk push that could reach one
of these is a bulk push that can silently replace her key material with the
owner's."* Rotation later is re-inject → `secret put` → **no deploy needed**.

### 6.5 Threat table

| Threat | Why it is blocked |
|---|---|
| The owner reads the reader's key | No decrypt-to-print path exists; the private key's only consumer is the `secret put` stdin pipe |
| Leak through a public repo | Plaintext is never on a tracked file; ciphertext sits in a private R2 bucket with no public URL; the private key is under `docs/access/keys/*`, gitignored |
| Leak through a D1 backup or an admin query | D1 holds booleans. The ciphertext is not even in D1 |
| Leak through logs or `wrangler tail` | stdin-only transport; neither the sweep nor GABI ever logs the key |
| The ciphertext is stolen from R2 | Useless without the provisioning private key, which exists only on the owner's machine |
| The private key is stolen | Full local compromise — the same boundary the whole estate already trusts. Mitigation: re-mint the keypair, which makes old ciphertexts undecryptable (a feature) |
| A malicious requester submits a poisoned value | It only ever becomes **their own** instance's key. Worst case their own sweep fails auth; no other instance is touched |

**The core property:** plaintext exists in exactly two transient places (their
browser at submit, the provisioner's memory at inject) and one intended place at
rest (the destination Worker's secret). Every durable, queryable, public or
owner-visible surface holds a boolean or an opaque envelope.

---

## 7. Provisioning

### 7.1 The worked example everything rests on

The only precedent is the second library instance — `padhard.heygabi.ai`,
`[env.friend]` in `bookbuddy/library_catalog/apps/worker/wrangler.toml`. ⚠️
**Measured 2026-09-05, that block is lines 341–563 of a 563-line file** (the
phase-2 draft said 275–469 / 295–469 — the file has grown since).

🔴 **Wrangler environments inherit NOTHING** — not `[vars]`, not bindings, not
routes, not triggers. Every one is restated under `[env.<name>]` or it is simply
missing on the new Worker. **That single fact is what makes provisioning long: a
new instance is a full block, not a diff.**

Resource names are **identity-neutral on purpose** — env `friend`, D1
`library-catalog-2nd`, bucket `library-2nd-covers`. Only the **hostname** is
allowed to carry identity, and it has already survived one rename
(`sam.heygabi.ai` → `padhard.heygabi.ai`) with zero other files touched.

✅ **DECIDED by the owner, 2026-09-05 08:35 Phoenix — option (a), "the split
as built"**, over (b) all-ordinal and (c) all-follow-the-person. The rule both
provisioners implement, in one `deriveNames()` each: **a name follows the
requested subdomain only if it is cheap to rename.** The wrangler env / Worker
name does (a Worker renames freely and the operator types it a dozen times);
everything that cannot be cheaply renamed is **ordinal** — D1, R2 bucket, the
games covers hostname (`gamecovers2.heygabi.ai`, because `COVERS_BASE_URL` is
written into `thumbnail_url` rows) and the estate app id / token name / `vis_`
column (a contract with the auth Worker). The hostname stays the only
identity-bearing name. The §7.2 table's `wrangler env = third` row is therefore
superseded by the sanitised subdomain; `--instance <name>` still overrides it
for a single run. Reasons for rejecting the others, for the record: (b) makes
`--env games3` say nothing about whose data a command is about to touch; (c)
bakes a member's name into resources that need a migration to rename and into
a public image hostname.

### 7.2 The ten steps — `kind = 'books'`, worked as a third library instance

⚠️ **§7.2 to §7.5 are the BOOKS path.** They are complete because
`library_catalog` already runs two instances. The GAMES path reuses their
*shape* and adds a prerequisite phase; it has its own ledger at **§7.6** and its
own gap analysis at **§8**. Do not read the ten steps below as costed for games.

Derived from the request row, never asked:

| Derived thing | Example value | Rule |
|---|---|---|
| wrangler env | `amber` | the sanitised `desired_subdomain` — **decided (a), §7.1**; `--instance` overrides |
| Worker name | `library-catalog-amber` | `library-catalog-<env>` |
| D1 name | `library-catalog-3rd` | ordinal, identity-neutral |
| R2 bucket | `library-3rd-covers` | ordinal |
| Hostname | `amber.heygabi.ai` | **the only identity-bearing name** |
| Estate app id | `library3` | catalog-named, never person- or host-named |
| Visibility column | `vis_library3` | one `ADD COLUMN` per catalog (`0007` precedent) |
| Estate token name | `ESTATE_APP_TOKEN_LIBRARY3` | app id selects the secret NAME (`env.ts:478–491`) |

**1 — D1: create + migrate.** `wrangler d1 create library-catalog-3rd` returns a
`database_id` to paste into `[[env.third.d1_databases]]`. ⚠️ **The binding stays
`DB`** — not the name wrangler suggests in its copy-paste snippet. The
`migrations_dir` is **shared**: the new D1 gets the same files as every other
instance. ⚠️ **Migrate BEFORE deploy, always** — new code never meets an old
schema. ⚠️ **Silence from migrate is a FAILED migration** — expect the checkbox
table.

**2 — R2: the covers bucket.** `wrangler r2 bucket create library-3rd-covers`,
bound as `COVERS`. ⚠️ **Both the `COVERS` binding AND `COVERS_BASE_URL`, or
neither** — the cover route refuses to write with only one. Two tiers: the
launch-fast `r2.dev` public URL (what padhard did — rate-limited and
uncacheable, fine to start) or a **custom domain plus a 1-year Edge-TTL Cache
Rule** (what the main library did — safe *only because object keys are content
hashes*, so a replaced cover is a new URL and a cached copy can never be stale).
⚠️ **A custom domain belongs to exactly ONE bucket** — `covers.heygabi.ai` is
already the audiobook bucket's, which is why library uses `bookcovers.`; a third
catalog needs a third name, checked free first.

**3 — Subdomain routing.** Declared in the toml as a Workers custom domain, not
clicked in a dashboard, so the mapping lives in git and a redeploy reasserts it:

```toml
[[env.third.routes]]
pattern = "amber.heygabi.ai"
custom_domain = true
```

`custom_domain = true` makes Cloudflare create and manage the DNS record and the
TLS certificate, with no nameserver change because `heygabi.ai` is in the same
account. ⚠️ **ORDER MATTERS** — the host must be on Firebase's authorised
domains before anyone relies on it, or sign-in fails `auth/unauthorized-domain`.
⚠️ **A LAN negative-caches a new subdomain for ~30 minutes** — test through
`*.workers.dev` meanwhile.

**4 — Firebase authorised domain.** Add the host under **Authentication →
Settings → Authorised domains** on the **`audiobook-catalog`** project. ⚠️
**`FIREBASE_PROJECT_ID` stays `audiobook-catalog` — do NOT create a second
project.** Sharing one project is the entire mechanism by which one Google
account is one person estate-wide.

**5 — Auth-worker consumer registration (⚠️ CODE + MIGRATION).** The heaviest
step, and it is in *this* repo.

⚠️ **Corrected 2026-09-05 — the four sub-steps below are NINE, and the full
ledger with every file:symbol is [§7.6a](#76a-step-5-in-full--every-hand-edit-with-filefunction).**
Read that table, not this list. It is kept here, struck where it was
incomplete, because the *reasoning* attached to each item is still the
reasoning, and because a reader who follows only these four ships a Worker that
does not compile (`siteForApp()` and `BILLING_SITES` were missing entirely) —
or, worse, one that compiles and cannot grant the catalog. **Four of the nine
fail silently; §7.6a marks which.**

1. add the app id to `CONSUMER_APPS` — verified 2026-09-05, still
   `['library', 'games', 'index', 'audiobook', 'library2']` at
   `apps/auth-worker/src/env.ts:4`;
2. declare `ESTATE_APP_TOKEN_LIBRARY3?: string` in `Env` (the block around
   `env.ts:172`) and add a `case 'library3'` arm to `appTokenFor()`
   (`env.ts:502` — ~~`478–491`~~, re-measured 2026-09-05);
3. ⚠️ **ALSO** — absent from this list until 2026-09-05 — a `case 'library3'`
   arm in `siteForApp()` (`estate.ts:118`) and `'library3'` in `BILLING_SITES`
   (`billing-registry.ts:38`). Both switches are exhaustive over
   `ConsumerApp`, so omitting either fails the BUILD, not a test;
4. add a `vis_library3` column in a new migration following
   `0007_vis_library2.sql` — ⚠️ **`DEFAULT 0`, deliberately the opposite of
   0002's `DEFAULT 1`**, because it is another household's shelf, granted by
   hand — and add the field to `EstateUserRow` (`env.ts:373` — ~~`:349`~~,
   beside `vis_library2` at `:414` and `vis_ebooks` at `:420`), ⚠️ **and to
   `CATALOGS`, `VisibilityFlags`, `storedVisibility()` and
   `visibilityToFlags()` in `visibility.ts:45/55/73/84`** — none of which the
   compiler enforces, so a catalog added to `CATALOGS` alone ships and can
   never be granted;
5. migrate the auth-worker D1, then deploy the auth Worker.

⚠️ **`vis_library3` is meaningful-to-switch-on, not a gate** — the estate gate
refuses on `status` only; visibility is cached and logged, never enforced.

**6 — The paired estate token.** Mint **one** value; set it under the **same
name** on **both** the new instance and the auth Worker. ⚠️ **PIPE FIRST, DEPLOY
SECOND** — no inert window. ⚠️ **A missing NAME fails inert** (off, nobody
locked out); **a wrong VALUE is a 401 / `estate_unreachable`**. ⚠️ **BOM-kill
ceremony applies** — `openssl rand -hex 32`, never `echo`, never a PowerShell
pipe, no trailing newline or BOM (`../access/agent-board.md` §3 is the worked
version of this ritual, written because an invisible BOM makes a bearer fail
while looking perfect everywhere a human can check it).

**7 — Per-instance secrets.**

| Secret | For | Source | Verdict |
|---|---|---|---|
| `ESTATE_APP_TOKEN_LIBRARY3` | the `/seen` bearer | minted (step 6) | auto, over stdin |
| `GOOGLE_BOOKS_API_KEY` | the ISBN rung | reuse the shared key | auto |
| `DONOR_TOKEN` | donor-first sweep — ⚠️ same value both sides or 404 | shared estate value | auto |
| `PEER_TOKEN` | cross-library peer push | shared | auto |
| `ANTHROPIC_API_KEY` | the AI half of the sweep, and GABI | **§6 sealed flow** | **special** |

Deliberately left unset so the instance ships dark: `INDEX_PUSH_TOKEN`,
`EBOOK_INGEST_TOKEN`, `AUDIOBOOK_MAPPING_TOKEN`.

⚠️ **Corrected 2026-09-05 — the drafts' *"there is no bulk path for a non-main
instance"* is no longer true as written.** `secrets:push:friend` is a real
script today (`library_catalog/package.json:28`, plus an `op` variant at `:31`)
that pushes **shared** keys from the MAIN `.dev.vars`. What survives, and is a
stronger guarantee than the old stub, is the **per-instance refusal list** of
§6.4: `ANTHROPIC_API_KEY` and every `ESTATE_APP_TOKEN_*` are refused for a
non-main instance *by name*. And ⚠️ **`.dev.vars.friend` still does not exist
and must not be created** (`push-secrets.mjs:102`).

**8 — The full `[env.third]` block.** Templated from `[env.friend]`
(wrangler.toml:341–563). Because nothing is inherited, every field is required
or missing: `name`, `[env.third.assets]` (the same `../web/dist` — **one built
PWA shipped to both Workers**), `[[env.third.d1_databases]]`,
`[[env.third.r2_buckets]]`, `[env.third.triggers] crons` (⚠️ the cron **string**
must match `DETAILS_SWEEP_CRON` exactly — the code dispatches on the string, so
"roughly the same" is a sweep that never runs), `[[env.third.routes]]`, then the
vars: `APP_VERSION`, `ENVIRONMENT`, `DEFAULT_THEME`, `GABI_PANEL`,
`COVERS_BASE_URL`, `FIREBASE_PROJECT_ID` (shared, immutable), `OWNER_EMAILS`,
`DONOR_URL`, `PEER_SELF_ID`, `PEER_SELF_LABEL`, `SITE_ORIGIN`, `PEERS`,
`ESTATE_CHECK`, `ESTATE_AUTH_URL`, `ESTATE_APP`.

⚠️ **Peer reciprocity is a redeploy of everybody else.** `PEERS` is a JSON array
of every *other* instance, so adding one means appending an entry to **every
existing instance's `PEERS`** and redeploying them all. Verified today: main
carries padhard (`wrangler.toml:223`), padhard carries main (`:477`). It is
inert without the update, so it can be deferred — but "deferred" must be written
down, not forgotten.

**9 — Admin seeding.** Per-catalog admin is **app-local** (`app_user.role`), not
an estate fact. ⚠️ Estate `status` and estate `visibility` are **not roles** and
grant no admin anywhere. Three levers:

1. ⚠️ **RECOMMENDED — `OWNER_EMAILS = <requester>` on the new env.** Forces
   `owner` at every sign-in, so they cannot be locked out of their own shelf,
   and it needs no post-sign-in promotion. **This differs from padhard on
   purpose**, where `OWNER_EMAILS` is the *estate* owner's break-glass
   (`wrangler.toml:449`) and the friend is admin through an `app_user` grant.
2. Seed an `app_user` role row — works, but the row is normally created
   `pending`/`member` on first sign-in, so it needs a pre-seed or a promotion.
   Choose this if the owner wants a **promotable/demotable** admin rather than
   an immovable owner.
3. `ESTATE_DEFAULT_ROLE` — **wrong lever**: it makes *everyone* who signs in
   there an admin.

**10 — Deploy, with the guards.** `db:migrate:third` then `deploy:third`, adding
the `predeploy:third` / `deploy:third` / `postdeploy:third` triple mirroring the
`:friend` ones verified today at `library_catalog/package.json:20–22`. Three
guards run: **`check-clean.mjs`** (refuses a dirty tree — ⚠️ **the deploy
uploads the working-tree `apps/web/dist`**, so use a `git worktree add <tmp>
HEAD` checkout rather than `ALLOW_DIRTY_DEPLOY=1`), **`deploy-guard.mjs
--instance=third`** (refuses when the live commit is not an ancestor of HEAD,
checked against the last `deploys.log` line **of the same instance**; a
first-ever deploy skips the ancestry check), and **`deploy-done.mjs
--instance=third`** (appends the log line with its `env=third` field). ⚠️ The
`.deploy.lock` is shared across instances **on purpose** — both deploys build
into the same `apps/web/dist`. ⚠️ **A rollback does not undo a migration.**
⚠️ **Verify with a cache-busting query string** — `/api/health` is edge-cached.

### 7.3 The automatable-vs-manual ledger — BOOKS

| Step | Task | Verdict |
|---|---|---|
| 1 | D1 create + migrate | **AUTO** |
| 2 | R2 bucket create | **AUTO** |
| 2 | R2 `r2.dev` public URL (launch tier) | **AUTO-ish / console** |
| 2 | R2 custom domain + Cache Rule | **MANUAL / console** — deferrable |
| 3 | Subdomain route + DNS + certificate | **AUTO** (templated toml) |
| 4 | Firebase authorised domain | 🔴 **MANUAL — checkpoint #1** |
| 5 | Auth-worker `CONSUMER_APPS` + `vis_` migration + deploy | 🔴 **MANUAL, reviewed code — checkpoint #2** |
| 6 | Mint + set the paired token, both sides | **AUTO** (stdin) |
| 7 | Per-instance secrets (Books / Donor / Peer) | **AUTO** |
| 7 | `ANTHROPIC_API_KEY` custody | **SPECIAL** (§6) |
| 8 | Template the `[env.third]` block | **AUTO** |
| 9 | Admin seed (`OWNER_EMAILS`) | **AUTO** |
| 10 | migrate-before-deploy + the three guards | **AUTO, owner-run** |

**Roughly half is automatable, and the two irreducibly-manual steps are exactly
the two that are access-increasing or code-review-gated.** Checkpoint #1 cannot
be scripted at all — the authorised-domain list is Identity Platform admin
config and `firebase-tools` has no command for it. Checkpoint #2 touches
`CONSUMER_APPS`, a security surface, and migrates the directory database.

### 7.4 The owner-run provisioner (design, later phase)

✅ **BUILT 2026-09-05 — `library_catalog` commit `b84b39f`** (runbook: that repo's `docs/access/provision-catalog.md`); ⚠️ **unexercised — nothing has run past `--dry`, so no instance exists because of it.**

`scripts/provision-catalog.mjs --request <id> [--dry] [--resume <step>]` — run
by the owner from a dev machine, **never triggered from the web**.

1. **Resumable, step-numbered, idempotent** — each step checks whether its
   artifact already exists (D1, bucket, secret, toml block, by name) and skips.
   ⚠️ **Any script that mints into a custody store and then does something
   fallible needs a resume path**, or its own error message tells you to corrupt
   your custody store — the lesson `scripts/op-rotate-pair.mjs --resume` was
   built from.
2. **Manual steps are PAUSES, not silent skips.** Checkpoints #1 and #2 print
   exact instructions (and #2 *generates* the diff and the migration as a
   proposal) and then block on typed confirmation.
3. ⚠️ **Never a dirty tree, never `git add -A`.** It stages an explicit
   allowlist (the templated toml, the new `package.json` lines, the new
   migration), commits with `-F`, and then invokes the **existing**
   `npm run deploy:third` so the real guards run — from a worktree of HEAD when
   the tree is shared with agents.
4. **Secrets flow memory → stdin only.** No value on disk, in argv, or in a
   `.dev.vars.third` that must never exist.
5. **Migrate before deploy by ordering.** The auth-worker migration stays
   human-run — the directory DB is never migrated unattended.
6. **A Cloudflare REST fallback exists but is not preferred.** The estate holds
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` and already calls
   `api.cloudflare.com/client/v4` from `scripts/backup-r2.mjs`; wrangler is the
   lower-blast-radius tool here. ⚠️ **And that token's scope is not a
   given** — `DONE.md` records it needing **Account · D1 · Edit** added by hand
   after a rotation, because the Workers template does not carry D1.

Step map: derive and validate names → D1 → bucket + launch `COVERS_BASE_URL` →
template the block and the scripts → **PAUSE #1 Firebase** → **PAUSE #2
auth-worker diff + migration** → mint and set the token → secrets including the
§6 key → commit the allowlist → migrate + deploy → verify (`/api/health?cb=`,
tail for the new app id on `src:"seen"`) → mark the request `live`. The final
output is a review link and a verification checklist.

### 7.5 The structural ceiling, stated honestly

The pattern is **one wrangler env per instance**, and each catalog costs a full
block plus an auth-worker `CONSUMER_APPS` + `vis_` change. That is workable for
a handful of household catalogs and **does not scale to many self-serve
catalogs**. True one-click self-serve needs a multi-tenancy redesign — one
Worker serving N catalogs by hostname, with a `catalog` registry replacing the
per-instance env blocks. **That is a separate, large project and is explicitly
out of scope here.** ⚠️ It is the ceiling for **both** kinds, and games hits it
from further back.

### 7.6 The GAMES sub-ledger — `kind = 'games'`

The ten steps of §7.2 apply in the same order with the same reasoning. What
changes is that **five of them have no machinery to run against yet**, because
`Board_Game_Catalog` is zero-instance-aware (§8 is the measured gap analysis).

| Step | Books | Games | Why it differs |
|---|---|---|---|
| **0 · PREREQUISITE** | none | 🔴 **Build the second-instance machinery** — §8's items 1–3 | There is no `[env.*]` block, no script twin, no `d1.mjs`, and the estate identity is hard-coded. **This is not configuration; it is a build** |
| 1 · D1 create + migrate | AUTO | **AUTO once `db:migrate:<name>` exists** | The script twin does not exist today |
| 2 · R2 bucket | AUTO | AUTO — ⚠️ needs its **own third covers hostname**; `gamecovers.heygabi.ai` is taken | A custom domain belongs to exactly one bucket |
| 3 · Route + DNS + cert | AUTO | **AUTO** — identical, `custom_domain = true` in the new block | no difference |
| 4 · Firebase authorised domain | 🔴 MANUAL | 🔴 **MANUAL — identical.** Same `audiobook-catalog` project, same absent CLI | no difference; ⚠️ **never a second Firebase project** |
| 5 · auth-worker `CONSUMER_APPS` + `vis_` | 🔴 MANUAL | 🔴 **MANUAL — identical in this repo.** ⚠️ **It is NINE hand edits, not two** — the full ledger is §7.6a below; ~~`games2` + `vis_games2`~~ named two of them | ⚠️ the two this row used to name are the two that are *not* compile-enforced |
| 5b · the app asserting that identity | reads `ESTATE_APP` from its env block | ✅ **BUILT — `ESTATE_APP` is config now** (`apps/worker/src/lib/estate-app.ts`, `ESTATE_APPS = ['games','games2']`, commit `fc17ea3`). ~~🔴 **CANNOT — the id is hard-coded** (`env.ts:141`, fixed `ESTATE_APP_TOKEN_GAMES`)~~ | ⚠️ **Corrected 2026-09-05** — measured by reading `estate-app.ts` (`ESTATE_APPS`, `APP_TOKEN_VAR`, `estateAppToken()`) and `apps/worker/wrangler.toml` (`ESTATE_APP = "games"` at `:189`, the commented `games2` at `:358`). The hard-coding, and the silent-misidentification risk it carried, is gone; `estate-app.test.ts` is the same-id build guard |
| 6 · Paired token | AUTO | **AUTO** | ⚠️ **Corrected 2026-09-05** — ~~AUTO only after 5b; blocked by 5b~~. 5b landed (`fc17ea3`), so the secret NAME now follows `APP_TOKEN_VAR[ESTATE_APP]` rather than a constant, and this row is unblocked |
| 7 · Per-instance secrets | AUTO | AUTO — a different set (`BGG_API_TOKEN`, `GAMEUPC_API_KEY`), and that repo's `push-secrets.mjs` already has a real allowlist | ⚠️ **port the REFUSAL, not a working bulk path** (§6.4) |
| 7 · `ANTHROPIC_API_KEY` custody | SPECIAL (§6) | **SPECIAL — identical.** The sealed flow is transport-agnostic | ⚠️ but see the sweep note below |
| 8 · The env block | AUTO by templating | **AUTO once a block exists to template from** | there is no `[env.friend]` here to copy |
| 9 · Admin seed | AUTO (`OWNER_EMAILS`) | **AUTO** — same lever | no difference |
| 10 · Guarded deploy | AUTO, owner-run | **AUTO, owner-run** — ✅ `deploy-guard.mjs` + `deploy-done.mjs` **now exist** in that repo; they need the `--instance=` parameter | ⚠️ land the guards' instance-awareness as **one change to working code**, not two new pieces at once |
| — | donor-first sweep heals for free | 🔴 **NO donor, no peers, nothing** | §8 item 4 |
| — | `RATE_LIMITER` — n/a | ⚠️ **OPEN QUESTION** — per-Worker or per-account counters? | §8 item 3, **must be measured** |

**Two consequences worth stating plainly:**

1. ✅ **Step 5b was a hard blocker in the OTHER repo, and it is CLOSED.**
   ⚠️ **Corrected 2026-09-05** — ~~it is a **prerequisite**, not a nicety;
   without it a second games instance is not merely unconfigured, it is
   *misidentified*, and misidentification fails **silently**~~. Measured by
   reading the code: `"games"` is lifted into an `ESTATE_APP` var
   (`Board_Game_Catalog/apps/worker/src/lib/estate-app.ts`, `ESTATE_APPS`,
   `APP_TOKEN_VAR`, `estateAppToken()`; commit `fc17ea3`), the build guard
   exists beside it as `estate-app.test.ts`, and 🔴 **the failure direction is
   deliberately `null`, not a fall back to `'games'`** — an unrecognised
   `ESTATE_APP` makes the Worker say it cannot name its site rather than
   attributing a second household's spend to the main catalog. The silent
   misidentification this item warned about can no longer happen. What remains
   on this row is the *other* repo's nine hand edits — §7.6a.
2. ⚠️ **The §6 key precedence has a weaker fallback on the games side.** For
   books, "no key from either party" still leaves a **donor-only sweep** healing
   for free against the main library. For games there is no `DONOR_URL` and no
   donor route, so *no key means no self-healing at all*. **The Accept panel
   must say that on a games row** rather than reusing the books sentence — the
   mockup's *"the free donor sweep still runs"* is **true for books and false
   for games**.

### 7.6a Step 5 in full — every hand edit, with file:function

⚠️ **Written 2026-09-05 because the ledgers above and §7.2 step 5 both
UNDERSTATED this step**, and it is the one step that is code review on a
security surface. §7.6 row 5 said *"`games2` + `vis_games2`"* and §7.2 step 5
listed four sub-steps; the real count is **nine edits in one repo**
(`catalog-platform/apps/auth-worker`), and — the part that matters — **the two
the old ledgers named are among the ones the compiler does NOT catch.**

Measured 2026-09-05 by reading each symbol, not by grepping for a name.
`<app>` is the new consumer id (`games2`, `library3`, …); `<APP>` is it
uppercased.

| # | File : symbol | The edit | Missed ⇒ |
|---|---|---|---|
| 1 | `src/env.ts:4` — `CONSUMER_APPS` | add `'<app>'` to the array | 🟡 **silent** — the bearer is simply never recognised; `identifyApp()` answers `null` and the consumer gets a 401 it cannot explain |
| 2 | `src/env.ts:172` area — `interface Env` | declare `ESTATE_APP_TOKEN_<APP>?: string` | 🔴 build fails at edit 3 |
| 3 | `src/env.ts:502` — `appTokenFor()` | a `case '<app>': return env.ESTATE_APP_TOKEN_<APP>;` arm | 🔴 **build fails** — the `switch` is exhaustive over `ConsumerApp` with no `default` |
| 4 | `src/estate.ts:118` — `siteForApp()` | a `case '<app>': return '<site>';` arm | 🔴 **build fails** — same exhaustive-switch shape. ⚠️ **This one was missing from every ledger** |
| 5 | `src/billing-registry.ts:38` — `BILLING_SITES` | add the site id, or edit 4 has no legal value to return | 🔴 build fails at edit 4. ⚠️ **Also missing from every ledger** |
| 6 | `src/visibility.ts:45` — `CATALOGS` | add `'<app>'` | 🟡 **silent** — the catalog can never be granted or shown |
| 7 | `src/visibility.ts:55/73/84` — `VisibilityFlags`, `storedVisibility()`, `visibilityToFlags()` | one field and one line in each | 🟡 **SILENT, AND THIS IS THE WORST ONE.** `VisibilityFlags` is a separate interface from `CATALOGS`, so adding the catalog and forgetting these compiles cleanly and the flag is simply never read or written |
| 8 | `src/env.ts:373` — `EstateUserRow` | a `vis_<app>: number` field beside `vis_library2:414` / `vis_ebooks:420` | 🟡 silent, as 7 |
| 9 | `migrations/00NN_vis_<app>.sql` | one `ADD COLUMN`, following `0007_vis_library2.sql`. ⚠️ **`DEFAULT 0`**, the opposite of 0002's `DEFAULT 1` — it is another household's shelf, granted by hand. Highest existing migration on 2026-09-05: `0018_catalog_requests.sql` | 🔴 loud at runtime (`no such column`), silent in tests |

⚠️ **The apex CSP belongs in this manual ledger too — it is the tenth hand edit, and it is on the OTHER side of the estate:** `sites/heygabi-home/public/_headers` gates every cover the front door renders, and `§7.2 step 2`'s new covers hostname must be loadable from it or the new catalog's thumbnails silently blank on `/`, `/universes`, `/series` and `/admin` (find.js keeps the slot and drops the broken image, so nothing looks wrong). ✅ **For an ordinal host inside our own zone this is now AUTOMATIC** — all seven `img-src` rules carry `https://*.heygabi.ai` since 2026-09-05, so `gamecovers2`/`bookcovers2` need no edit; 🔴 **a covers host on ANY OTHER domain is still a hand edit here**, and CSP cannot express `gamecovers*.heygabi.ai` (a wildcard is only legal as the whole leftmost label — a partial one is an invalid source expression browsers silently drop), so there is no narrower pattern to reach for.

Then, and only then: **migrate the auth-worker D1, then deploy the auth
Worker** (migrate-before-deploy; the directory DB is never migrated
unattended — §7.4 item 5).

🔴 **The reason this table exists rather than a sentence: four of the nine fail
SILENTLY.** The three that break the build need no ledger — the compiler is the
ledger. The four yellow rows are the ones a person has to be told about, and
`vis_` (rows 7 and 8), which is what the old ledgers *did* name, is exactly
where the silence is deepest: a `CATALOGS` entry with no `VisibilityFlags` field
type-checks, ships, and produces a catalog nobody can be granted, with nothing
red anywhere.

⚠️ **The games side already knows this and says so** — `Board_Game_Catalog`'s
`apps/worker/src/lib/billing-gate.ts` (`billingSite()`) carries the note *"Adding
`games2` as a CONSUMER_APP therefore also needs a `games2` arm in `siteForApp()`
and a `games2` entry in the auth Worker's `BILLING_SITES`, or that repo does not
compile"*, and `scripts/provision-catalog.mjs` prints both in its PAUSE #2
runbook. The gap was in **this** document, not in the code.

### 7.6b The estate INDEX — the second hand-edit ledger, and the one that fails open

⚠️ **Written 2026-09-06 (multi-library survey dispatch 4) because §7.6a is only
half the ledger.** It counts nine edits in the **auth** Worker and stops there;
the multi-library survey's §7 counted the whole estate at **~28 hand-edits
across four repos, of which the two provisioners named 3.** The rest of the
auth-side gap (the CORS origin, `RESERVED_SUBDOMAINS`) and the whole of the
**index** Worker were in no ledger at all.

Everything below is now PRINTED by both `scripts/provision-catalog.mjs`, with
the exact diff shape, so this table is the reasoning and the scripts are the
runbook. `<src>` is the new catalog's **push** source — the id itself for a
library, and ⚠️ **not** the id for games (`games` ↔ `game`, the estate's one
vocabulary difference, owned by `search-route.ts`'s `SOURCE_FOR_CATALOG`).

| # | File : symbol | Missed ⇒ |
|---|---|---|
| 1 | `apps/index-worker/migrations/00NN_entry_source_<src>.sql` | 🔴 **EVERY PUSH IS A BARE 500.** `entry.source` carries a CHECK constraint listing the sources by name (0001, verified against the live remote `sqlite_master` 2026-09-05). The Worker passes `isSource`, the bearer, zod and the whole series plan, then dies inside `db.batch`. ⚠️ **And `wrangler d1 migrations list --remote` says *"No migrations to apply"*, which is TRUE and is not the question** — nothing is pending, one is required. Copy `0006_entry_source_library2.sql` and change one line; keep the column-NAMED copy and all four PARTIAL indexes |
| 2 | `src/read.ts:69` — `UNSCOPED_LOOKUP_EXCLUDED` | 🔴 **FAILS OPEN.** `/api/lookup` is membership-gated and deliberately NOT visibility-scoped, so this list is an allowlist INVERTED: until the new source is named here, every approved member — and every machine token via `/api/machine/lookup` — can enumerate the new shelf by title while holding no `vis_<app>` grant. Owner decision 2026-09-05 16:08: keep it fenced |
| 3 | `src/rows.ts:33` — `SOURCES` | the push is refused as an unknown source (worded, not silent). ⚠️ For a second GAMES instance also check `rows.ts`'s only branch on the value, `source === 'game'` — a new games source is folded as a BOOK unless that test becomes a set |
| 4 | `src/env.ts:187` — `pushTokenFor()` + `INDEX_PUSH_TOKEN_<APP>` | a worded 503 naming the secret. ⚠️ A **different value** per instance: the index resolves the caller FROM the value, so sharing one makes the source name meaningless and one leak revokes both catalogs |
| 5 | `src/search-route.ts:47,111` — `SOURCE_FOR_CATALOG`, `VALID_SOURCE_PARAMS` | rows land and no scoped search can ask for them |
| 6 | `src/env.ts:169,173` — `MACHINE_APPS`, `readTokenFor`, `INDEX_READ_TOKEN_<APP>` | ⚠️ **only if** the instance should use the free-details ladder. `MACHINE_VISIBILITY` (`machine-route.ts:118`) stays a default-deny either way — **being an APP is not being a SHELF** |
| 7 | `apps/auth-worker/src/env.ts:487` — the CORS origin | the new site's browser calls to the auth Worker are refused by the preflight, which reaches the page as a **NETWORK ERROR indistinguishable from the Worker being down.** Nobody debugging that guesses CORS |
| 8 | `apps/auth-worker/src/catalog-names.ts:109` — `RESERVED_SUBDOMAINS` | the next person to ask for that subdomain is told it is free. That file's header already demands it *"in the same commit that routes it"* — the pause IS that commit. ⚠️ For games, **both** hostnames (site and covers) |

❓ **And one line neither script may apply: `READ_ORIGINS`**
(`apps/index-worker/wrangler.toml`). It decides whether a browser on the new
host may read the estate index at all — **access-increasing, therefore the
owner's line and not a build's.** Both provisioners EMIT the exact line to
paste and tell him to read the LIVE value first, because pasting a stale
template would silently **revoke** an origin added since. That warning came
true within a day of being written: the list gained `padhard.heygabi.ai` on
2026-09-06 (his explicit "Yes"), hours after the template was composed.

✅ **What no longer needs a hand edit at all.** The survey's §7 also listed the
apex search labels, the series and universes holding lines and the front-door
card. Those are registry consumers since 2026-09-05
([`catalog-registry.md`](catalog-registry.md) §10a), and **step 12 of both
provisioners now writes the `estate_catalog` row**, so a new catalog is NAMED
across the estate without anybody editing a label map. ⚠️ Two deliberate
exceptions stay hand-kept: `/admin`'s `CATALOGS` (a permission surface must not
fail closed on a cache miss) and `/status`'s `INDEX_THRESHOLDS` (a threshold is
a MEASURED push cadence; a colour no measurement backs is what that page is
written against).

🔴 **The pattern across both ledgers is worth stating once.** Of the seventeen
edits §7.6a and this section list, the ones that break the BUILD need no
document — the compiler is the ledger. The ones worth writing down are the
silent ones and the two here that are worse than silent: a bare 500 whose
diagnostic command answers a different question, and a private shelf that is
readable until somebody remembers a line.

---

## 8. The Games half — ✅ DECIDED, and what it actually costs

✅ **Owner, 2026-09-05 ~06:50 Phoenix: "Both."** This section was written as a
conditional and is now a build section. It is kept in full because the *costs*
below did not change when the answer did — they are what the answer commits to.

**The board-game repo is `boardbuddy/Board_Game_Catalog`, and it is
single-instance today.** Its own
`docs/info/multi-catalog-strategy.md` (dated 2026-08-25) is the prep doc for
exactly this question. ⚠️ **Two of its facts have changed since it was
written — re-measured 2026-09-05:**

| Its claim (2026-08-25) | Measured 2026-09-05 |
|---|---|
| *"`deploy-guard.mjs` / `deploy-done.mjs` **not present on `main`**"* — an unmerged branch | 🔴 **STALE — both now exist** in `scripts/`. Its §4 phase 1 is DONE |
| `migrations/`, 28 files (`0001`…`0028`) | **30 files**, through `0030_billing_cache.sql` |

Everything else in it that matters was re-confirmed today:

| Fact | Measured |
|---|---|
| `[env.*]` blocks in `apps/worker/wrangler.toml` | 🔴 **ZERO.** The entire config is top-level. There is **no `[env.friend]` precedent in this repo at all** |
| Estate identity | 🔴 **Hard-coded.** The token is read as the fixed `ESTATE_APP_TOKEN_GAMES` (`apps/worker/src/env.ts:141`); there is **no configurable `ESTATE_APP` var**. This is the exact pre-2026-08-17 state `library_catalog` was in, and it caused a real bug there: the friend instance **silently asserted the main library's identity for months**. A second games instance would silently assert `"games"` |
| Peer / donor config | **Absent** — no `PEERS`, no `PEER_SELF_ID`, no `DONOR_URL` anywhere in `wrangler.toml`. So the free donor-first sweep that makes a second *library* cheap **does not exist for games** |
| `scripts/lib/` | Only `platform-repo.mjs` — **no `d1.mjs`**, no instance-targeting helper of any kind |
| `package.json` twins | **None.** No `:friend`-shaped `deploy:` / `secret:` / `db:migrate:` pair exists |
| `RATE_LIMITER` unsafe binding | Present, `namespace_id = "1001"` — **`library_catalog` has no equivalent** |

### What actually differs, honestly

1. 🔴 **There is no second-instance machinery to fill in — it has to be built
   first.** For Books, provisioning is *"copy `[env.friend]`, substitute
   names"*. For Games there is no block to copy, no script twin to mirror, and
   no instance-aware deploy guard. §7's ten steps become ten steps **plus** a
   preparatory refactor.
2. 🔴 **The estate identity must become config before it can differ.** Lifting
   the hard-coded `"games"` into an `ESTATE_APP` var (with a build guard like
   `library_catalog`'s `instance-estate-app.test.ts`, which fails the build if
   two instances assert the same id) is a **prerequisite**, not a nicety —
   without it the second instance is not merely unconfigured, it is
   *misidentified*.
3. ⚠️ **The `RATE_LIMITER` namespace question is open and repo-specific.**
   Nobody knows whether `namespace_id = "1001"` scopes counters per Worker or
   per account. If per account, two instances would throttle each other's
   traffic as if they were one site. This must be **measured**, not assumed;
   the cheap fix if it is per-account is a different `namespace_id` per env
   block.
4. ⚠️ **`PEERS` reciprocity is worse here than for Books**, because it does not
   exist at all. For libraries, adding an instance means appending to every
   existing instance's `PEERS` and redeploying them — annoying but mechanical
   and already-built. For games it would be **new product surface** (a
   migration, a route pair, a cron change), and `library_catalog` built its peer
   features about a day *after* its second instance existed, not simultaneously.
5. ⚠️ **The card itself is not a copy-paste** — §4.1: the Games card is an
   `<a>` wrapping the whole cell, and a button cannot live inside it. Convert it
   to `.card.multi` in **its own commit**, before the "+" lands.
6. ✅ **What does NOT differ:** the data model needs nothing new (`game`,
   `edition`, `copy` are already instance-agnostic tables that just need to
   exist once per D1), `FIREBASE_PROJECT_ID` stays shared, and the migration
   files stay shared and are applied per instance.
7. ⚠️ **`CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD`** are deprecated-but-present
   top-level vars in that repo. A new env block must **not** restate them — they
   are being removed, not extended.

**Net:** a Games "+" is a *product* change of the same size as the Books one —
the same component, the same routes, the same queue — sitting on top of a
*platform* gap the Books path does not have. 🔴 **The request/accept half is
shared code and costs nothing extra. The provisioning half is a different and
larger job, and it lives in another repo.** Sequence the build so the shared
half lands first (§10 phases 1–5) and the games platform work is its own phase
against its own repo, rather than one build straddling both.

⚠️ **The decision is made, so the honest thing this section now buys is a
WARNING, not a veto:** a games request can be *filed and accepted* the day the
shared half ships, and it cannot be *provisioned* until §8's items 1–3 land. If
those two moments are far apart, the estate reproduces its own `approved` ≠
`landed` gap on a person who has been told yes. **Either land the games platform
work before the Games "+" is switched on, or make the Games card's own copy say
plainly that a games catalog takes longer to stand up.**

---

## 9. Open owner questions — ⚠️ ONE AT A TIME, in this order

**All four answered 2026-09-05** — nothing is open. (Kept as a section so the
one-at-a-time rule's record survives.)

### ✅ Answered, kept with its date

| # | Question | Answer | When |
|---|---|---|---|
| ~~1~~ | Does the **Games** card get the same "+" and flow? | ✅ **"Both."** Both cards, one `kind` column, one shared product path — §4.6, §7.6, §8 | **2026-09-05 ~06:50 Phoenix** |
| ~~2~~ | Who may request — approved only, or `pending` too? | ✅ **"Only approved people."** The "+" renders only for estate `status='approved'` (a `pending` or `revoked` member sees no button — and never a bare refusal), AND the submit route refuses anything but `approved` server-side, since the button is a curtain (§4.4). The refusal for a pending member who reaches the route anyway says *what* (not yet approved), *what it needs* (estate approval), *how* (the owner approves in `/admin`). | **2026-09-05 ~06:58 Phoenix** |
| ~~3~~ | Sealed key in v1, or defer? | ✅ Owner, verbatim: *"Have it fall back to my Claude key for now. Defer it until everything else is built then build it. I want this all done today so the defer is until after the other bits build but not forever."* So: **v1 provisions a new catalog with the OWNER's `ANTHROPIC_API_KEY`** — an explicit owner decision that **supersedes** §6.4's and the drafts' "never silently reuse the estate owner's key" (it is no longer silent: he chose it, on this date). The requester's sealed key (§6) is built as the **LAST phase of the same build**, not dropped; until it lands the form shows no key field, `reader_key_set` stays 0, and `owner_key_set=1` is recorded when the owner's key is set at provision. | **2026-09-05 ~07:03 Phoenix** |
| ~~4~~ | Back-seed the existing owners as `live` rows? | ✅ **"Yes back seed."** Three rows, inserted by hand after migration 0018 is applied remotely (phase 6): `library` (books, the owner), `padhard` (books, Samantha — email per `library_catalog` `[env.friend]` `OWNER_EMAILS`), `boardgames` (games, the owner). Each carries `status='live'`, `provisioned_instance` = the real wrangler env (`main`/`friend`/main), `provisioned_host` = the real hostname, `decided_by` = the owner's `estate_user.id`, `extra` = `{"backseed":"2026-09-05"}` so the rows are distinguishable from real requests forever. Their "+" then hides **for that kind only** — the owner still sees a Games "+"? No: he owns `boardgames`, so both his hide; Samantha still sees a Games "+". | **2026-09-05 ~07:25 Phoenix** |

⚠️ **Note what the answer did NOT settle.** It settled *whether*, not *when* —
the games provisioning prerequisites (§8 items 1–3) are unbuilt, unscheduled and
in another repo, and §3's back-seeding question (#3 above) now covers a games
instance too, since `boardgames.heygabi.ai` is itself a `live` catalog somebody
owns.

*(The other decisions on record are in §10's header and §5.4.)*

---

## 10. Build plan

> ⚠️ **Effort figures are labelled guesses. No comparable build was timed.**
>
> **Decided, and baked into the phases below:** the owner may edit address and
> display name at Accept; the form carries an optional sealed LLM key; the owner
> may also set one; precedence is requester → owner → none (2026-08-24 23:48Z).
> The "+" sits bottom-right (2026-08-24 23:26Z). **BOTH cards get it**
> (2026-09-05 ~06:50 Phoenix, *"Both"*). The **2026-08-24 constraint *"ships only
> after dev lanes + more testing"* is SUPERSEDED** by the owner's 2026-09-05
> 06:26 Phoenix *"Time to build that."* — both dates recorded, because the older
> one explains why the drafts are shaped defensively.

| Phase | What lands | Repo / layer | Rough effort | "Verified" means |
|---|---|---|---|---|
| **0** | This doc + the §9 answers (Q1–Q3 answered 2026-09-05; Q4 back-seed still open) | `catalog-platform/docs/` | done / owner | The questions are answered on the record and this file says so |
| **1** | ✅ **LANDED + DEPLOYED 2026-09-05 14:24Z** — `6b1f686` migration `0018` + `catalog-names.ts`; `9df0b51` the six routes of §3.6 + three CORS mounts + 52 tests. `estate-auth` `ecf3f86a-5ac9-44c6-9632-8073133c45fd` | `catalog-platform` `apps/auth-worker` | ~1 day (actual: one dispatch) | **MEASURED:** migration applied to **remote** `estate_auth` BEFORE the deploy (one checkbox, 4 commands, 0.87 ms) and read back — `catalog_request` exists with `ix_catalog_request_status` + `ix_catalog_request_kind`, count 0. Suite 594 → **651 pass / 0 fail**, `tsc` clean both projects; a bad `kind` returns 400 and never a default (three tests). Live, `curl -s -D - … -o /dev/null`: unauthenticated `GET /api/estate/catalogs/availability?name=test` → **401 with the worded refusal**, not a bare status; the same on `POST …/requests`; `OPTIONS` preflight from `https://heygabi.ai` → **204** on the bare mount AND the wildcard. 🔴 **NOT VERIFIED: no signed-in request has ever been filed.** Every 200-side path is proven only against an in-memory D1 — a session cannot sign in as a person, and minting an identity against a live gate is not a test |
| **2** | ✅ **LANDED + DEPLOYED in the same sitting** — `2f55065`. `/api/estate/me` gains `catalogs`, each entry carrying its `kind` | same | ~½ day | ⚠️ **`[]` and ABSENT are opposite answers and are kept apart end to end** — `[]` is "owns nothing" and DRAWS the "+", an absent key is "cannot answer" and leaves it HIDDEN; `catalogsForMe()` returns `undefined` for the second, never throws, and `/seen` passes `null` because it did not ask. The owner is **not** special-cased: capabilities ride the break-glass, `catalogs` is a fact about rows he filed. Nine tests, incl. one pinning the six pre-existing fields unchanged. 🔴 **NOT VERIFIED: no signed-in `curl` has ever read the array** — same reason as phase 1. That, and the owner's own answer, are his step |
| **3a** | ✅ **LANDED `d475682`** — the Games card is `.card.multi`, no button | `catalog-platform` `sites/heygabi-home` | ~1 h | ⚠️ **What actually changed is where the LINK lives:** the cell is a `div` and the **host row** is now the anchor, laid out full-width so the tap target is the whole line rather than the words. One tab stop, Enter follows it, `.sr-only` "(opens in a new tab)" moved inside the link, and `focus-visible` got its own `--hue` outline because `a.card:focus-visible` no longer matches. Cost paid knowingly, as at `index.html:653–663`: no whole-card tap target, no hover lift, no sheen. `check:home` green. **NOT verified: nothing live** — 3a was never deployed alone |
| **3b** | ✅ **BUILT `1bfb5ac`** — the "+" bottom-right on **both** cards, the modal, the required review step, the pending pill, fail-hidden, per-kind show/hide. New `sites/heygabi-home/public/assets/apex-request-catalog.js`; styles in `index.html`'s own `<style>` (the `apex-admin-link.js` precedent — that module has no stylesheet either); one `data-catalog-kind` hook per card. ✅ **DEPLOYED `4875d1dd`** from a worktree of `597e40d`, after the CORS block below cleared | same | ~1 day | **VERIFIED LIVE** (`curl -s -D -`, cache-busted): `/` 200 serving both `data-catalog-kind` hooks, the Games host **link**, and the script tag; `/assets/apex-request-catalog.js` 200, 27,939 bytes, all six pinned strings; ⚠️ **no `card-add` and no `card-pending` anywhere in the served HTML** — the signed-out page carries the hooks and nothing else, which is the gate working; `verify:home` 29/29. **EXERCISED BEFORE SHIPPING, not reasoned about:** a stub-DOM harness drove the real module through all nine §4.3 rows (signed out · probe 500 · not approved · **`catalogs` field absent** · approved/none · books-live · games-pending · books-accepted · probe-throws) — nine of nine correct; the review gate refusing an empty and a malformed address **in words with zero fetches**; the POST body exactly `{kind, desired_subdomain, display_name, extra:{note}}`; a 409 rendering the route's own sentence verbatim; a thrown fetch rendering the **outage** sentence; the availability debounce firing 0 fetches mid-keystroke and one afterwards with the reserved wording; withdraw arming, POSTing `…/requests/42/withdraw`, restoring the "+". `check:home` green (30 JS · 26 graphs · 14 HTML). ⚠️ **STILL THE BAR: A HUMAN, SIGNED IN, PRESSES BOTH** at <https://heygabi.ai> and files one real request of each kind. Nothing here has ever spoken to a real route |
| **4** | ✅ **BUILT 2026-09-05 — `7acc497`.** The `/admin` banner + "Catalog requests" section with **kind badges** + two-tap Accept/Decline + the Accept panel with owner-editable fields | `catalog-platform` `sites/heygabi-home/public/admin/` | ~1 day | The owner **renders the section signed in**, sees one row of each kind, edits an address in the panel, and accepts one real request. ⚠️ The verse queue carries the same unrendered-by-a-human debt today — do not repeat it. **See §10.1 below for what was and was not verified** |
| **6** | ✅ **DONE 2026-09-05 07:31 Phoenix** — back-seeded by hand (main loop, `wrangler d1 execute estate_auth --remote`) as rows **#1** `library` (books, `nbaslamking@gmail.com`, instance `main`, host `library.heygabi.ai`), **#2** `padhard` (books, Samantha Hardman, instance `friend`, host `padhard.heygabi.ai`), **#3** `boardgames` (games, the owner, instance `main`, host `boardgames.heygabi.ai`); all `status='live'`, `decided_by=1`, `owner_key_set=1`, `extra={"backseed":"2026-09-05","estate_app":…,"repo":…}`. Read back with `SELECT … ORDER BY id`: 3 rows, `changes:3`. ⚠️ Consequence: the owner's primary account now sees NO "+" on either card — to test the "+" he signs in as his second approved account (`estate_user` #87), which owns nothing | D1 data | done | **NOT yet verified in a browser**: each owner's "+" hidden **for the right kind only**, signed in as each |
| **7** | ✅ **BUILT 2026-09-05, `library_catalog` `b84b39f`** — `scripts/provision-catalog.mjs` (§7.4), the BOOKS path; **v1 sets the OWNER's `ANTHROPIC_API_KEY`** (§6.4 row 3, owner decision 2026-09-05). ⚠️ **Half-verified:** `--dry` prints all twelve steps and both pauses (68 unit tests, suite 2418/0), but **no real instance exists** — nothing has run past `--dry`, and the first real run is the owner's | `library_catalog` | ~2 days | `--dry` prints all ten steps; a **real third instance answers `/api/health?cb=`** and its first sign-in logs `src:"seen"` under the new app id — ⚠️ **the second half is still owed** |
| **8** | ✅ **LANDED 2026-09-05** — §8 items 1–3 in `Board_Game_Catalog`: `fc17ea3` `ESTATE_APP` lifted out of source (`src/lib/estate-app.ts`; a typo turns the gate OFF rather than falling back to `games`) with the same-id build guard; `30dc045` the `:games2` script twins + a `push-secrets --env` that refuses `ANTHROPIC_API_KEY` and every `ESTATE_APP_TOKEN_*`; `4db2f2e` a commented `[env.<instance>]` TEMPLATE with a drift guard. Docs `5ff223a`/`9c1dba6`, deploy `a812252`. ⚠️ The deploy guards were **already** instance-aware — that half of item 1 was stale when written | `Board_Game_Catalog` | §8 — landed in four commits, main-instance behaviour unchanged | ✅ **The guard was SEEN TO REFUSE**, twice, by being made to fail: a duplicate `[env.games2.vars] ESTATE_APP = "games"` appended to the real `wrangler.toml` → *"two wrangler environments both declare ESTATE_APP = "games" ([vars] and [env.games2.vars]) … This is estate credentials catalog F-5"*; and a var added to `[vars]` but not the template → the template-drift refusal. Both reverted; the refusing cases are also permanent fixture tests (suite 189 → 220). ✅ Main instance redeployed `9c1dba6f` → `a349aee1`, `/api/health?cb=` **200** with a new `estate` block reading `app:"games"`, `tokenVar:"ESTATE_APP_TOKEN_GAMES"`, `configured:true`. 🔴 `RATE_LIMITER` **MEASURED**: `namespace_id` is scoped **per ACCOUNT** — Cloudflare's docs, *"even across different Workers on the same account — share the same rate limit counters"* — so a second instance declares its own (`"1002"`); `Board_Game_Catalog/docs/info/instance-model.md` §3. ⚠️ **NOT verified:** no second instance exists (no D1, R2, hostname or deploy) and nobody signed in — `configured:true` proves both halves EXIST, not that the directory accepts the token |
| **9** | ✅ **BUILT 2026-09-05, `Board_Game_Catalog`** — `7b6b049` closes phase 8's open item (`BILLING_SITE` → `billingSite(env)`, following `ESTATE_APP`, because `siteForApp()` proves the site id and the app id are one identity; an unrecognised id gives `null`, never `games`; **not deployed and provably a no-op** — `BILLING_POLICY="off"` means neither call site runs, and `games` returns `games`). `b11a373` `scripts/provision-catalog.mjs`, the §7.6 ledger; `ad2258c` 74 tests (suite 220 → **298/0**); `54faef0` the runbook `docs/access/provision-catalog.md`. ⚠️ **Half-verified, like phase 7:** nothing has run past `--dry` and no second instance exists | `Board_Game_Catalog` | after 8 | ✅ `--dry` prints all twelve steps, both pauses and a 109-line rendered block (exit 0), with the **live** Firebase authorised-domain list read; and it refuses **against the real D1** — row #3 `boardgames` "already live" and row #1 `library` "this is a BOOKS request", **exit 2** both, so the read path, the column mapping and both refusals are exercised on production data. ✅ `RATE_LIMITER` was measured at phase 8 and the picker **never returns `"1001"`** (a test pins it). 🔴 **Four defects were found by RUNNING it:** a key-only TOML substitution rewrote `name = "RATE_LIMITER"` inside the unsafe binding to the Worker's name (TOML reuses short keys across tables, so a key is not an address); `Number(null)` is `0`, so an absent `--request` read as request #0; `--resume` threw a refusal about `games3` when an id was already pinned; and the secret plan's last-moment guard was unreachable because it re-used the classifier the loop had filtered with. ⚠️ **NOT verified:** no D1, bucket, covers hostname, secret or deploy exists; no envelope was decrypted from this side (the seal lib was exercised through stubs, one per `source`); nobody signed in. 🔴 **NEW, and it belongs to `catalog-platform`:** adding `games2` to `CONSUMER_APPS` also needs a `case 'games2'` in `siteForApp()` (`apps/auth-worker/src/estate.ts:118`) and `'games2'` in `BILLING_SITES` (`billing-registry.ts:38`) or **that repo does not compile** — `siteForApp` is exhaustive over `ConsumerApp`. §7.6's row 5 and §7.2's step 5 both understate the manual step by two lines; the provisioner's PAUSE #2 prints all of it. ☐ **Owner decision still open:** the naming split (a)/(b)/(c) — both provisioners are built to (a) so the pair agrees, each behind ONE function |
| **5 → LAST** | The sealed key: keypair, the browser seal, the private-R2 envelope, the booleans — **deliberately the final phase** (owner, 2026-09-05: *"Defer it until everything else is built then build it … the defer is until after the other bits build but not forever"*). The number is kept so §6's cross-references stay valid.<br><br>• **SERVER half — ✅ LANDED + DEPLOYED 2026-09-05 (agent S1)**, `estate-auth` **`d87235f8-c2a1-4756-bacf-ac2a23da880e`** at commit `9e0922f`. Commits: `f3b40b6` the private bucket **`estate-catalog-keys`** (created 14:47:18Z — it did **not** already exist; `dev-url get` → *"Public access via the r2.dev URL is disabled"*) + the `CATALOG_KEYS` binding + the `Env` field; `e722d01` `src/catalog-keys.ts` (the contract + the store) and the four route changes in `src/catalog-requests.ts`; `e8254db` 22 tests; `9e0922f` the `/me` bare-status fix that rode along.<br>• **CLIENT + PROVISIONER half — ✅ BUILT 2026-09-05 (agent S2). 🔴 NOT DEPLOYED — the conductor's single home deploy carries it, per the one-deployer-per-Pages-project rule.** `catalog-platform`: `c53d361` the mint script + `assets/catalog-seal.js` — **the real provisioning keypair was minted, kid `fb6eb908ead63ce7`**, private JWK at `docs/access/keys/catalog-provisioning.private.jwk` (`git check-ignore` confirms `.gitignore:67` excludes it and `git status` never saw it); `342d7be` `scripts/lib/catalog-seal.mjs` + 34 tests; `d687264` the "+" form's optional field, a **committed** stub-DOM harness (`scripts/test/helpers/stub-dom.mjs` — phase 3b built one and threw it away) + 10 scenarios; `6cbb452` the Accept panel's §5.4 items 3–4 + the `predeploy.checks.json` pins; `e63ccbe` the absent-envelope fix below. `library_catalog`: `acb4c44` step 10's §6.4 ladder + `markLiveUpdate()` + the runbook.<br><br>⚠️ **The client BELIEVES THE ROW, NOT ITS OWN POST** — both surfaces read `reader_key_set`/`owner_key_set` back and say in words when it is not `1`, because an older Worker ignores an unknown body field and answers a cheerful 201/200. ⚠️ **The "+" form seals at the REVIEW step, not at submit**, so the plaintext lives for one handler and only the envelope crosses into the draft. ⚠️ **A refused seal ABORTS the /admin Accept** but never the requester's submit: a requester can be asked for a key again, an owner who thinks he set one finds out on a bill.<br><br>⚠️ **`/live` deliberately deletes nothing** — the provisioner deletes each object as it injects it, because that is the only place that knows the `secret put` landed; `{"purge_keys": true}` is the hatch for a run without the library. ⚠️ **Decline and withdraw delete BOTH objects and clear BOTH booleans**, because before provisioning a boolean means *"an envelope is held"*; at `/live` the same two columns are the provisioner's statement about the INSTANCE, which is why phase 6's back-seeded rows carry `owner_key_set = 1` with no envelope | both halves | ~1 day | A round trip: seal in a browser, decrypt in a script, confirm the decrypted bytes equal the input — **and confirm no code path prints it**.<br><br>**SERVER half, as built.** **MEASURED:** migrate-before-deploy ran in that order and answered **"No migrations to apply!"** — `reader_key_set`/`owner_key_set` have existed since 0018, so this phase needed **no schema change**, and that is a measurement rather than an assumption. Suite **651 → 674 pass / 0 fail**, `tsc` clean on both projects, `cors-coverage.test.ts` green (this phase adds **no new PATHS**, only fields on three existing ones). **VERIFIED LIVE** (`curl -s -D - … -o /dev/null` — ⚠️ `-I` and `-o NUL` misreport on this host): `/api/health` **200**; an unauthenticated `POST …/requests` **carrying a `sealed_key`** → **401** with the worded refusal, so auth still gates before the envelope is ever looked at; `OPTIONS` preflight from `https://heygabi.ai` → **204** on the bare mount **and** the wildcard; `GET /api/estate/me` signed out → **401 with the new `detail`**. Three properties are pinned mechanically rather than argued: **no route can return an envelope** (the collection read, as approver and as requester, is searched for the ciphertext, the wrapped key and the literal field names, and `/me`'s projection likewise); **nothing is logged** (every `console` method captured across every key-touching route *including the failure paths*, then searched for `ct`/`ek`/`iv`/`kid`); and **the Worker never READS the bucket** (the stub implements `get`/`list` only so tests can look inside, counts every such call, and the count must be **0** — the mechanical form of §6.2's *"the absence of a decrypt-to-read path, not a policy, is the guarantee"*). 🔴 **NOT VERIFIED: no signed-in request with a real envelope has ever been filed.** A session cannot sign in as a person, so every 200-side path is proven **only** against an in-memory D1 plus an R2 stub — the owner's browser test with S2's form is the live proof, and nothing here substitutes for it.<br><br>**CLIENT + PROVISIONER half, as built.** **MEASURED:** the round trip is real and Node-to-Node — the **actual browser module** seals and `scripts/lib/catalog-seal.mjs` opens, bytes equal, with a THROWAWAY keypair minted in the test; a maximal 512-byte plaintext serializes to ~1.5 KB against the 8 KB ceiling; `ek` is exactly 512 bytes, `iv` 12, `ct` plaintext+16; a second keypair's envelope is refused **by kid, in words about rotation**, not as a crypto error. The "+" form was **exercised, not reasoned about**, through a stub DOM: field hidden AND silent when `sealSupported()` is false (and submit still works) · an empty field puts **no** `sealed_key` on the wire, absent rather than null · a filled field sends the six-field envelope while a CANARY plaintext appears in **none** of the request body, the dialog, the page body or the console · an over-long key refused in words with **zero** POSTs · `reader_key_set` absent, `0`, and a server `warnings[]` each rendered as the warning · Back offering to replace or remove a key it cannot show. `check:home` 31 JS parsed / 28 module graphs resolved / 14 HTML. Suites: platform scripts **277 → 324**, `library_catalog` **2418 → 2428**, both 0 fail.<br><br>🔴 **THE MEASUREMENT THAT PAID FOR ITSELF, and it was found in a REHEARSAL:** the provisioner's `--dry` reported **both** envelopes PRESENT against a bucket holding neither. `defaultRunner().get()` had inherited the Windows teardown tolerance (*"a usable body plus a non-zero exit is a success"*, `library_catalog/scripts/lib/d1.mjs`) as *"any stdout means a hit"* — and wrangler **4.123.0** answers a MISSING object with **exit 127**, `The specified key does not exist.` on stderr **and a single newline on stdout**. Fixed (`e63ccbe`): stderr first, body must be non-whitespace, a missing BUCKET distinguished from a missing OBJECT so *"not deployed yet"* is never read as *"no key attached"*; both real stderr strings and four failures that must NOT read as absent are now fixtures.<br><br>🔴 **NOT VERIFIED, and this is the bar:** **no human has sealed a key in a real browser.** Nothing on the home site is deployed by S2. No envelope has ever been written to `estate-catalog-keys` or decrypted out of it — rows 1 and 2 of §6.4's ladder are proven only Node-to-Node with a throwaway key. Nobody has rendered the Accept panel signed in; there is still no browser harness for `admin.js`. And `--pipe` + `--remote` are verified against `--help` and a live *absent* object, never against a real envelope |

**Order of execution (2026-09-05):** 1 → 2 → 3a → 3b → 4 → 6 → 7 → 8 → 9 → 5.
Phases 1+2 (auth-worker), 3a+3b+4 (home site), 7 (library_catalog) and 8 (Board_Game_Catalog)
are in **different repos or layers** and can run as parallel dispatches once phase 1's
route contract (§3, §5.5) is committed; 3b/4 mock nothing — they call the real
routes, so phase 1 lands first.

⚠️ **Phases 1–2 are worth landing even if the "+" is deferred**, because the
ownership signal is the thing the estate genuinely lacks and several other
surfaces would use it.

🔴 **Phase 8 is where the games answer's real cost sits, and it must not be
folded into phases 3–5.** They are different repos, different layers and
different risk: a multi-layer build is the expensive shape, and splitting it is
the difference between two dispatches that land and one that dies at 90%. It is
also the phase that decides whether a games request can be *honoured* rather
than merely *accepted* — see §8's closing warning.

⚠️ **Commit at clean boundaries and finish fewer things completely.** Phases 3
and 4 touch `sites/heygabi-home/public/`, which deploys by **directory upload** —
`worktree-deploys.md`'s rule applies: a directory deploy ships the WORKING TREE,
so it runs from a clean tree or a throwaway worktree of HEAD only.

### 🔴 The ordering constraint nobody wrote down — MEASURED 2026-09-05

**Phases 3b and 4 CANNOT DEPLOY until phase 1's CORS mounts are committed**, and
the coupling is mechanical rather than a matter of taste. `npm run deploy:home`
begins with `npm test`, which runs the **auth Worker's** suite, which contains
`apps/auth-worker/test/cors-coverage.test.ts` — a scanner that reads every
`/api/estate/*` path named in `sites/heygabi-home/public/**` and fails if
`apps/auth-worker/src/index.ts` has no `app.use(..., cors())` covering it. It
refused exactly as designed on the first attempt, naming all seven new paths:

```
Called by the browser but with no app.use(..., cors()) in index.ts, so the
preflight is refused and the page reports a NETWORK error:
  /api/estate/catalogs/requests            (admin\admin.js)
  /api/estate/catalogs/availability        (admin\admin.js)
  /api/estate/catalogs/requests/:x/decide  (admin\admin.js)
  /api/estate/catalogs/requests/:x/live    (admin\admin.js)
  /api/estate/catalogs/requests/:x/withdraw (assets\apex-request-catalog.js)
  /api/estate/catalogs/availability        (assets\apex-request-catalog.js)
  /api/estate/catalogs/requests            (assets\apex-request-catalog.js)
```

⚠️ **The refusal is CORRECT and must not be bypassed.** The failure it prevents
is the estate's own recorded one (`_headers`' CSP note, `estate-auth-design.md`
§1.2): a rejected preflight surfaces to JS as a **network error**, which is
indistinguishable from the Worker being down — so a front end shipped ahead of
its CORS mount looks exactly like an outage on a page that is working perfectly.

So the build order is **1 → (3b, 4) deploy**, not 1 ∥ 3b ∥ 4. The *code* for
3b and 4 can and did land in parallel; the *deploy* of the front door is gated
on the Worker's mounts existing in a commit. The front end fails safe while it
waits — `/me` carries no `catalogs` field yet, and §4.3's last row hides the
affordance on exactly that — so a home deploy that went out early would ship a
button nobody can see rather than a broken one. It still must not go out early,
because `admin.js` has no such hiding rule.

**Review links once each phase lands** (the estate's rule for anything visible):
the "+" at <https://heygabi.ai> (signed in), the queue at
<https://heygabi.ai/admin/>.

### 10.1 Phase 4 as built — 2026-09-05, commit `7acc497`

`sites/heygabi-home/public/admin/admin.js` + `admin/index.html`. Built against
the §3.6 contract pinned the same day; **nothing is mocked** — the panel calls
the real routes, so until they are deployed it renders its own worded "outage"
or "no table yet" sentence, which is the behaviour under test.

**What is there.** The §5.2 banner (a render of the data, worded, naming the
kinds when there is more than one). A fourth top-level `<details>` placed first
among the panels, copying `#verse-queue`'s markup and render path. One section,
both kinds, badged — with the §8 games cost stated **on the row**, not in a
footnote. Two-tap Decline with the ten-character reason checked before the round
trip. The §5.4 Accept panel with both fields editable and the address
live-checked (debounced 400 ms, sequence-guarded). The §5.6 refusal set with the
four causes kept distinct. A collapsed decided list that **opens itself** when
anything is `accepted`-and-not-yet-`live`. Mark live (`requireDevops`, §5.4).

⚠️ **How Accept reconciles §5.4 with the two-gesture grammar**
([`../access/estate-auth.md`](../access/estate-auth.md) §9), written down because
it is not obvious and a later build must not "tidy" it. Decline is pure STATUS
class: two taps, the second writes. Accept **cannot be** — §5.4 requires the
address and display name to be editable before granting, and a two-tap button
has nowhere to put two text fields. So Accept's two taps **open the panel and
write nothing** (§5.4's own words), and the panel is GRANT class: it stages, one
Save commits it. Both gestures are the page's existing two; no third was
invented.

⚠️ **The row holds its own address.** §3.6 counts an open `pending` row as
`taken`, so asking the availability route about the address *this* request asked
for answers "taken" — by itself. The panel special-cases the unchanged value to
*"unchanged — this is the address they asked for"* rather than rendering a
refusal of the thing being accepted. Any other surface calling that route needs
the same guard.

⚠️ **Both table-missing shapes are handled, not one.** 0017's queue answers a
missing table as **200** with `{error, detail, fix}`; this contract's §3.6 says
**503** with the same body. Guessing wrong turns *"run the migration"* into
*"something went wrong on the server"*.

**The key, per §6.4 row 3.** No key field exists on the panel in this phase; it
states plainly that the catalog will be provisioned with the **owner's own**
Anthropic key (his standing decision of 2026-09-05) and that the provisioner logs
which instances spend it. The place §5.4 items 3 and 4 will occupy is marked with
a hook comment in `catalogAcceptPanel()`.

**Two defects fixed in passing**, both the same class: `clearSignedInState()` did
not clear the **verse** queue, so other members' names, emails and stated reasons
stayed on screen after sign-out (both queues are cleared now); and
`verseAge`/`verseWhen` are renamed `queueAge`/`queueWhen` and **shared** rather
than copied — D1's `datetime('now')` has no `T` and no zone, which Safari parses
as local time and Chrome refuses, and a second copy is a second chance to get
that wrong.

🔴 **THE ORDERING CONSTRAINT §10's parallel-dispatch note does not name, and it
bit this phase.** `apps/auth-worker/test/cors-coverage.test.ts` scans the
frontend for auth-API paths and **fails** when one has no `app.use(…, cors())`
in `index.ts`. Phases 3b and 4 name four new `/api/estate/catalogs/*` paths, so
**the home site cannot be deployed until the auth Worker's CORS mounts are
committed** — `npm run deploy:home` runs the whole workspace test suite and
refuses. The guard is right (a missing preflight makes the page report a network
error), and it was not bypassed. Practical rule for the next parallel build:
**the route repo's CORS registration is a phase-1 deliverable, not a phase-1
detail.**

**Verified:** `node --check`; `npm run check:home` (30 JS parsed, 26 module
graphs resolved, 14 HTML structurally checked); the full workspace suite green in
the shared tree. **NOT verified:** nobody has rendered the section signed in.
There is no browser test harness for `admin.js` — `check:home` proves it parses
and nothing more — and every control here is injected after Firebase sign-in
against routes that did not exist when it was written. It carries the same debt
the verse queue does, which §10's own row 4 said not to repeat.

---

## 11. File:line reference map — verified 2026-09-05

### 11.1 `catalog-platform`

| Fact | Where |
|---|---|
| Books card — `div.card.multi`, the "+" host | `sites/heygabi-home/public/index.html:714` (its `<li>` 710–725; the two links 721–722) |
| ⚠️ Games card — an `<a class="card">` wrapping the whole cell | `sites/heygabi-home/public/index.html:728–737` (name at 732) |
| The precedent for turning a whole-card link into `.card.multi` | `sites/heygabi-home/public/index.html:653–663` |
| The auth seam the "+" reuses, in full | `sites/heygabi-home/public/assets/apex-admin-link.js:34–81` (event `:50`, uid dedupe `:57`, token `:59`, `/me` fetch `:62`, re-check `:65`, fail-hidden `:66–69`, `:77–79`) |
| The event's source | `sites/heygabi-home/public/assets/estate-search.js:612` |
| `GET /estate/me` route | `apps/auth-worker/src/estate.ts:402` (and `:390`) |
| `meAnswer()` and the **six**-field shape | `apps/auth-worker/src/me.ts:26–89` (`billing_denied` `:75`), function `:105–152` |
| `CATALOGS` / `PUBLIC_CATALOGS` | `apps/auth-worker/src/visibility.ts:45`, `:52` |
| `CONSUMER_APPS` | `apps/auth-worker/src/env.ts:4` |
| `ESTATE_APP_TOKEN_*` Env fields | `apps/auth-worker/src/env.ts:107–184` |
| `appTokenFor()` | `apps/auth-worker/src/env.ts:478–491` |
| `EstateUserRow` (`vis_library2` `:390`, `vis_ebooks` `:396`) | `apps/auth-worker/src/env.ts:349` |
| Private R2 bindings (`ESTATE_BACKUPS`, `ESTATE_DOCS`) | `apps/auth-worker/src/env.ts:21`, `:48` |
| `approverAllows` / `devAccessAllows` / `requireDevops` / `requireApprover` | `apps/auth-worker/src/middleware/auth.ts:56`, `:93`, `:201`, `:251` |
| Migrations — latest is `0017`, **next free is `0018`** | `apps/auth-worker/migrations/` |
| The number-drift precedent, in its own words | `apps/auth-worker/migrations/0017_universe_requests.sql:7–9` |
| Route shape to copy (`requireApprovedMember()` / `requireApprover()` / `requireDevops()`) | `apps/auth-worker/src/universe-requests.ts:356, 373, 477, 512, 591, 654` |
| `/admin` panels — `#permission-map` / `#spending-panel` / `#verse-queue` | `sites/heygabi-home/public/admin/index.html:711`, `:740`, `:767` |
| `#controls`, `#users` | `sites/heygabi-home/public/admin/index.html:781`, `:946` |
| `admin.js` — **3,151 lines**; directory = three `<details>` groups | `sites/heygabi-home/public/admin/admin.js:141–149`, `:328` |
| The one `Promise.all` + degrade-alone rule | `sites/heygabi-home/public/admin/admin.js:776–795` |
| `renderSpendingPanel()` / `renderVerseQueue()` | `admin.js:2261`, `:2614` |
| *"Approving runs nothing. It sets a status."* | `admin.js:2574–2585` |
| The two-gesture `/admin` grammar | [`../access/estate-auth.md`](../access/estate-auth.md) §9 (§9.1 table, §9.2 two-tap rule, §9.3 anatomy) |
| `keys/*` gitignore rule + its single negation | `.gitignore:67`, `:70` |

### 11.2 `bookbuddy/library_catalog`

| Fact | Where |
|---|---|
| `[env.friend]` — **the whole block** | `apps/worker/wrangler.toml:341–563` (`name` `:344`, assets `:348`, D1 `:352`, R2 `:361`, triggers `:376`, routes `:387`, vars `:391`) |
| `OWNER_EMAILS` on friend is the **estate owner's** break-glass | `apps/worker/wrangler.toml:449` |
| `ESTATE_APP` per instance | `apps/worker/wrangler.toml:262` (`library`), `:536` (`library2`) |
| `PEERS` reciprocity, both directions | `apps/worker/wrangler.toml:223`, `:477` |
| `DONOR_URL`, both directions | `apps/worker/wrangler.toml:209`, `:469` |
| `sweepMode()` — `ai = Boolean(ANTHROPIC_API_KEY)` | `apps/worker/src/lib/details-sweep.ts:317–321` |
| Skip / donor-only branches | `apps/worker/src/lib/details-sweep.ts:919`, `:923` |
| Script twins `predeploy/deploy/postdeploy:friend` | `package.json:20–22` |
| `secret:friend`, `secret:list:friend`, `secrets:push:friend`, `db:migrate:friend` | `package.json:26, 27, 28, 37` |
| `PER_INSTANCE_SECRETS` — `ANTHROPIC_API_KEY` refused, always | `scripts/push-secrets.mjs:314` |
| `PER_INSTANCE_PREFIXES` — `ESTATE_APP_TOKEN_` | `scripts/push-secrets.mjs:317` |
| *"`.dev.vars.friend` still does not exist and must not be created"* | `scripts/push-secrets.mjs:102` |
| Secrets over **stdin, never argv** | `scripts/push-secrets.mjs:655–673` |
| The operating runbook for the second instance | `docs/access/second-instance.md` — ⚠️ its line numbers are carried from the drafts **unverified** |

### 11.3 `boardbuddy/Board_Game_Catalog`

| Fact | Where |
|---|---|
| The prep doc for a second instance | `docs/info/multi-catalog-strategy.md` |
| Zero `[env.*]` blocks | `apps/worker/wrangler.toml` — measured, none |
| Hard-coded estate identity | `apps/worker/src/env.ts:141` (`ESTATE_APP_TOKEN_GAMES`) |
| `RATE_LIMITER` `namespace_id = "1001"` | `apps/worker/wrangler.toml:43–48` |
| Guards now present (⚠️ the prep doc says they are not) | `scripts/deploy-guard.mjs`, `scripts/deploy-done.mjs` |
| `scripts/lib/` — only `platform-repo.mjs` | `scripts/lib/` |
| 30 migrations, through `0030_billing_cache.sql` | `migrations/` |

### 11.4 ⚠️ Draft claims that were STALE and are corrected here

| Draft claim (2026-08-24 / 25) | Corrected 2026-09-05 |
|---|---|
| Migration `0016_catalog_requests` | **`0018`** — 0016 is `billing_policy`, 0017 is `universe_requests` |
| `/api/estate/me` returns 5 fields | **6** — `billing_denied` added 2026-09-02 (`me.ts:75`) |
| `me.ts:1–90` | The file is 153 lines; the interface runs `:26–89`, the function `:105–152` |
| `appTokenFor()` at `env.ts:460–473` | **`env.ts:478–491`** |
| `EstateUserRow` at `env.ts:368–372` | **`env.ts:349`** |
| `requireApprover()` at `middleware/auth.ts:148` | **`:251`** (`requireDevops()` `:201`) |
| Private R2 bindings at `env.ts:28–67` | **`env.ts:21` and `:48`** |
| `admin.js` ~2,461 lines, three sections | **3,151 lines**; three *directory* groups **plus** three top-level panels, one of which (`#verse-queue`) is the precedent to copy |
| `[env.friend]` at `wrangler.toml:275–469` / `295–469` | **`341–563`** of a 563-line file |
| `sweepMode()` at `details-sweep.ts:282–289` | **`:317–321`** |
| stdin technique at `push-secrets.mjs:205–227` | **`~:655–673`** |
| *"No bulk `.dev.vars.<env>` path for a non-main instance, by design"* | 🔴 **No longer true as written.** `secrets:push:friend` is a real script (`package.json:28`) pushing **shared** keys. The surviving — and stronger — guarantee is `PER_INSTANCE_SECRETS` (`:314`) + `PER_INSTANCE_PREFIXES` (`:317`), which refuse `ANTHROPIC_API_KEY` and every `ESTATE_APP_TOKEN_*` for a non-main instance, always |
| The "+" sits **top-right** of the Books card | **Bottom-right** — the owner's later instruction (2026-08-24 23:26Z) wins, and the mockup agrees |
| Books only; the Games card was an open question | **Both cards** — owner, 2026-09-05 ~06:50 Phoenix. The drafts and the mockup predate the answer and show Books alone |
| *"Ships only after dev lanes + more testing"* | **Superseded** 2026-09-05 06:26 Phoenix |
| `Board_Game_Catalog` has no `deploy-guard.mjs`/`deploy-done.mjs` on `main` | **Both exist today** |
| `Board_Game_Catalog` has 28 migrations | **30** |

### 11.5 What could NOT be verified

- **Nothing live.** No production request, no D1 query, no `wrangler secret
  list`, no browser, no Cloudflare / Firebase / Google Cloud console.
- **`second-instance.md`'s internal line numbers.** The file exists and is
  current; the drafts' citations into it are carried over unverified.
- **Whether `RATE_LIMITER`'s `namespace_id` scopes per Worker or per account**
  (§8) — genuinely unknown, and it needs a measurement, not an argument.
- **The `CLOUDFLARE_API_TOKEN`'s current scope** beyond what `DONE.md` records
  (D1 · Edit added by hand after the 2026-08-27 rotation).
- **Effort figures.** Labelled guesses; no comparable build was timed.

---

**Mockup:** <https://claude.ai/code/artifact/717169ac-af10-4b3a-9598-cf1f2ae38f11>
(private artifact, 2026-08-24, updated the same night) — the six steps, the
sealed key, and the owner-editable Accept panel. Its per-step notes are the
source text for §2 and §5.
