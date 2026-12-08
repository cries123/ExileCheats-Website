/* ============================================================
   Exile Cheats — the customer dashboard (dashboard.html).
   Needs a signed-in account with a confirmed email. Everything on
   it comes from the site's server (`/api/me`) and the product
   catalog: keys, HWID resets, downloads, setup steps and orders.
   The menu on the left switches between its parts; the address
   keeps which one is open (dashboard.html#keys, #orders, …).
   ============================================================ */
import { isPreview, watchSession, signOutUser } from './forum-data.js';
import { api } from './api.js';
import { loadCatalog, money, planLabel } from './catalog.js';
import { watchStatus, formatUpdated } from './status.js';

const $ = (id) => document.getElementById(id);

// ---- Small helpers ----
const esc = (s) => s == null ? '' : String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const errorText = (e) => (e && e.message) || 'Something went wrong. Try again.';
const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);

const dayDate = (iso) => new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
const fullDate = (iso) => new Date(iso).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function timeLeft(iso) {
  const ms = new Date(iso).getTime() - Date.now();
  if (!(ms > 0)) return '';
  const mins = Math.max(1, Math.floor(ms / 60000));
  if (mins < 60) return count(mins, 'minute', 'minutes');
  const hours = Math.floor(mins / 60);
  if (hours < 48) return count(hours, 'hour', 'hours');
  return count(Math.floor(hours / 24), 'day', 'days');
}

function fileSize(bytes) {
  let value = Number(bytes);
  if (!(value > 0)) return '';
  const units = ['bytes', 'KB', 'MB', 'GB'];
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return (unit === 0 ? String(value) : value.toFixed(value < 10 ? 1 : 0)) + ' ' + units[unit];
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    // No clipboard permission (or an older browser): copy through a temporary text box instead.
    const box = document.createElement('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
    document.body.appendChild(box);
    box.select();
    const done = document.execCommand('copy');
    box.remove();
    return done;
  }
}

// A value in a box with its own Copy button: license keys and setup commands.
const copyButton = (text, what) =>
  `<button type="button" class="tool-btn" data-copy="${esc(text)}" aria-label="Copy ${esc(what)}">Copy</button>`;
const keyBox = (key) => `<div class="key-box"><code>${esc(key)}</code>${copyButton(key, 'license key')}</div>`;
const note = (n) => n ? `<p class="${n.isError ? 'form-error' : 'form-note'}" role="${n.isError ? 'alert' : 'status'}">${esc(n.text)}</p>` : '';

// ---- State ----
let loadedFor = null;          // uid whose data is on the page
let catalog = {};
let data = null;               // { keys, orders, downloads } as /api/me answered
const keyNotes = new Map();    // license key -> { text, isError } shown on its card
const downloadNotes = new Map(); // productId -> { text, isError }
let confirmingKey = null;      // the key whose "Reset HWID?" question is open
let busyKey = null;            // the key being reset right now
let busyDownload = null;       // productId whose download is being prepared

const productName = (id) => (catalog[id] ? catalog[id].name : id);
const ownedProducts = () => [...new Set(data.keys.map(k => k.productId))];

// ---- Which part of the page is showing ----
function showGate(id) {
  ['gateLoading', 'gateSignedOut', 'gateNoName', 'gateUnverified'].forEach(g => { $(g).hidden = g !== id; });
  $('gate').hidden = false;
  $('dash').hidden = true;
}

function showStage(stage) {
  $('gate').hidden = true;
  $('dash').hidden = false;
  $('dashLoading').hidden = stage !== 'loading';
  $('dashFailed').hidden = stage !== 'failed';
  $('dashBody').hidden = stage !== 'ready';
}

