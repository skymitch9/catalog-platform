/**
 * status/api/api.js — renders the estate's machine-key registry and mints the
 * keys that can be minted.
 *
 * Owner asks 2026-08-20: "a way for justin to gen a key or regen a key... all
 * from the ui page for max safety", then "we should put all api key rotation
 * stuff here for our portfolio". Endpoints: GET /api/estate/keys and
 * POST /api/estate/keys/:id (apps/auth-worker/src/machine-keys.ts), both
 * requireDevops().
 *
 * ⚠️ THE REGISTRY IS THE WORKER'S, NOT THIS FILE'S. Every card is built from
 * what GET /estate/keys returns, including which credentials exist and which
 * may be minted. A hardcoded card here would be a second list to forget, and
 * both failure shapes are bad: omitting a credential makes the page a liar by
 * silence, and offering a button the route refuses teaches people the page is
 * wrong. `mode` decides whether a card gets a button — and the ROUTE refuses
 * non-self-service ids regardless, because the UI is not the security boundary.
 *
 * ⚠️ NO MINTED VALUE IS EVER HELD IN MODULE STATE. It goes straight into the
 * DOM node that displays it and is read back from that node to copy. There is
 * deliberately no `let lastToken`: a module-scoped copy would survive sign-out
 * and the gate closing. clearAllOnce() empties those nodes, and the gate's
 * onDenied calls it.
 *
 * ⚠️ EVERY VALUE FROM THE API IS WRITTEN WITH textContent, NEVER innerHTML.
 */

import { idToken } from '../../assets/estate-auth.js';
import { AUTH_ORIGIN } from '../lib/core.js';
import { mountGate } from '../lib/gate.js';

const KEYS_URL = `${AUTH_ORIGIN}/api/estate/keys`;

const section = document.getElementById('api-section');
const mount = document.getElementById('keys-mount');
const pageStatus = document.getElementById('keys-status');

function setPageStatus(text, tone) {
  pageStatus.textContent = text || '';
  pageStatus.dataset.tone = tone || '';
}

