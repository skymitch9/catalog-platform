# Audiobook site — who can see and do what (role audit, 2026-12-25)

> **Audience:** the owner and Claude sessions. **Status:** TRACKED (public repo — no emails, no secret values).
> **Last verified: 2026-12-25** — read from code on `main` (= `/dev/`), not by signing in as each role. Prod (site root) had neither of today's gates (`openDrive`, `openShelf`) at audit time.
> Asked for by the owner before promoting today's Drive/Shelf change: *"do an audit before dpleoying this and see what roles can see what ont he site and make sure the chart makes sense"*.
> ⚠️ NOT checked: real signed-in behaviour per role; deployed Firestore rules vs the repo file; which Cloudflare Access policy is live on the shelf; whether each owner account has a stored `site_roles` admin doc.

Key: T = `bookbuddy/audiobook_catalog/app/web/templates/index.html`; FR = `audiobook_catalog/firestore.rules`; W = `apps/audiobook-worker/src/`. All `AUTH_ROUTES_*` flags are `false` on both lanes (`site/flags.js`), so club/review/note writes are enforced by `firestore.rules` alone. "Rules open" = Firestore accepts the write from anyone; only the page hides the control.

## 1. The chart (site ladder)

| Thing | Out | Guest | Member | Contrib | Mod | Admin | Owner | Gated by | Server-enforced? |
|---|---|---|---|---|---|---|---|---|---|
| Browse, search, CSV, stats, read reviews/clubs | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | none | public |
| Header: Google Drive folder link | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ | `openDrive` T:2249 | No — Drive sharing is the lock |
| Book pop-up: Drive folder / search buttons | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ | `openDrive` T:1349 | No |
| Book pop-up: View on Shelf | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ | `openShelf` T:2253, 2994 | Different test: Cloudflare Access (A1) |
| Book pop-up: "Other versions" library links | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | none | library's own gate |
| Write/edit own review | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | session T:3168 | Rules open |
| Remove anyone's review | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅¹ | `site_roles`=admin T:3205 | Yes FR:883 |
| TBR / bulk TBR | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | live account | Yes, own only FR:1069 |
| Add content note | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | session | Rules open |
| Remove others' notes | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ✅¹ | `operateClub` T:2241 | Yes FR:805 |
| Admin Portal link | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | `removeAnyReview` T:2456 | No |
| Dev site link | ❌ | estate-approved | ← | ← | ← | ← | ← | estate status | No (`/dev/` is public) |
| admin.html pipeline panel | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | `resolveAdmin` | Running needs a token, not a role |
| Clubs: create/join | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | session | Rules open |
| Clubs: polls, schedule, finish a read | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ✅¹ | `canOperate` | Yes once claimed |
| Clubs: Discord webhook | ❌ | ❌ | ❌ | ❌ | ❌⁵ | ✅ | ✅¹ | club.html:1896 | Yes FR:407 |
| Clubs: features, join mode, delete | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅¹ | `isMod`/`isHost` | Yes once claimed FR:378 |
| Ebooks shelf | ❌ | `vis_ebooks` | ← | ← | ← | ← | ✅ | W ebook-gate.ts | Yes |
| Ebooks: download file | ❌ | ❌ | ❌ | ❌ | ❌ | + `vis_ebooks` | ✅ | `download` | Yes ebook-download.ts |

¹ Rules check a stored `site_roles` doc saying admin; owner-by-email alone is refused. ⁵ Rules allow moderators; the UI hides it.

Other axes (not rungs): estate status (approved/pending/revoked), `vis_audiobook` (the shelf login, not this site), `vis_ebooks`, `dev_access` (curtains `/dev/ebooks` only), club-manager island powers on their own club, the `ADMIN_EMAILS` break-glass.

## 2. Inconsistencies, worst first

**A. Today's change**
1. **The Shelf button and the Shelf door use different tests.** Button: member rung. Door (Cloudflare Access External Evaluation, `auth-worker/src/access-eval.ts`): estate-approved + `vis_audiobook`, no rung. Measured 2026-12-25 (`drive_rung_parity.py`): 11 `site_roles` docs (6 member, 3 contributor, 1 admin, 1 guest) against 12 estate rows, and 0 rungs held without approval — so today ~1 approved person would lose the button; nobody would see a button the door refuses.
2. The ebooks page's shelf links never check `openShelf` (they follow `vis_ebooks`).
3. Contributors are Drive writers but cannot see Drive links (owner's instruction; links ≠ access).
4. Drive links are hidden, not removed: folder URLs stay in page source and `author_drive_map.json` is in the public repo.
5. In an `/api/me` outage, members/contributors lose the Shelf button (fallback map has admin + moderator rows only).

**B. Clubs and roles**
1. Delete Club can half-destroy a claimed club for a display-name host not on the roster (member docs deleted, club refused). Inferred from `clubs.js:1153`, not run.
2. "Owner" differs by surface: an owner without a stored admin doc sees admin controls the rules refuse.
3. Site moderators can't see the webhook field though rules allow it.
4. Claiming a club doesn't unlock most club controls (they check the display-name role); "Make Mod" does the reverse.
5. "Ask a moderator to add your account" dead-ends (a moderator can only add their own).
6. A rankless club manager outranks a site moderator on features/join/delete — decided 2026-09-06, not a bug.

**C. Rungs that add little here:** contributor = member (`upload` unused); member = guest + the Shelf button; owner = admin in capabilities; `manageUsers` (moderator) does nothing without the estate approver flag.

**D. Smaller:** signed-out visitors get an AI-check button that refuses (`warningRequestAffordance()` exists, never called); any approved person gets the Dev link but `/dev/ebooks` needs `dev_access`.

**E. View as limits:** it does not change the review-remove button (reads `site_roles` directly), ebooks Download, Dev/Estate links, or club powers; cannot show signed-out; the picker is on the catalog page only but the setting applies across `/dev/`.

**F. Docs vs code:** `ROLES.md` §1 says member may download (code: admin); §3b says shelf evaluation not built (it is); `role-capability-map.md` lacks `openDrive`/`openShelf`, says SHADOW (live: enforce); `ebooks-gate.md` describes an in-browser reader that is off; `admin.html:272` says webhook/roster are admin-only (rules allow moderators).
