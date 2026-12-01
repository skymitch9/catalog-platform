/**
 * DRIVE DIRECTORY — GET /api/machine/drive-directory.
 *
 * The audiobook pipeline's STEP 8 (audiobook_catalog scripts/drive_role_parity.py)
 * needs each member's e-mail address and status. It used to read them through
 * the owner's wrangler login on the PC. It moves to a server, and a D1 token
 * cannot be limited to one table, let alone to two columns, so it gets this one
 * read-only address with its own key instead.
 *
 * ⚠️ DEFAULT-DENY, twice. The columns are named in the statement, and each row
 * is built field by field. A column added to estate_user appears in neither.
 *
 * ⚠️ A FAULT MUST NEVER READ AS "NOBODY IS A MEMBER". The caller changes who can
 * open the Drive folder, so a failed read, a row that is not two strings and an
 * empty table are all 503, never a short list.
 *
 * ⚠️ `stampUsed` IS DELIBERATELY NOT CALLED. It writes back the record that was
 * read before the check, and a KV read can be about a minute old, so a call made
 * just after a revoke could put the revoked key back. For the key that guards
 * every member's address, "Last used" on /status/api is not worth that. The
 * log line below is the record of use.
 */

import { Hono } from 'hono';
import type { Context } from 'hono';
import type { AppBindings } from './env.js';
import { checkRegistryAuth, keyById } from './machine-keys.js';

export const driveDirectoryRoutes = new Hono<AppBindings>();

export const DRIVE_DIRECTORY_SQL = 'SELECT email, status FROM estate_user ORDER BY email';

/** Every answer leaves through here: never cached, and one log line that
 *  carries the code and the row count and nothing else. */
function answer(c: Context<AppBindings>, status: 200 | 400 | 401 | 500 | 503, body: object, rows = 0) {
  console.log(`drive-directory: ${status}, ${rows} rows`);
  c.header('Cache-Control', 'no-store');
  return c.json(body, status);
}

const REFUSALS = {
  secret_unset: {
    error: 'drive_directory_key_unminted',
    detail:
      'No Drive directory reader key exists (never made, or every one was revoked), so nothing can authenticate here.',
    fix: 'Generate one at https://heygabi.ai/status/api (devops sign-in) and set it as ESTATE_DIRECTORY_KEY where the audiobook pipeline runs.',
  },
  no_header: {
    error: 'unauthenticated',
    detail: 'This address is machine-only and no bearer was sent. A browser session is deliberately not accepted.',
    fix: 'Send: Authorization: Bearer <ESTATE_DIRECTORY_KEY>.',
  },
  bad_token: {
    error: 'bad_token',
    detail: 'That bearer is not the Drive directory reader key. No other key is accepted here.',
    fix: 'Rotate at https://heygabi.ai/status/api and re-set ESTATE_DIRECTORY_KEY where the audiobook pipeline runs.',
  },
} as const;

const UNREADABLE = {
  error: 'directory_unreadable',
  detail: 'The directory could not be read, so nothing is answered. This says nothing about who is a member.',
  fix: 'Try again later, and change nobody’s access because of this answer.',
} as const;

driveDirectoryRoutes.get('/machine/drive-directory', async (c) => {
  // Hono answers HEAD with the GET handler; only GET exists here.
  if (c.req.method !== 'GET') return c.notFound();

  // On the raw address, so that a bare "?" is refused too.
  if (c.req.url.includes('?')) {
    return answer(c, 400, {
      error: 'no_query_accepted',
      detail: 'This address takes no query string: there is nothing to filter, sort or page.',
      fix: 'Ask for /api/machine/drive-directory exactly.',
    });
  }

  const kv = c.env.estate_docs;
  if (!kv) {
    return answer(c, 503, {
      error: 'docs_kv_unbound',
      detail: 'This Worker has no key store bound, so it cannot check any key.',
      fix: 'add the estate_docs kv_namespaces binding',
    });
  }
  const def = keyById('drive-directory-read');
  if (!def) {
    return answer(c, 500, {
      error: 'key_registry_missing',
      detail: 'No drive-directory-read entry in the key registry.',
    });
  }

  let auth: Awaited<ReturnType<typeof checkRegistryAuth>>;
  try {
    auth = await checkRegistryAuth(kv, def, c.req.header('authorization') ?? null, undefined);
  } catch {
    return answer(c, 500, { error: 'machine_key_corrupt', detail: 'The stored key record is unreadable.' });
  }
  if (!auth.ok) return answer(c, auth.cause === 'secret_unset' ? 503 : 401, REFUSALS[auth.cause]);

  let users: { email: string; status: string }[];
  try {
    const { success, results } = await c.env.DB.prepare(DRIVE_DIRECTORY_SQL).all<Record<string, unknown>>();
    if (!success || results.length === 0) return answer(c, 503, UNREADABLE);
    users = results.map(({ email, status }) => {
      if (typeof email !== 'string' || typeof status !== 'string') throw new Error('not two strings');
      return { email, status };
    });
  } catch {
    // The error is dropped, not logged: its text may quote a row.
    return answer(c, 503, UNREADABLE);
  }

  return answer(c, 200, { generated_at: new Date().toISOString(), count: users.length, users }, users.length);
});