function when(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function ago(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} h ago`;
  return `${Math.round(hrs / 24)} d ago`;
}

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function factRow(k, v, mono, pre) {
  const li = document.createElement('li');
  li.append(el('span', 'k', k));
  // `pre` keeps multi-line install blocks readable without touching innerHTML.
  li.append(el('span', pre ? 'v pre' : mono ? 'v mono' : 'v', v));
  return li;
}

function clearAllOnce() {
  for (const n of mount.querySelectorAll('.once-mount')) n.textContent = '';
}

async function authedFetch(url, init) {
  const token = await idToken();
  if (!token) return { authLapsed: true };
  const headers = { authorization: `Bearer ${token}`, ...(init && init.headers) };
  try {
    return { res: await fetch(url, { ...init, headers }) };
  } catch {
    return { networkError: true };
  }
}

/** The show-once panel. Built at mint time; the value lives only in this node. */
function showOnce(host, data) {
  host.textContent = '';
  const box = el('div', 'once-box');
  box.append(el('p', 'once-h', 'Copy it now. It is never shown again.'));

  const val = el('code', 'once-val', data.env_line || data.token);
  val.setAttribute('tabindex', '-1');
  box.append(val);

  const actions = el('div', 'once-actions');
  const copyBtn = el('button', 'btn', 'Copy the line');
  copyBtn.type = 'button';
  const note = el('span', 'key-status');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(val.textContent);
      note.textContent = 'Copied.';
      note.dataset.tone = 'ok';
    } catch {
      // Clipboard can be refused. Selecting it beats saying "failed" and stopping.
      const r = document.createRange();
      r.selectNodeContents(val);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      note.textContent = 'Press Ctrl+C to copy.';
      note.dataset.tone = 'err';
    }
  });

  const done = el('button', 'linkbtn', 'Saved it, hide');
  done.type = 'button';
  done.addEventListener('click', () => { host.textContent = ''; loadKeys(); });

  actions.append(copyBtn, done, note);
  box.append(actions);

  if (!data.previous_valid_until) box.append(el('p', 'key-body', 'Old key dies within a minute.'));

  host.append(box);
  val.focus();
}

function renderSelfService(card, key) {
  const t = key.token;
  const active = (t && t.active) || [];
  const rotating = active.length > 0;

  if (!rotating) {
    const facts = el('ul', 'key-facts key-state');
    facts.append(factRow('Status', key.legacy_present
      ? 'using the original key'
      : 'no key yet'));
    card.append(facts);
  } else {
    // ONE ROW PER KEY THAT WORKS RIGHT NOW, each with its own revoke.
    // Rotation used to be the only way to kill anything, and it cannot kill the
    // CURRENT key -- every rotate mints a new one -- so a key created by mistake
    // could only ever be replaced, never removed. That is the gap this closes.
    for (const k of active) {
      card.append(activeKeyRow(key, k, active.find((o) => o !== k)));
    }
    // After a leak, revoking one key is a trap while a second one is live: the
    // other keeps working, and the previous one even stops expiring.
    if (active.length > 1) {
      card.append(revokeControl(key, 'all', 'Revoke all (leaked)',
        'Revoke every ' + key.label + ' key? They stop within a minute.' + nothingLeft(key)));
    }
  }

  const actions = el('div', 'key-actions');
  const gen = el('button', 'btn', rotating ? 'Regenerate' : 'Generate');
  gen.type = 'button';

  const revokeWrap = el('label', 'key-revoke');
  const revoke = document.createElement('input');
  revoke.type = 'checkbox';
  revokeWrap.append(revoke, document.createTextNode(' It leaked: kill the old key now'));
  revokeWrap.hidden = !rotating;

  const status = el('span', 'key-status');
  actions.append(gen, revokeWrap, status);
  card.append(actions);

  const onceHost = el('div', 'once-mount');
  card.append(onceHost);

  gen.addEventListener('click', async () => {
    // NOTHING HERE IS ONE CLICK (owner rule). A mis-click on a row of lookalike
    // buttons must cost a dialog, not a rotation -- and the dialog NAMES THE KEY,
    // because an unnamed "are you sure?" on the wrong card confirms the wrong thing.
    const killNow = rotating && revoke.checked;
    const prompt = killNow
      ? 'Kill the ' + key.label + ' key now? Then install at ' + key.livesAt + '.'
      : rotating
        ? 'Replace the ' + key.label + ' key?\n\nOld key works 24 more hours. If it leaked, cancel.'
        : 'Make a key for ' + key.label + '?';
    if (!window.confirm(prompt)) return;

    gen.disabled = true;
    status.textContent = rotating ? 'Rotating...' : 'Generating...';
    status.dataset.tone = '';
    onceHost.textContent = '';

    const r = await authedFetch(KEYS_URL + '/' + encodeURIComponent(key.id), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revoke_now: revoke.checked }),
    });
    gen.disabled = false;

    if (r.authLapsed) { status.textContent = 'Signed out. Sign in again.'; status.dataset.tone = 'err'; return; }
    if (r.networkError) {
      status.textContent = 'Lost connection. Reload: it may have worked.';
      status.dataset.tone = 'err';
      return;
    }
    if (r.res.status === 401 || r.res.status === 403) {
      status.textContent = 'Needs the devops role. Ask Skylar.';
      status.dataset.tone = 'err';
      return;
    }
    let data = null;
    try { data = await r.res.json(); } catch (e) { /* handled below */ }
    if (!r.res.ok) {
      status.textContent = (data && data.detail) || 'Not created. Try again shortly.';
      status.dataset.tone = 'err';
      return;
    }
    if (!data || typeof data.token !== 'string' || !data.token) {
      status.textContent = 'Key made but unreadable. Reload, then regenerate.';
      status.dataset.tone = 'err';
      return;
    }
    status.textContent = rotating ? 'Rotated.' : 'Created.';
    status.dataset.tone = 'ok';
    revoke.checked = false;
    showOnce(onceHost, data);
  });
}

/** The tail of a confirm box: nothing to add while the original key still works. */
function nothingLeft(key) {
  return key.legacy_present
    ? ''
    : '\n\nNothing works until you install a new one.';
}

/** One live key: what it is, how it has been used, and a way to kill just it.
 *  `other` is the second live key, when there is one. */
function activeKeyRow(key, k, other) {
  const box = el('div', 'active-key');

  const line = el('div', 'active-line');
  line.append(el('code', 'akey-fp', k.fingerprint + '\u2026'));
  line.append(el('span', 'akey-slot', k.slot === 'current'
    ? 'current'
    : 'previous, until ' + when(k.valid_until)));
  box.append(line);

  const meta = el('ul', 'key-facts akey-meta');
  meta.append(factRow('Created', when(k.created_at) + ' by ' + k.created_by));
  meta.append(factRow('Last used', k.last_used_at
    ? when(k.last_used_at) + ' (' + ago(k.last_used_at) + ')'
    : 'never'));
  // Uses is the cheapest possible answer to "is anything still on this key?" --
  // the question that decides whether a rotation is safe to finish.
  meta.append(factRow('Uses', String(k.use_count)));
  box.append(meta);

  const tail = other
    ? '\n\nOther key (' + other.fingerprint + '\u2026) STAYS VALID. If one leaked, use Revoke all.'
    : nothingLeft(key);
  box.append(revokeControl(key, k.slot, other ? 'Revoke only this key' : 'Revoke this key',
    'Revoke ' + key.label + ' key ' + k.fingerprint + '\u2026?' + tail, k.fingerprint));
  return box;
}

/** A revoke button for one slot, with the question it asks first.
 *  `fingerprint` is the key this button was drawn for: the Worker revokes only
 *  while the slot still holds it, so a stale page cannot kill the key it said
 *  stays valid. "Revoke all" sends none. */
function revokeControl(key, slot, label, question, fingerprint) {
  const kill = el('button', 'linkbtn danger', label);
  kill.type = 'button';
  const kstatus = el('span', 'key-status');

  kill.addEventListener('click', async () => {
    if (!window.confirm(question)) return;

    kill.disabled = true;
    kstatus.textContent = 'Revoking...';
    kstatus.dataset.tone = '';
    // POST, not DELETE: adminCors() allows GET/POST/OPTIONS, and a DELETE is
    // refused at the preflight before the Worker sees it.
    const r = await authedFetch(KEYS_URL + '/' + encodeURIComponent(key.id) + '/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(fingerprint ? { slot, fingerprint } : { slot }),
    });
    kill.disabled = false;

    if (r.authLapsed) { kstatus.textContent = 'Signed out. Sign in again.'; kstatus.dataset.tone = 'err'; return; }
    if (r.networkError) {
      kstatus.textContent = 'Lost connection. Reload to check.';
      kstatus.dataset.tone = 'err';
      return;
    }
    let d = null;
    try { d = await r.res.json(); } catch (e) { /* below */ }
    if (!r.res.ok) {
      kstatus.textContent = (d && d.detail) || 'Not revoked. Try again.';
      kstatus.dataset.tone = 'err';
      return;
    }
    loadKeys();
  });

  const acts = el('div', 'key-actions');
  acts.append(kill, kstatus);
  return acts;
}

/**
 * One card per credential, collapsed at its own header.
 *
 * ⚠️ THE CARD IS THE <details>, NOT SOMETHING INSIDE IT. This went through
 * two wrong shapes first: a separate reference section (you had to scroll
 * between a key and its own explanation, and a bank of lookalike buttons is
 * how the wrong credential gets rotated), then a collapsible info block nested
 * inside an always-open card (two levels of disclosure to reach one fact).
 * Now the header IS the control: closed, the page is a seven-line index of
 * what exists; open, you get everything about that one key — what it is, how it
 * rotates, its current state, and its button — with no
 * second thing to expand.
 *
 * Native <details> means collapsing needs no JS and survives this script
 * failing, and the button stays inside the card that explains it.
 */
function renderKey(key) {
  const card = document.createElement('details');
  card.className = 'key-card';

  const sum = document.createElement('summary');
  const h = document.createElement('h3');
  h.textContent = key.label;
  sum.append(h);
  sum.append(el('span', 'key-tag', key.mode === 'self-service'
    ? 'rotate here'
    : key.mode === 'paired' ? 'rotate by hand' : 'rotate by hand — console'));
  card.append(sum);

  // Always visible once the card is open — no second disclosure to click.
  const facts = el('ul', 'key-facts');
  facts.append(factRow('What it is', key.body));
  facts.append(factRow('Lives at', key.livesAt));
  facts.append(factRow('If it leaks', key.blast));
  // The button is the whole procedure for a self-service key.
  if (key.mode !== 'self-service') facts.append(factRow('Rotate', key.rotateHow || 'not recorded'));
  // PER-KEY, not one shared accordion. The shared one could only describe the
  // shelf server concretely and left the other two as an exercise, and generic
  // instructions for a specific credential are how a key lands in the wrong file.
  if (key.installHow) facts.append(factRow('Install it', key.installHow, false, true));
  card.append(facts);

  if (key.manualFix) card.append(el('pre', 'cmd', key.manualFix));

  if (key.corrupt) {
    // Must never read as "no key yet" — that would look like a fresh install.
    const bad = el('p', 'key-status', 'Record unreadable. Tell Skylar.');
    bad.dataset.tone = 'err';
    card.append(bad);
    return card;
  }

  if (key.mode === 'self-service') renderSelfService(card, key);
  return card;
}

async function loadKeys() {
  setPageStatus('Loading…', '');
  const r = await authedFetch(KEYS_URL);
  if (r.authLapsed) { setPageStatus('Signed out. Sign in again.', 'err'); return; }
  if (r.networkError) { setPageStatus('Could not connect. Try again shortly.', 'err'); return; }
  if (r.res.status === 401 || r.res.status === 403) {
    setPageStatus('Needs the devops role. Ask Skylar.', 'err');
    return;
  }
  if (!r.res.ok) { setPageStatus('No answer. Try again shortly.', 'err'); return; }

  let data;
  try { data = await r.res.json(); } catch { setPageStatus('Unreadable answer.', 'err'); return; }
  if (!data || !Array.isArray(data.keys)) { setPageStatus('No keys.', 'err'); return; }

  // Every key, in registry order (blast radius smallest first), each carrying
  // its own collapsed info and — where there is one — its own button.
  mount.textContent = '';
  for (const key of data.keys) mount.append(renderKey(key));
  setPageStatus('', '');
}

mountGate({
  sections: [section],
  onAllowed: loadKeys,
  onDenied: () => {
    // The gate closing must take any minted credential off the screen with it.
    clearAllOnce();
    mount.textContent = '';
    setPageStatus('', '');
  },
});
