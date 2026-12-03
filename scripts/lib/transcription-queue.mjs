/**
 * transcription-queue.mjs — queue lanes from the SERVER's transcription job.
 *
 * Since 2026-12-01 the board pushers run in a container on a server. The
 * PC-era signals the processing section read (the nightly log's `queue:` line,
 * TRAINING_ROOT/queue_summary.json, work/transcribe_progress.json) are not
 * written there, so the queue lanes went empty. What the server DOES write,
 * every 15-minute tick, is audiobook_catalog's `app/tools/transcription_jobs.py`:
 *
 *   output_files/transcription_report.json — `Report`, what ONE tick found:
 *     at          Phoenix ISO time of the tick
 *     blocked     why no new work is handed out ("" when it is): the owner's
 *                 pause / window, or a backlog or failure guard
 *     open        keys of jobs QUEUED or RUNNING at the tick
 *     waiting     one "key: reason" per QUEUED job, so running = open - waiting
 *     restored    withdrawn jobs put back this tick (queued; also in `open`,
 *                 not in `waiting`)
 *     sent        jobs submitted this tick (queued; not in `open`)
 *     placed      results fetched and put in place while paused — not packed
 *     failed      failed jobs; they wait for a person (`--retry ID`)
 *     would_send  dry-run only, and a dry run never saves — ignored
 *     finished / rejected / withdrawn — things DONE this tick, not queues
 *   output_files/transcription_jobs.json — `Memo`, kept between ticks:
 *     withdrawn   job ids cancelled because the gates were shut; they go back
 *                 when the gates open
 *     bad         results to refuse when the gates open, by job id
 *     unsent      books that could not be sent, and until when
 *     pack_tries, places, files — bookkeeping, not queues
 *
 * ⚠️ NEVER A NUMBER THAT IS NOT IN THE FILE. A field that is missing or not a
 * list gives `count: null`, never 0; a file that exists and cannot be read is
 * a row saying so. Pure: no disk, no clock.
 */

/** Eight missed 15-minute ticks: the report no longer describes the queue. */
export const REPORT_STALE_MS = 2 * 60 * 60 * 1000;

const len = (x) => (Array.isArray(x) ? x.length : null);
const keysOf = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).length : null);
const isObj = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

/** `{state:'absent'|'unreadable'|'ok', data?, mtimeMs?}` — what the pusher read. */
function unreadableRow(lane, name) {
  return { lane, count: null, note: `${name} could not be read` };
}

/** The report's own clock, else the file's mtime, else null. */
export function reportAtMs(read) {
  if (!read || read.state !== 'ok') return null;
  const at = isObj(read.data) && typeof read.data.at === 'string' ? Date.parse(read.data.at) : NaN;
  if (Number.isFinite(at)) return at;
  return Number.isFinite(read.mtimeMs) ? read.mtimeMs : null;
}

/**
 * @param {object} input
 * @param {{state:string,data?:any,mtimeMs?:number}} input.report  transcription_report.json
 * @param {{state:string,data?:any}} [input.jobs]                   transcription_jobs.json
 * @param {number} input.nowMs
 * @returns {Array<{lane:string,count:number|null,note?:string}>|null}
 *   null when the report is ABSENT — the server job has never written one.
 */
export function transcriptionQueueRows({ report, jobs = { state: 'absent' }, nowMs }) {
  if (!report || report.state === 'absent') return null;
  if (report.state !== 'ok' || !isObj(report.data)) {
    return [unreadableRow('transcription-report-unreadable', 'transcription_report.json')];
  }
  const r = report.data;
  const rows = [];

  const atMs = reportAtMs(report);
  if (atMs === null || nowMs - atMs > REPORT_STALE_MS) {
    rows.push({
      lane: 'transcription-report-stale',
      count: null,
      note: atMs === null ? 'the report carries no time' : `last written ${new Date(atMs).toISOString()}`,
    });
  }

  if (typeof r.blocked === 'string' && r.blocked.trim()) {
    rows.push({ lane: 'gpu-not-sending', count: null, note: r.blocked.trim().slice(0, 300) });
  }

  const open = len(r.open);
  const waiting = len(r.waiting);
  const restored = len(r.restored) ?? 0; // older reports predate it; nothing restored then
  const sent = len(r.sent);
  const running = open !== null && waiting !== null && open - waiting - restored >= 0 ? open - waiting - restored : null;
  const queued = waiting !== null && sent !== null ? waiting + restored + sent : null;

  rows.push({ lane: 'gpu-running', count: running });
  rows.push({ lane: 'gpu-queued', count: queued });
  rows.push({ lane: 'gpu-placed', count: len(r.placed) });
  rows.push({ lane: 'gpu-failed', count: len(r.failed) });

  if (jobs && jobs.state === 'ok' && isObj(jobs.data)) {
    const m = jobs.data;
    rows.push({ lane: 'gpu-withdrawn', count: len(m.withdrawn) });
    if ('bad' in m) rows.push({ lane: 'gpu-bad', count: keysOf(m.bad) });
    if ('unsent' in m) rows.push({ lane: 'gpu-unsent', count: keysOf(m.unsent) });
  } else if (jobs && jobs.state !== 'absent') {
    rows.push(unreadableRow('transcription-jobs-unreadable', 'transcription_jobs.json'));
  }
  return rows;
}

/**
 * Which queue the section shows.
 *
 * The server's report wins when present. The PC-era rows (`oldRows`, built
 * from the nightly log's `queue:` line at `oldAtMs`) are used only when the
 * report is absent, or when they are NEWER than it. An unreadable report keeps
 * its row saying so, beside whatever old rows exist.
 */
export function chooseQueue({ oldRows, oldAtMs, report, jobs, nowMs }) {
  const fresh = transcriptionQueueRows({ report, jobs, nowMs });
  const hasOld = Array.isArray(oldRows) && oldRows.length > 0;
  if (fresh === null) return { rows: hasOld ? oldRows : [], source: hasOld ? 'nightly-log' : 'none' };
  if (report.state !== 'ok') return { rows: [...fresh, ...(hasOld ? oldRows : [])], source: hasOld ? 'nightly-log' : 'none' };
  const newAt = reportAtMs(report);
  if (hasOld && Number.isFinite(oldAtMs) && (newAt === null || oldAtMs > newAt)) {
    return { rows: oldRows, source: 'nightly-log' };
  }
  return { rows: fresh, source: 'transcription-report', at: newAt };
}
