// Guard, added 2026-12-08 — owner order: "remove me from wrangler.toml but leave
// history alone". OWNER_EMAILS is a Worker SECRET on every Worker in this repo;
// this repo is PUBLIC, so no email address may come back into a wrangler.toml.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const APPS = join(ROOT, 'apps');
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z.]{2,}/g;

const tomls = readdirSync(APPS)
  .map((d) => join(APPS, d, 'wrangler.toml'))
  .filter((p) => existsSync(p));

test('there is a wrangler.toml to check (the guard is not vacuous)', () => {
  assert.ok(tomls.length >= 4, `found ${tomls.length}`);
});

for (const p of tomls) {
  test(`${p.slice(ROOT.length + 1)} carries no email address and no OWNER_EMAILS var`, () => {
    const text = readFileSync(p, 'utf8');
    const hits = (text.match(ADDRESS) ?? []).filter((a) => !/example\.(com|test|org)$/i.test(a));
    assert.deepEqual(hits.length, 0, `an address is back in a PUBLIC file (${hits.length} found) — use a secret`);
    assert.doesNotMatch(text, /^OWNER_EMAILS\s*=/m, 'OWNER_EMAILS is a Worker secret since 2026-12-08');
  });
}
