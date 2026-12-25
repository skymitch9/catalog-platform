/**
 * The summary job's row on `/api/health`. ⚠️ Public, so it carries counts and our
 * own sentences, picked from `PUBLIC_STATUS_FIELDS`: no money, no book, no
 * prompt, no text, no secret. The dollars are on `GET /admin/gabi/summaries`.
 */

import type { Env } from './env.js';
import { gatewayStub } from './gateway.js';
import { mentionsOn } from './mentions.js';
import { summaryToolOn } from './book-summary.js';
import { PUBLIC_STATUS_FIELDS, summariesPosture, type SummaryStatus } from './summaries.js';

/** Health must answer even when the object is slow or gone. */
const STATUS_TIMEOUT_MS = 2_000;

export async function summariesHealth(env: Env): Promise<Record<string, unknown>> {
  const posture = summariesPosture(env);
  const head = {
    posture,
    ready: Boolean(env.ESTATE_APP_TOKEN_SUMMARIES) && Boolean(env.ANTHROPIC_API_KEY_GABI),
    /** `GABI_SUMMARY_TOOL`: whether recaps may use what is stored. */
    tool_offered: summaryToolOn(env),
  };
  // With everything dark there is no object yet, and looking would create one.
  const stub = posture !== 'off' || mentionsOn(env) ? gatewayStub(env) : null;
  if (!stub) return { ...head, says: 'Nothing recorded: the job has nowhere to keep its records yet.' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const status = await Promise.race([
      stub.fetch('https://gateway.internal/summaries/status').then((r) => r.json() as Promise<SummaryStatus>),
      new Promise<null>((done) => {
        timer = setTimeout(() => done(null), STATUS_TIMEOUT_MS);
      }),
    ]);
    if (status) return { ...Object.fromEntries(PUBLIC_STATUS_FIELDS.map((k) => [k, status[k]])), ...head };
  } catch {
    // Said below.
  } finally {
    clearTimeout(timer);
  }
  return { ...head, says: 'The job’s records did not answer just now. That says nothing about whether it is running.' };
}
