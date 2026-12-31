/**
 * The owner's 2026-12-31 answers about which words stay on heygabi.ai, one test
 * each, plus the shapes the cut left behind. A decision that changes behaviour
 * is tested where that behaviour lives (apex-series-resolve for the two-tap
 * merge); this file holds the ones that are only words or a starting state.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'sites', 'heygabi-home', 'public');
/** A page's text without its comments: a sentence quoted in a note is not on screen. */
const page = (path) =>
  readFileSync(join(PUBLIC, path), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

test('decision 5: accepting with no key says the owner pays, only when nobody set a key', () => {
  const js = page('admin/admin.js');
  const at = js.indexOf('No key set: this catalog bills your Anthropic key hourly.');
  assert.ok(at > 0);
  assert.match(js.slice(at - 200, at), /if \(!readerKey\) \{/);
  assert.match(js.slice(at, at + 200), /bills\.hidden = Boolean\(ownerKeyInput\.value\.trim\(\)\)/);
});

test('/admin: a site with no account yet is one short row, not a row of explanations', () => {
  const js = page('admin/admin.js');
  assert.match(js, /worded\('perm-note', 'No account yet'\)/);
  assert.match(js, /if \(role === null\) return '';/, 'no capability words where there is no role');
  assert.match(js, /classList\.add\('perm-short'\)/);
});

test('/admin: every sentence the "Can do" column can print stays short', () => {
  const js = page('admin/admin.js');
  const block = js.slice(js.indexOf('const RUNG_MEANINGS'), js.indexOf('};', js.indexOf('const RUNG_MEANINGS')));
  const words = [...block.matchAll(/: '([^']+)'/g)].map((m) => m[1]);
  assert.ok(words.length >= 12);
  for (const w of words) assert.ok(w.length <= 32, `"${w}" is long enough to make the row tall`);
});

test('decision 1: a new machine key says once that it is shown once', () => {
  assert.match(page('status/api/api.js'), /'Copy it now\. It is never shown again\.'/);
});

test('decision 2: replacing a key names the 24 hours, and the tick box is the way round them', () => {
  const js = page('status/api/api.js');
  assert.match(js, /Old key works 24 more hours\. If it leaked, cancel\./);
  assert.match(js, /It leaked: kill the old key now/);
});

test('decision 3: killing one of two live keys says the other one stays valid', () => {
  assert.match(page('status/api/api.js'), /STAYS VALID\. If one leaked, use Revoke all\./);
});

test('decision 10: the commandments start folded', () => {
  const html = page('status/index.html');
  assert.match(html, /<details class="cmd-details">/);
  assert.match(html, /<ol class="cmd-list">/, 'folded, not removed');
});

test('/status sub-pages: a gate that got no answer does not say a role is missing', () => {
  const js = page('status/lib/gate.js');
  assert.match(js, /catch \{\s*allowed = false;\s*refusal = 'Could not connect\. Try again shortly\.';/);
  assert.match(js, /setNote\(refusal, 'warn'\)/);
});

test('decision 7: /series says once that some entries are wanted, not owned', () => {
  assert.equal(page('series/index.html').split('Some are wanted, not owned.').length - 1, 1);
});

test('decision 8: the shelf connection form still warns about pasting a key', () => {
  const html = page('runbooks/shelf-migration/index.html');
  const warn = html.indexOf('Never paste a password or private key here.');
  assert.ok(warn > html.indexOf('id="f-shelf-host"') && warn < html.indexOf('id="facts-save"'), 'inside the form, above Save');
});

test('decision 9: the privacy page is whole', () => {
  const html = page('privacy/index.html');
  assert.match(html, /One household uses it, with its own Google account/);
  assert.ok(html.match(/<li>|<p>/g).length >= 5);
});

test('/series: a gap is a fact about your own shelves, never about the whole estate', () => {
  const js = page('series/series.js');
  assert.match(js, /: not on your shelves`/);
  assert.doesNotMatch(js, /nobody in the estate/);
});