// ---- Loading the account ----
async function loadAccount() {
  const uid = loadedFor;
  showStage('loading');
  try {
    const [products, me] = await Promise.all([loadCatalog(), api('me')]);
    if (loadedFor !== uid) return;   // signed out, or someone else signed in, while this was loading
    catalog = products;
    data = { keys: me.keys, orders: me.orders, downloads: me.downloads };
    renderAll();
    showStage('ready');
  } catch (err) {
    if (loadedFor !== uid) return;
    const notOpen = err && err.code === 'not-configured';
    $('dashFailedTitle').textContent = notOpen ? 'Nothing to show yet.' : 'Your account couldn’t be loaded.';
    $('dashFailedText').textContent = notOpen
      ? 'Your keys and orders will show here once the store is switched on.'
      : errorText(err);
    $('dashRetry').hidden = notOpen;
    showStage('failed');
  }
}

$('dashRetry').addEventListener('click', loadAccount);

function forgetAccount() {
  loadedFor = null;
  data = null;
  keyNotes.clear();
  downloadNotes.clear();
  confirmingKey = null;
  busyKey = null;
  busyDownload = null;
  stopWatchingStatus();
}

function renderAll() {
  renderOverview();
  renderKeys();
  renderDownloads();
  renderGuide();
  renderOrders();
  renderStatus();
}

// ---- The parts of the dashboard: one shows at a time ----
const TABS = ['overview', 'keys', 'downloads', 'setup', 'orders'];
let openTab = null;

