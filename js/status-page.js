/* ============================================================
   Exile Cheats — the Status page.
     • Exile RR's row, the numbers at the top and the 30-day history,
       from the site/status record (js/status.js) and the incidents
       the team posts (the update log).
     • If either can't be read, the page says so instead of waiting
       forever. Firebase is loaded with import(), so even a blocked
       SDK ends in that message rather than in a page of placeholders.
   The history only shows what is known: days since the product went
   Undetected, days with a posted incident, and the days of the current
   status. Anything older is grey ("no data"), never green by default.
   ============================================================ */
const $ = (id) => document.getElementById(id);
const DAY = 86400000;
const HISTORY_DAYS = 30;
const GIVE_UP_MS = 10000;
const SEVERITY = {
  resolved: { label: 'Resolved', cls: 'undetected' },
  partial: { label: 'Partial', cls: 'updating' },
  major: { label: 'Major', cls: 'detected' }
};

const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const validTime = (v) => { const t = v ? new Date(v).getTime() : NaN; return Number.isNaN(t) ? null : t; };
const dayLabel = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

let status = null;
let incidents = null;   // null: not loaded (yet); []: loaded, none posted

/* ---- The 30-day history ---- */
export function historyDays(current, posted, now = Date.now()) {
  const today = startOfDay(now);
  const since = current ? validTime(current.undetectedSince) : null;
  const changed = current ? validTime(current.statusSince || current.updatedAt) : null;
  const byDay = new Map();
  for (const i of posted || []) {
    const t = validTime(i.date);
    if (t == null) continue;
    const day = startOfDay(t);
    const rank = { major: 3, partial: 2 }[i.severity] || 0;
    if (rank > (byDay.get(day) || 0)) byDay.set(day, rank);
  }
  const out = [];
  for (let n = HISTORY_DAYS - 1; n >= 0; n--) {
    const day = today - n * DAY;
    let state = 'none';
    if (current && current.cheatStatus === 'undetected' && since != null && day >= startOfDay(since)) state = 'undetected';
    if (current && current.cheatStatus !== 'undetected' && changed != null && day >= startOfDay(changed)) state = current.cheatStatus;
    const rank = byDay.get(day);
    if (rank === 3) state = 'detected';
    else if (rank === 2 && state !== 'detected') state = 'updating';
    out.push({ day, state });
  }
  return out;
}

const STATE_TEXT = { undetected: 'Undetected', updating: 'Updating or partial outage', detected: 'Detected or major outage', none: 'No data' };

function drawHistory() {
  const box = $('rrHistory');
  if (!box || !status) return;
  const days = historyDays(status, incidents || []);
  box.replaceChildren(...days.map(d => {
    const bar = el('i', 'st-day st-day--' + d.state);
    bar.title = `${dayLabel(d.day)}: ${STATE_TEXT[d.state]}`;
    return bar;
  }));
  const good = days.filter(d => d.state === 'undetected').length;
  box.setAttribute('aria-label', `Last 30 days: ${good} days undetected`);
}

/* ---- Exile RR and the numbers at the top ---- */
function showStatus(current, meta) {
  if (!meta) return showError();
  status = current;
  $('statusError').hidden = true;

  $('rrBadge').className = 'status-badge ' + meta.cls;
  $('rrBadgeText').textContent = meta.label;
  $('rrBadge').hidden = false;
  $('rrBadgeWait').hidden = true;
  $('rrVersion').textContent = current.gameVersion || '—';

  const since = validTime(current.undetectedSince);
  const days = current.cheatStatus === 'undetected' && since != null && since <= Date.now()
    ? Math.floor((Date.now() - since) / DAY) : null;
  const daysBox = $('rrDays');
  daysBox.replaceChildren();
  if (days == null) {
    daysBox.textContent = '—';
    daysBox.className = 'is-muted';
  } else {
    daysBox.className = 'st-days';
    daysBox.append(el('strong', null, String(days)), document.createTextNode(days === 1 ? ' day' : ' days'));
  }

  $('sumUndetected').textContent = current.cheatStatus === 'undetected' ? '1' : '0';
  $('sumIssues').textContent = current.cheatStatus === 'undetected' ? '0' : '1';
  $('sumIssues').className = current.cheatStatus === 'undetected' ? '' : (current.cheatStatus === 'detected' ? 'is-red' : 'is-yellow');
  const updated = validTime(current.updatedAt);
  $('sumUpdated').textContent = updated ? new Date(updated).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  drawHistory();
}

function showError() {
  if (status) return;   // a later hiccup doesn't hide a status that was already shown
  $('statusError').hidden = false;
  $('rrBadge').hidden = true;
  $('rrBadgeWait').hidden = true;
  for (const id of ['rrVersion', 'rrDays', 'sumUndetected', 'sumIssues', 'sumUpdated']) $(id).textContent = '—';
  $('sumUndetected').className = '';
  $('rrHistory').replaceChildren(el('span', 'st-history-none', 'Unavailable'));
  const ends = $('rrHistory').nextElementSibling;
  if (ends) ends.hidden = true;
}

$('statusRetry').addEventListener('click', () => location.reload());

/* ---- Update log ---- */
function showLog(list) {
  const log = $('statusLog');
  if (!list.length) {
    log.replaceChildren(el('p', 'log-empty', 'No updates posted yet.'));
    return;
  }
  log.replaceChildren(...list.map(i => {
    const sev = SEVERITY[i.severity] || SEVERITY.resolved;
    const t = validTime(i.date);
    const item = el('article', 'st-log-item');
    const time = el('time', 'st-log-date', t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
    if (t) time.dateTime = new Date(t).toISOString();
    const badge = el('span', 'status-badge ' + sev.cls);
    badge.append(el('span', 'dot'), document.createTextNode(sev.label));
    const body = el('div', 'st-log-body');
    body.append(el('h3', null, i.title || 'Update'));
    if (i.desc) body.append(el('p', null, i.desc));
    item.append(time, badge, body);
    return item;
  }));
}

/* ---- Load ---- */
const giveUp = setTimeout(showError, GIVE_UP_MS);

import('./status.js').then(({ watchStatus }) => {
  watchStatus((current, meta) => { clearTimeout(giveUp); showStatus(current, meta); },
    () => { clearTimeout(giveUp); showError(); });
}).catch(() => { clearTimeout(giveUp); showError(); });

import('./firebase.js').then(({ db, collection, getDocs, query, orderBy }) =>
  getDocs(query(collection(db, 'incidents'), orderBy('date', 'desc')))
).then(snap => {
  incidents = snap.docs.map(d => d.data());
  showLog(incidents);
  drawHistory();
}).catch(() => {
  incidents = [];
  $('statusLog').replaceChildren(el('p', 'log-empty', 'The update log couldn’t be loaded. Refresh the page to try again.'));
  drawHistory();
});
