/**
 * The §6 capability matrix, pinned rung by rung — the role-ladder.test.ts
 * idiom: the WHOLE row asserted, so a floor moved by accident fails a test
 * naming the rung it broke.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROLE_LADDER } from '../../auth-worker/src/role-ladder.js';
import {
  CAPABILITIES,
  CAPABILITY_FLOORS,
  can,
  canClaimManager,
  capabilitiesFor,
  clubCan,
  CLUB_MANAGER_CAPABILITIES,
} from '../src/capabilities.js';

test('every capability names a floor that is a real ladder rung', () => {
  for (const cap of CAPABILITIES) {
    assert.ok(
      (ROLE_LADDER as readonly string[]).includes(CAPABILITY_FLOORS[cap]),
      `${cap} floor '${CAPABILITY_FLOORS[cap]}' is not on the ladder`,
    );
  }
});

test('the §6 matrix, whole rows: what each rung holds', () => {
  assert.deepEqual(capabilitiesFor('guest'), ['read', 'rate']);
  // ⚠️ `download` LEFT the member and contributor rows on 2026-08-17. Owner
  // directive: *"For ebooks I don't want a download check box, I want to use
  // roles we have. Set up the roles to match library."* The floor moved
  // 'member' → 'admin', replacing the per-person `dl_ebooks` grant entirely —
  // a download is now a promotion. Restoring 'download' to these two rows
  // silently re-widens the shelf's most copyable asset.
  // openShelf (member floor) 2026-12-25: owner "guest shouldnt be able to see view on shelf".
  assert.deepEqual(capabilitiesFor('member'), ['read', 'rate', 'openShelf']);
  assert.deepEqual(capabilitiesFor('contributor'), ['read', 'rate', 'upload', 'openShelf']);
  assert.deepEqual(capabilitiesFor('moderator'), [
    'read',
    'rate',
    'upload',
    'operateClub',
    // administerClub + claimClub floor at moderator since 2026-08-17: the
    // club island must never out-rank the ladder, and a bound club manager
    // can be a rankless guest.
    'administerClub',
    'claimClub',
    'manageUsers',
    // Owner 2026-12-25: Drive links are moderator+ only; readers get the shelf.
    'openDrive',
    'openShelf',
  ]);
  // admin and owner hold everything — including the §6 row that admin does
  // NOT get anything beyond owner's set except grant-admin, which is not a
  // capability of THIS worker (auth-worker's canGrant owns granting).
  assert.deepEqual(capabilitiesFor('admin'), [...CAPABILITIES]);
  assert.deepEqual(capabilitiesFor('owner'), [...CAPABILITIES]);
});

test('the ladder is cumulative: each rung keeps everything beneath it', () => {
  for (let i = 1; i < ROLE_LADDER.length; i++) {
    const below = capabilitiesFor(ROLE_LADDER[i - 1]!);
    const here = capabilitiesFor(ROLE_LADDER[i]!);
    for (const cap of below) {
      assert.ok(here.includes(cap), `${ROLE_LADDER[i]} lost '${cap}' held by ${ROLE_LADDER[i - 1]}`);
    }
  }
});

test('the club floors: operate/administer/claim are moderator+, manage and removeAnyReview admin+', () => {
  assert.equal(can('moderator', 'operateClub'), true);
  assert.equal(can('contributor', 'operateClub'), false);
  assert.equal(can('moderator', 'manageClub'), false);
  assert.equal(can('admin', 'manageClub'), true);
  // 2026-08-17: administerClub dropped admin → moderator, so a site
  // moderator is never out-ranked by a club's own (possibly rankless)
  // manager — "moderators+ keep override everywhere".
  assert.equal(can('contributor', 'administerClub'), false);
  assert.equal(can('moderator', 'administerClub'), true);
  assert.equal(can('contributor', 'claimClub'), false);
  assert.equal(can('moderator', 'claimClub'), true);
  assert.equal(can('moderator', 'removeAnyReview'), false);
  assert.equal(can('admin', 'removeAnyReview'), true);
});

test('openDrive floors at moderator — readers below it get the shelf, not Drive', () => {
  // Owner 2026-12-25: "hide the drive links to anyone below maybe moderator level so they only see shelf".
  assert.equal(CAPABILITY_FLOORS.openDrive, 'moderator');
  for (const role of ['guest', 'member', 'contributor'] as const) {
    assert.equal(can(role, 'openDrive'), false, `${role} must not see Drive links`);
  }
  assert.equal(can('moderator', 'openDrive'), true);
  assert.ok(!CLUB_MANAGER_CAPABILITIES.includes('openDrive'));
});

test('openShelf floors at member — a guest is never shown the Shelf button', () => {
  // Owner 2026-12-25: "guest shouldnt be able to see view on shelf".
  assert.equal(CAPABILITY_FLOORS.openShelf, 'member');
  assert.equal(can('guest', 'openShelf'), false);
  assert.equal(can('member', 'openShelf'), true);
});

test('the DOWNLOAD floor is admin — the ebook grant is a promotion, not a checkbox', () => {
  // Owner directive 2026-08-17, verbatim: "For ebooks I don't want a download
  // check box, I want to use roles we have. Set up the roles to match
  // library." This is the whole grant mechanism for taking an ebook file away.
  assert.equal(CAPABILITY_FLOORS.download, 'admin');
  for (const role of ['guest', 'member', 'contributor', 'moderator'] as const) {
    assert.equal(can(role, 'download'), false, `${role} must not download`);
  }
  assert.equal(can('admin', 'download'), true);
  assert.equal(can('owner', 'download'), true);
  // ⚠️ And the island confers nothing here: the ebook shelf is not a club
  // surface, so a club's own manager gains no download from managing it.
  assert.ok(!CLUB_MANAGER_CAPABILITIES.includes('download'));
  assert.equal(clubCan('moderator', 'download', true), false);
});

test('club managers: operate + manage + ADMINISTER their OWN club, regardless of ladder rank', () => {
  assert.deepEqual(CLUB_MANAGER_CAPABILITIES, ['operateClub', 'manageClub', 'administerClub']);
  // A guest who is a club's bound manager runs, manages and administers it…
  assert.equal(clubCan('guest', 'operateClub', true), true);
  assert.equal(clubCan('guest', 'manageClub', true), true);
  assert.equal(clubCan('guest', 'administerClub', true), true);
  // …but managership grants nothing off the club axis…
  assert.equal(clubCan('guest', 'removeAnyReview', true), false);
  assert.equal(clubCan('guest', 'download', true), false);
  // …and NEVER the roster. claimClub is the peer-escalation tier: a manager
  // may run their club and may not choose who else does.
  assert.equal(clubCan('guest', 'claimClub', true), false);
  assert.equal(clubCan('member', 'claimClub', true), false);
  assert.ok(!CLUB_MANAGER_CAPABILITIES.includes('claimClub'));
});

test('canClaimManager: unclaimed is first-come-first-served, claimed is moderator+', () => {
  // Unclaimed — any live session, whatever rung. Flooring this at the
  // `member` RUNG is the self-blocking trap (enforce-blocker 4): nobody in
  // the household holds that rung, so nobody could ever become a manager.
  assert.equal(canClaimManager('guest', false), true);
  assert.equal(canClaimManager('member', false), true);
  // Claimed — the override path only. A second manager arrives by a
  // moderator's hand, never by claiming.
  assert.equal(canClaimManager('guest', true), false);
  assert.equal(canClaimManager('member', true), false);
  assert.equal(canClaimManager('contributor', true), false);
  assert.equal(canClaimManager('moderator', true), true);
  assert.equal(canClaimManager('admin', true), true);
  assert.equal(canClaimManager('owner', true), true);
});

test('clubCan without managership is exactly the ladder answer', () => {
  assert.equal(clubCan('moderator', 'operateClub', false), true);
  assert.equal(clubCan('moderator', 'manageClub', false), false);
  assert.equal(clubCan('admin', 'manageClub', false), true);
});
