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

// ---------------------------------------------------------------------------
// The rest of a catalog's wiring on this page. games2/library3 could be SEEN in
// a member's summary but not granted: no permission row, no role filter, and no
// place in the page's CSP (owner, 2026-12-30: "fix Jamie's sites so we can give
// people permission to them like the other sites").
// ---------------------------------------------------------------------------

const block = (name) => js.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`))?.[1] ?? '';
const apps = [...block('APPS').matchAll(/key: '([^']+)'[^\n]*origin: '([^']+)'/g)].map((m) => ({ key: m[1], origin: m[2] }));
const rows = [...block('SITE_ROWS').matchAll(/id: '([^']+)'[^\n]*catKeys: (MERGED_ROW|\[[^\]]*\]), roleSource: '([^']+)'/g)];
const quoted = (s) => [...s.matchAll(/'([^']+)'/g)].map((m) => m[1]);

test('every catalog can be granted: it sits in exactly one permission row', () => {
  const covered = rows.flatMap((r) => (r[2] === 'MERGED_ROW' ? quoted(block('MERGED_ROW')) : quoted(r[2])));
  assert.deepEqual(covered.sort(), [...CATALOGS].sort());
});

test('every app-backed row has its site to ask, and a role filter in script and markup', () => {
  const ids = rows.filter((r) => r[3] === 'app').map((r) => r[1]);
  assert.deepEqual(apps.map((a) => a.key).sort(), [...ids].sort());
  assert.deepEqual(quoted(block('ROLE_FILTER_KEYS')).sort(), rows.map((r) => r[1]).sort());
  for (const r of rows) assert.ok(html.includes(`id="f-role-${r[1]}"`), `no role filter for ${r[1]}`);
});

test('the CSP of /admin and /admin/ lets the page reach every one of those sites', () => {
  const headers = readFileSync(new URL('../_headers', ADMIN), 'utf8').split(/\r?\n/);
  assert.ok(apps.length >= 5);
  for (const path of ['/admin', '/admin/']) {
    const at = headers.indexOf(path);
    assert.ok(at >= 0, `${path} has no _headers rule`);
    const csp = headers.slice(at, at + 5).find((l) => l.includes('Content-Security-Policy')) ?? '';
    for (const a of apps) assert.ok(csp.match(/connect-src ([^;]*)/)?.[1].split(' ').includes(a.origin), `${path}: ${a.origin}`);
  }
});

// ---------------------------------------------------------------------------
// Books and Games headings. Two shelves share a name on purpose (`!Sky`,
// `Jamie`), so a name alone does not say which site a row grants (owner,
// 2026-12-31: "I can't tell which one is which").
// ---------------------------------------------------------------------------

const kinds = Object.fromEntries([...(js.match(/const SITE_KINDS = \{([^}]*)\}/)?.[1] ?? '').matchAll(/(\w+): '(\w+)'/g)].map((m) => [m[1], m[2]]));

test('every app-backed row has a kind, and rows, chips and role filters are grouped the same way', () => {
  const ids = rows.filter((r) => r[3] === 'app').map((r) => r[1]);
  assert.deepEqual(Object.keys(kinds).sort(), [...ids].sort());
  const seen = ids.map((id) => kinds[id]).filter((k, i, a) => k !== a[i - 1]);
  assert.deepEqual(seen, ['Books', 'Games'], 'each heading appears once');
  assert.deepEqual(chips.filter((c) => kinds[c]), ids);
  assert.deepEqual([...html.matchAll(/id="f-role-([^"]+)"/g)].map((m) => m[1]).filter((c) => kinds[c]), ids);
});

test('a name outside its heading says Books or Games, and the summary groups them', () => {
  const src = js.match(/const SITE_KINDS = [\s\S]*?\n\/\*\* Catalog ids as one grouped line[\s\S]*?\n\}\r?\n/)?.[0];
  assert.ok(src, 'the naming helpers were not found in admin.js');
  const labels = { audiobook: 'Shared audiobooks', library: '!Sky', games: '!Sky', library2: 'Diva' };
  const { siteName, groupedNames } = new Function('CATALOG_LABELS', `${src}; return { siteName, groupedNames };`)(labels);
  assert.equal(siteName('library'), 'Books: !Sky');
  assert.equal(siteName('games'), 'Games: !Sky');
  assert.equal(siteName('audiobook'), 'Shared audiobooks');
  assert.equal(groupedNames(['audiobook', 'library', 'games', 'library2']), 'Shared audiobooks · Books: !Sky, Diva · Games: !Sky');
  assert.equal(groupedNames([]), '');
});
