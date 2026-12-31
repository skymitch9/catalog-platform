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