function showTab(wanted) {
  // An address that names no part (a preview download link, a typo) leaves the open part alone.
  const tab = TABS.includes(wanted) ? wanted : (openTab || 'overview');
  openTab = tab;
  TABS.forEach(t => { $(t).hidden = t !== tab; });
  document.querySelectorAll('[data-tab]').forEach(link => {
    if (link.dataset.tab === tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

window.addEventListener('hashchange', () => {
  const wanted = window.location.hash.slice(1);
  if (!TABS.includes(wanted)) return;
  showTab(wanted);
  window.scrollTo(0, 0);
});
showTab(window.location.hash.slice(1));

// ---- Overview: where each product stands, and the way to everything else ----
const KEY_ORDER = { active: 0, unused: 1, unknown: 2, expired: 3, banned: 4 };

// The key that matters most for a product: one that is running, then one not started yet.
function leadKey(productId) {
  return data.keys
    .filter(k => k.productId === productId)
    .sort((a, b) => {
      const byState = (KEY_ORDER[a.state] ?? 2) - (KEY_ORDER[b.state] ?? 2);
      if (byState) return byState;
      return new Date(b.expiresAt || 0).getTime() - new Date(a.expiresAt || 0).getTime();
    })[0];
}

/* Changes the Exile team made to a key (staffChanges, newest first), one short line each. The
   server never sends the reason, only what changed. */
const STAFF_CHANGE = {
  'time-added': (c) => `${amountText(c) || 'Time'} added by the Exile team`,
  'time-removed': (c) => `${amountText(c) || 'Time'} removed by the Exile team`,
  'hwid-reset': () => 'PC lock reset by the Exile team',
  banned: () => 'Banned by the Exile team',
  unbanned: () => 'Unbanned by the Exile team'
};
function amountText(c) {
  const n = Number(c.amount);
  if (!c.amount || !Number.isFinite(n) || (c.unit !== 'days' && c.unit !== 'hours')) return '';
  const one = c.unit === 'hours' ? 'hour' : 'day';
  return n + ' ' + (n === 1 ? one : one + 's');
}
function staffChangeLines(k, max) {
  const list = (Array.isArray(k.staffChanges) ? k.staffChanges : [])
    .filter(c => c && STAFF_CHANGE[c.kind] && !Number.isNaN(new Date(c.at).getTime()))
    .slice(0, max);
  if (!list.length) return '';
  return `<ul class="key-staff" aria-label="Changes by the Exile team">${list
    .map(c => `<li>${esc(STAFF_CHANGE[c.kind](c))}<span aria-hidden="true"> · </span>${esc(dayDate(c.at))}</li>`)
    .join('')}</ul>`;
}

/* The two ways to reach the team, worded the same everywhere on the dashboard. */
const HELP_LINKS = 'post in the forum’s <a href="forum-section.html?s=support" class="text-link">Support section</a> or email <a href="mailto:support@exilecheats.net" class="text-link">support@exilecheats.net</a>.';
const helpNote = (state) => (state.help ? ` If you think that’s a mistake, ${HELP_LINKS}` : '');

function accessRow(productId) {
  const k = leadKey(productId);
  const state = keyState(k);
  const others = data.keys.filter(x => x.productId === productId).length - 1;
  const download = data.downloads.find(d => d.productId === productId && d.allowed);
  let detail = state.detail;
  if (k.state === 'active' && k.expiresAt) {
    const left = timeLeft(k.expiresAt);
    detail = left ? `${left} left. Ends ${fullDate(k.expiresAt)}.` : state.detail;
  }
  return `
    <li class="ov-row">
      <div class="ov-row-main">
        <div class="ov-row-head">
          <h3>${esc(productName(productId))}</h3>
          <span class="status-badge ${state.cls}"><span class="dot"></span>${esc(state.label)}</span>
        </div>
        ${detail ? `<p>${esc(detail)}${state.renew ? ' <a href="products.html" class="text-link">Buy more time</a>' : ''}${helpNote(state)}</p>` : ''}
        ${staffChangeLines(k, 1)}
        ${others > 0 ? `<p class="ov-more">${count(others, 'other key', 'other keys')} for this product under Licenses.</p>` : ''}
      </div>
      <div class="ov-row-actions">
        <a href="#keys" class="btn btn-ghost btn-sm">Show key</a>
        ${download ? '<a href="#downloads" class="btn btn-primary btn-sm">Download</a>' : ''}
      </div>
    </li>`;
}

function renderOverview() {
  const keys = data.keys;
  const running = keys.filter(k => k.state === 'active').length;
  const fresh = keys.filter(k => k.state === 'unused').length;
  const products = ownedProducts();

  $('navKeys').textContent = String(keys.length);
  $('navKeys').hidden = !keys.length;
  $('navOrders').textContent = String(data.orders.length);
  $('navOrders').hidden = !data.orders.length;

  if (!keys.length) {
    $('overviewLead').textContent = 'There are no keys on this account yet.';
    $('overviewBody').innerHTML = `
      <div class="ov-start glass-card">
        <h2>Get started</h2>
        <p>Buy a key and it shows up here straight away, with the download and the setup guide. Already have a key from a reseller? Link it to this account.</p>
        <div class="ov-row-actions">
          <a href="products.html" class="btn btn-primary btn-sm">Buy now</a>
          <a href="#keys" class="btn btn-ghost btn-sm">Link a key</a>
        </div>
      </div>`;
    return;
  }

  const parts = [];
  if (running) parts.push(count(running, 'key is', 'keys are') + ' running');
  if (fresh) parts.push(count(fresh, 'key hasn’t', 'keys haven’t') + ' been started yet');
  $('overviewLead').textContent = parts.length ? parts.join(', ') + '.' : 'No key is running right now.';

  const newest = data.downloads.find(d => d.allowed);
  const lastOrder = data.orders[0];
  const tiles = [
    ['#keys', 'Licenses', count(keys.length, 'key', 'keys'), running ? running + ' running' : 'None running'],
    ['#downloads', 'Latest build', newest ? productName(newest.productId) + (newest.version ? ' ' + newest.version : '') : 'Nothing yet',
      newest && newest.updatedAt ? 'Updated ' + dayDate(newest.updatedAt) : 'Needs an active key'],
    ['#orders', 'Order history', count(data.orders.length, 'order', 'orders'),
      lastOrder && lastOrder.createdAt ? 'Last on ' + dayDate(lastOrder.createdAt) : 'Nothing bought here yet']
  ];

  $('overviewBody').innerHTML = `
    <div class="ov-tiles">
      ${tiles.map(([href, label, value, sub]) => `
        <a href="${href}" class="ov-tile glass-card">
          <span>${esc(label)}</span>
          <strong>${esc(value)}</strong>
          <small>${esc(sub)}</small>
        </a>`).join('')}
    </div>
    <div class="ov-access">
      <h2>Your access</h2>
      <ul class="ov-list glass-card">${products.map(accessRow).join('')}</ul>
    </div>
    <div class="ov-links">
      <a href="#setup" class="ov-link glass-card"><strong>Setup guide</strong><span>The steps for your product, in order.</span></a>
      <a href="status.html" class="ov-link glass-card"><strong>Status page</strong><span>Check it before every session.</span></a>
      <a href="forum-section.html?s=support" class="ov-link glass-card"><strong>Support</strong><span>Ask in the forum’s Support section.</span></a>
    </div>`;
}

// ---- Your keys ----
function keyState(k) {
  if (k.state === 'unused') {
    return { cls: 'idle', label: 'Not started yet', detail: 'Its time starts the first time you use it in the loader.' };
  }
  if (k.state === 'active') {
    const left = k.expiresAt ? timeLeft(k.expiresAt) : '';
    const detail = k.expiresAt ? `Expires ${fullDate(k.expiresAt)}${left ? ` (${left} left)` : ''}` : '';
    return { cls: 'active', label: 'Active', detail };
  }
  if (k.state === 'expired') {
    return { cls: 'expired', label: 'Expired', detail: k.expiresAt ? `Ended ${dayDate(k.expiresAt)}.` : '', renew: true };
  }
  if (k.state === 'banned') {
    return {
      cls: 'expired', label: 'Banned',
      detail: 'This key has been banned and can’t be used.', help: true
    };
  }
  return { cls: 'idle', label: 'Status unavailable right now', detail: 'This key’s status couldn’t be read. Reload the page in a few minutes.' };
}

function hwidRow(k, index) {
  if (k.state === 'banned') return '';
  const busy = busyKey === k.key;

  if (confirmingKey === k.key && !busy) {
    return `
      <div class="key-confirm" role="group" aria-label="Confirm HWID reset">
        <p>This unlinks the key from your current PC. You get one reset every 30 days.</p>
        <div class="key-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="reset-go" data-index="${index}">Reset HWID</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="reset-cancel" data-index="${index}">Cancel</button>
        </div>
      </div>`;
  }

  const waitUntil = k.nextResetAt && new Date(k.nextResetAt).getTime() > Date.now() ? k.nextResetAt : null;
  let hint;
  if (waitUntil) hint = `Next reset available ${dayDate(waitUntil)}`;
  else if (k.state === 'unknown') hint = 'HWID reset is back once this key’s status can be read again.';
  else if (!k.hwidBound) hint = 'Not linked to a PC yet. It links the first time you start the loader.';
  else hint = 'Moving to another PC? Reset the HWID, then start the loader there.';
  const canReset = k.hwidBound && !waitUntil && !busy;

  return `
    <div class="key-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-action="reset-ask" data-index="${index}"${canReset ? '' : ' disabled'}>${busy ? 'Resetting…' : 'Reset HWID'}</button>
      <span class="key-hint">${esc(hint)}</span>
    </div>`;
}

function keyCard(k, index) {
  const state = keyState(k);
  const meta = [
    k.planDays ? planLabel(k.planDays) : 'Length unknown',
    k.source === 'purchase' ? 'Bought here' : 'Linked',
    k.linkedAt ? 'Added ' + dayDate(k.linkedAt) : ''
  ].filter(Boolean);

  return `
    <article class="key-card glass-card">
      <header class="key-head">
        <div>
          <h3>${esc(productName(k.productId))}</h3>
          <p class="key-meta">${meta.map(esc).join('<span aria-hidden="true"> · </span>')}</p>
        </div>
        <span class="status-badge ${state.cls}"><span class="dot"></span>${esc(state.label)}</span>
      </header>
      ${keyBox(k.key)}
      ${state.detail ? `<p class="key-detail">${esc(state.detail)}${state.renew ? ' <a href="products.html" class="text-link">Buy more time</a>' : ''}${helpNote(state)}</p>` : ''}
      ${staffChangeLines(k, 3)}
      ${hwidRow(k, index)}
      ${note(keyNotes.get(k.key))}
    </article>`;
}

function renderKeys() {
  $('keyList').innerHTML = data.keys.length
    ? data.keys.map(keyCard).join('')
    : `<div class="forum-empty"><strong>No keys yet.</strong>Keys you buy here show up automatically. <a href="products.html" class="text-link">Buy now</a>, or link a key you already have below.</div>`;
}

// Put a key the server just answered with in place of the copy on the page (or add it on top).
function storeKey(key) {
  const at = data.keys.findIndex(k => k.key === key.key);
  if (at >= 0) data.keys[at] = key;
  else data.keys.unshift(key);
}

async function resetHwid(k) {
  const uid = loadedFor;
  confirmingKey = null;
  busyKey = k.key;
  keyNotes.delete(k.key);
  renderKeys();
  let result;
  try {
    const answer = await api('hwid-reset', { key: k.key });
    result = { key: answer.key, note: { text: 'HWID reset. Start the loader on your new PC to link it.', isError: false } };
  } catch (err) {
    result = { key: null, note: { text: errorText(err), isError: true } };
  }
  if (loadedFor !== uid) return;   // signed out while it was running
  if (result.key) storeKey(result.key);
  keyNotes.set(k.key, result.note);
  busyKey = null;
  renderKeys();
  renderOverview();
}

$('keyList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const k = data.keys[Number(btn.dataset.index)];
  if (!k) return;
  const again = (action) => {
    const target = $('keyList').querySelector(`[data-action="${action}"][data-index="${btn.dataset.index}"]`);
    if (target) target.focus();
  };

  if (btn.dataset.action === 'reset-ask') {
    confirmingKey = k.key;
    keyNotes.delete(k.key);
    renderKeys();
    again('reset-go');
  } else if (btn.dataset.action === 'reset-cancel') {
    confirmingKey = null;
    renderKeys();
    again('reset-ask');
  } else if (btn.dataset.action === 'reset-go') {
    resetHwid(k);
  }
});

// ---- Link a key ----
$('linkForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('linkKey');
  const noteBox = $('linkNote');
  const errorBox = $('linkError');
  const key = input.value.trim();
  noteBox.hidden = true;
  errorBox.hidden = true;
  if (!key) {
    errorBox.textContent = 'Paste the license key first.';
    errorBox.hidden = false;
    input.focus();
    return;
  }

  const uid = loadedFor;
  $('linkBtn').disabled = true;
  try {
    const answer = await api('link-key', { key });
    if (loadedFor !== uid) return;
    storeKey(answer.key);
    input.value = '';
    noteBox.textContent = `Key added. It’s listed above under ${productName(answer.key.productId)}.`;
    noteBox.hidden = false;
    renderAll();
    refreshAfterLink(uid);
  } catch (err) {
    if (loadedFor !== uid) return;
    errorBox.textContent = errorText(err);
    errorBox.hidden = false;
  } finally {
    $('linkBtn').disabled = false;
  }
});

/* A newly linked key can unlock a download, and only the server knows that. The key itself is
   already on the page, so if this second look fails nothing is lost: it is right on the next visit. */
async function refreshAfterLink(uid) {
  let me;
  try {
    me = await api('me');
  } catch (e) {
    return;
  }
  if (loadedFor !== uid) return;
  data = { keys: me.keys, orders: me.orders, downloads: me.downloads };
  renderAll();
}

// ---- Downloads ----
function downloadRow(d, index) {
  const name = productName(d.productId);
  const facts = [
    d.version ? 'Version ' + d.version : '',
    fileSize(d.size),
    d.updatedAt ? 'Updated ' + dayDate(d.updatedAt) : ''
  ].filter(Boolean);
  const busy = busyDownload === d.productId;

  return `
    <li class="dl-row">
      <div class="dl-info">
        <h3>${esc(name)}</h3>
        <p class="dl-file">${esc(d.fileName)}</p>
        <p class="dl-facts">${facts.map(esc).join('<span aria-hidden="true"> · </span>')}</p>
      </div>
      ${d.allowed
        ? `<button type="button" class="btn btn-primary btn-sm" data-download="${index}"${busy ? ' disabled' : ''}>${busy ? 'Preparing…' : 'Download'}</button>`
        : `<p class="dl-locked">You need an active key for ${esc(name)}. <a href="products.html" class="text-link">Buy now</a></p>`}
      ${note(downloadNotes.get(d.productId))}
    </li>`;
}

function renderDownloads() {
  $('downloadList').innerHTML = data.downloads.length
    ? `<ul class="dl-list glass-card">${data.downloads.map(downloadRow).join('')}</ul>`
    : '<div class="forum-empty">No downloads are available yet.</div>';
}

// The server hands out a short-lived https address; preview mode hands out a link to this page itself.
const isDownloadAddress = (url) => /^https:\/\//i.test(String(url)) || (isPreview && String(url).charAt(0) === '#');

$('downloadList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-download]');
  if (!btn || busyDownload) return;
  const d = data.downloads[Number(btn.dataset.download)];
  if (!d) return;

  const uid = loadedFor;
  busyDownload = d.productId;
  downloadNotes.delete(d.productId);
  renderDownloads();
  let result;
  try {
    const answer = await api('download', { productId: d.productId });
    if (!isDownloadAddress(answer.url)) throw new Error('The download link wasn’t valid. Try again.');
    result = { url: answer.url, note: { text: `Your download of ${answer.fileName} is starting.`, isError: false } };
  } catch (err) {
    result = { url: null, note: { text: errorText(err), isError: true } };
  }
  if (loadedFor !== uid) return;
  busyDownload = null;
  downloadNotes.set(d.productId, result.note);
  renderDownloads();
  if (result.url) window.location.href = result.url;
});

