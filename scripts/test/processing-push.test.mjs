/**
 * processing-push.test.mjs — push-processing-board.mjs, run for real.
 *
 * ⚠️ A SPAWNED PROCESS AGAINST A LOCAL HTTP SERVER, not an import: the script
 * runs main() on load, and what matters is the request that actually leaves
 * it — headers and body — not a model of its arguments.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'push-processing-board.mjs');

/** Run the pusher against a throwaway server; resolve with what it received. */
async function runPusher({ files = {}, extraArgs = [], env = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'proc-push-'));
  const training = join(root, 'training');
  const output = join(root, 'output_files');
  mkdirSync(training, { recursive: true });
  mkdirSync(output, { recursive: true });
  writeFileSync(join(training, 'ingest_state.json'), JSON.stringify({ books: { a: { status: 'done', source: 'epub', chunks: 3, updated_at: '2026-12-01T00:00:00Z' } } }));
  for (const [rel, text] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
  const boardFile = join(root, 'board.json');
  writeFileSync(boardFile, JSON.stringify({ storage: { from: 'old draft' }, agents: [] }));

  const got = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      got.push({ url: req.url, headers: req.headers, body });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, pushed_at: '2026-12-03T00:00:00.000Z' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const result = await new Promise((r) => {
      execFile(
        process.execPath,
        [SCRIPT, '--board-file', boardFile, '--url', `http://127.0.0.1:${port}`, '--by', 'test@here', ...extraArgs],
        {
          env: {
            ...process.env,
            ESTATE_TRAINING_ROOT: training,
            AUDIOBOOK_CATALOG_ROOT: root,
            ESTATE_OUTPUT_FILES: output,
            ESTATE_CONDUCTOR_TOKEN: 'test-token-not-real',
            ...env,
          },
          timeout: 60_000,
        },
        (err, stdout, stderr) => r({ code: err ? err.code ?? 1 : 0, stdout, stderr }),
      );
    });
    return { ...result, got, root, boardFile, board: JSON.parse(readFileSync(boardFile, 'utf8')) };
  } finally {
    server.close();
  }
}

test('⚠️ the processing pusher DECLARES its section, like the storage and logs pushers', async () => {
  const r = await runPusher();
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.got.length, 1, 'exactly one POST');
  assert.equal(r.got[0].url, '/api/estate/ops/agent-board');
  assert.equal(r.got[0].headers['x-estate-sections'], 'processing');
  const sent = JSON.parse(r.got[0].body);
  assert.ok(sent.processing, 'the processing section is in the body');
  assert.deepEqual(sent.storage, { from: 'old draft' }, 'the rest of the draft still travels whole');
});

test('--dry-run sends nothing', async () => {
  const r = await runPusher({ extraArgs: ['--dry-run'] });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.got.length, 0);
  assert.ok(r.board.processing);
});

test('B-1: on the server the queue lanes come from output_files (ESTATE_OUTPUT_FILES)', async () => {
  const sha = 'b'.repeat(64);
  const report = {
    at: new Date().toISOString(),
    blocked: '',
    sent: [],
    would_send: [],
    open: [`run:${sha}`, `wait:${sha}`],
    waiting: [`wait:${sha}: no worker is awake`],
    placed: [],
    finished: [],
    rejected: [],
    withdrawn: [],
    restored: [],
    problems: [],
    failed: [],
  };
  const r = await runPusher({
    files: {
      'output_files/transcription_report.json': JSON.stringify(report),
      'output_files/transcription_jobs.json': JSON.stringify({ withdrawn: [], pack_tries: {}, bad: {}, places: {} }),
    },
  });
  assert.equal(r.code, 0, r.stderr);
  const lanes = Object.fromEntries(r.board.processing.queue.map((q) => [q.lane, q.count]));
  assert.equal(lanes['gpu-running'], 1);
  assert.equal(lanes['gpu-queued'], 1);
  assert.equal(lanes['gpu-withdrawn'], 0);
  assert.equal(lanes['gpu-bad'], 0);
});

test('B-1: an unreadable report on disk is a row in words, and the push still goes', async () => {
  const r = await runPusher({ files: { 'output_files/transcription_report.json': '{ not json' } });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.board.processing.queue, [
    { lane: 'transcription-report-unreadable', count: null, note: 'transcription_report.json could not be read' },
  ]);
});
