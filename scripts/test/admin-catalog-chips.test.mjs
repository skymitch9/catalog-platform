/**
 * admin-catalog-chips.test.mjs — every catalog `/admin` knows has a "Sees"
 * filter chip in its markup, and a missing chip can never blank the page.
 *
 * WHY: on 2026-12-08 `games2` and `library3` joined catalogs.generated.js but
 * got no chip in index.html. `syncControlsFromState()` runs before the member
 * list is drawn and threw on the first missing chip, so /admin showed no
 * members at all, with no message, until the owner reported it on 2026-12-30.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { CATALOGS } from '../../sites/heygabi-home/public/admin/catalogs.generated.js';

const ADMIN = new URL('../../sites/heygabi-home/public/admin/', import.meta.url);
const html = readFileSync(new URL('index.html', ADMIN), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const js = readFileSync(new URL('admin.js', ADMIN), 'utf8');

const chips = [...html.matchAll(/<button\b[^>]*\bclass="chip"[^>]*\bdata-cat="([^"]+)"/g)].map((m) => m[1]);

test('every catalog has exactly one "Sees" chip, and no chip names an unknown catalog', () => {
  assert.ok(CATALOGS.length >= 7, `expected the full catalog list, got ${CATALOGS.length}`);
  assert.deepEqual([...chips].sort(), [...CATALOGS].sort());
});

test('syncControlsFromState survives a catalog without a chip', () => {
  const body = js.match(/function syncControlsFromState\(\) \{\r?\n([\s\S]*?)\r?\n\}/)?.[1];
  assert.ok(body, 'syncControlsFromState not found in admin.js');
  const asked = [];
  const control = { value: '' };
  const run = new Function(
    'document', 'state', 'CATALOGS', 'controlsEl', 'populateRoleFilterOptions', 'updateSortDirButton', 'advEl', 'updateAdvHint',
    body,
  );
  let finished = false;
  run(
    { getElementById: () => control },
    { filters: { status: 'all', approverOnly: false, q: '', visCats: [] }, sort: { key: 'name' }, advOpen: false },
    ['no-chip'],
    { querySelector: (sel) => { asked.push(sel); return null; } },
    () => {}, () => {}, {}, () => { finished = true; },
  );
  assert.equal(asked.length, 1);
  assert.ok(finished, 'the function must run to its end, or the member list is never drawn');
});