// ---- Setup guide: whatever steps the catalog holds for each product they have a key for ----
function guideFor(product) {
  const requirements = product.requirements.length
    ? `<h4>Before you start</h4>
       <ul class="guide-reqs">${product.requirements.map(r => `<li>${esc(r)}</li>`).join('')}</ul>`
    : '';
  const steps = product.setupSteps.length
    ? `<h4>Steps</h4>
       <ol class="guide-steps">${product.setupSteps.map(step => `
         <li>
           <strong>${esc(step.title)}</strong>
           ${step.text ? `<p>${esc(step.text)}</p>` : ''}
           ${step.code ? `<div class="code-block"><pre><code>${esc(step.code)}</code></pre>${copyButton(step.code, 'command')}</div>` : ''}
         </li>`).join('')}
       </ol>`
    : '';
  return `
    <article class="guide dash-panel glass-card">
      <h3>${esc(product.name)}</h3>
      ${requirements || steps
        ? requirements + steps
        : `<p>Setup steps for ${esc(product.name)} haven’t been published yet.</p>`}
    </article>`;
}

function renderGuide() {
  const products = ownedProducts().map(id => catalog[id]).filter(Boolean);
  $('guideList').innerHTML = products.length
    ? products.map(guideFor).join('')
    : '<div class="forum-empty">The setup steps for your product show here once you have a key.</div>';
}

// ---- Order history ----
function orderCard(o) {
  const delivered = o.status === 'delivered';
  const facts = [
    ['Product', productName(o.productId)],
    ['Length', o.planDays ? planLabel(o.planDays) : ''],
    ['Paid', typeof o.price === 'number' ? money(o.price) : ''],
    ['Discount code', o.discountCode || ''],
    ['Date', o.createdAt ? dayDate(o.createdAt) : '']
  ].filter(([, value]) => value);

  return `
    <li class="order-card">
      <div class="order-head">
        <h3>Order ${esc(o.id)}</h3>
        <span class="chip ${delivered ? 'chip--solved' : 'chip--pinned'}">${delivered ? 'Delivered' : 'Pending'}</span>
      </div>
      <dl class="order-facts">
        ${facts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}
      </dl>
      ${o.key
        ? keyBox(o.key)
        : `<p class="order-wait">No key yet. It shows here, and is emailed to you, as soon as the order is delivered. Still waiting after 24 hours? Include the order number and ${HELP_LINKS}</p>`}
    </li>`;
}

function renderOrders() {
  $('orderList').innerHTML = data.orders.length
    ? `<ul class="order-list glass-card">${data.orders.map(orderCard).join('')}</ul>`
    : '<div class="forum-empty"><strong>No orders yet.</strong>Orders you place on this site are listed here. <a href="products.html" class="text-link">Buy now</a></div>';
}

/* ---- Live status of the products they own ----
   `site/status` (js/status.js) describes Exile RR, the one product on sale. Other products
   get a line here once the status page publishes one for them. */
const STATUS_PRODUCT = 'exile-rr';
let watchingStatus = false;
let stopStatus = null;
let liveStatus = null;         // null until it arrives, then { status, meta } or { failed: true }

function stopWatchingStatus() {
  if (stopStatus) stopStatus();
  stopStatus = null;
  watchingStatus = false;
  liveStatus = null;
}

function renderStatus() {
  const box = $('dashStatus');
  if (!ownedProducts().includes(STATUS_PRODUCT)) {
    stopWatchingStatus();
    box.hidden = true;
    return;
  }
  if (!watchingStatus) {
    watchingStatus = true;
    const gotStatus = (answer) => {
      if (!watchingStatus) return;
      liveStatus = answer;
      if (data) renderStatus();
    };
    stopStatus = watchStatus(
      (status, meta) => gotStatus(meta ? { status, meta } : { failed: true }),
      () => gotStatus({ failed: true })
    );
  }
  if (!liveStatus) {             // nothing to say until the status arrives
    box.hidden = true;
    return;
  }

  const name = productName(STATUS_PRODUCT);
  if (liveStatus.failed) {
    box.innerHTML = `<p>The live status of ${esc(name)} can’t be loaded right now. <a href="status.html" class="text-link">Check the status page</a> before you play.</p>`;
    box.classList.remove('is-warning');
    box.hidden = false;
    return;
  }

  const { status, meta } = liveStatus;
  const updated = formatUpdated(status);
  let advice = 'Check it before every session.';
  if (status.cheatStatus === 'detected') advice = 'Don’t play until this shows Undetected again.';
  if (status.cheatStatus === 'updating') advice = 'Wait for Undetected before you play.';
  box.innerHTML = `
    <a href="status.html" class="status-badge ${esc(meta.cls)}"><span class="dot"></span>${esc(meta.label)}</a>
    <p><strong>${esc(name)} status.</strong> ${esc(advice)}${updated ? ` <span class="dash-status-time">Updated ${esc(updated)}.</span>` : ''}</p>`;
  box.classList.toggle('is-warning', status.cheatStatus !== 'undetected');
  box.hidden = false;
}

// ---- Copy buttons (keys and setup commands), anywhere on the page ----
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-copy]');
  if (!btn) return;
  const done = await copyText(btn.dataset.copy);
  btn.textContent = done ? 'Copied' : 'Copy failed';
  setTimeout(() => { btn.textContent = 'Copy'; }, 1600);
});

document.querySelectorAll('[data-sign-out]').forEach(btn => btn.addEventListener('click', () => signOutUser()));

// ---- Start ----
$('previewBanner').hidden = !isPreview;

watchSession((session) => {
  if (!session) {
    forgetAccount();
    showGate('gateSignedOut');
    return;
  }
  if (!session.name || !session.verified) {
    forgetAccount();
    $('gateEmail').textContent = session.email;
    showGate(session.name ? 'gateUnverified' : 'gateNoName');
    return;
  }
  // A shortcut only: admin.html and every admin API check the account themselves.
  $('dashAdminLink').hidden = !session.isStaff;
  $('dashName').textContent = session.name;
  $('dashEmail').textContent = session.email || '';
  $('dashAvatar').textContent = session.name.slice(0, 2).toUpperCase();
  if (loadedFor === session.uid) return;   // the same account again (a refreshed session): keep the page as it is
  forgetAccount();
  loadedFor = session.uid;
  loadAccount();
});
