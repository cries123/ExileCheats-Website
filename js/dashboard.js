/* ============================================================
   Exile Cheats — the dashboard (dashboard.html), for customers and
   staff alike. Needs a signed-in account with a confirmed email.
   "Your account" comes from the site's server (`/api/me`) and the
   product catalog: keys, HWID resets, downloads, setup steps and
   orders. Staff also get the pages their permissions allow
   (js/staff-permissions.js); those are run by js/admin.js and, for
   the owner's Staff page, js/staff-team.js, loaded only for staff.
   The menu on the left switches between the pages; the address
   keeps which one is open (dashboard.html#keys, #customers, …).
   Hiding a page only tidies the menu: the server and the database
   rules check every staff action themselves.
   ============================================================ */
import { isPreview, watchSession, signOutUser, sectionSummary, sendPasswordReset, deleteAccount } from './forum-data.js';
import { createProfile } from './dashboard-profile.js';
import { PERMISSIONS } from './staff-permissions.js';
import { api } from './api.js';
import { loadCatalog, money, planLabel } from './catalog.js';
import { watchStatus, formatUpdated } from './status.js';
import { keyHtml, installKeyReveal } from './key-mask.js';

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
// License keys are hidden until Show (js/key-mask.js); Copy works without showing them.
const keyBox = (key) => `<div class="key-box">${keyHtml(key, esc)}</div>`;
const note = (n) => n ? `<p class="${n.isError ? 'form-error' : 'form-note'}" role="${n.isError ? 'alert' : 'status'}">${esc(n.text)}</p>` : '';

// ---- State ----
let loadedFor = null;          // uid whose data is on the page
let catalog = {};
let data = null;               // { keys, orders, downloads } as /api/me answered
const keyNotes = new Map();    // license key -> { text, isError } shown on its card
const downloadNotes = new Map(); // productId:kind -> { text, isError }
let confirmingKey = null;      // the key whose "Reset HWID?" question is open
let busyKey = null;            // the key being reset right now
let busyDownload = null;       // productId:kind whose download is being prepared

const productName = (id) => (catalog[id] ? catalog[id].name : id);
const ownedProducts = () => [...new Set(data.keys.map(k => k.productId))];

// ---- Which part of the page is showing ----
function showGate(id) {
  ['gateLoading', 'gateSignedOut', 'gateNoName', 'gateUnverified'].forEach(g => { $(g).hidden = g !== id; });
  $('gateWrap').hidden = false;
  $('dash').hidden = true;
}

function showStage(stage) {
  $('gateWrap').hidden = true;
  $('dash').hidden = false;
  $('dashLoading').hidden = stage !== 'loading';
  $('dashFailed').hidden = stage !== 'failed';
  $('dashBody').hidden = stage !== 'ready';
}

// ---- Profile (js/dashboard-profile.js) ----
let session = null;            // the signed-in member, as watchSession gave it
const emptyProfile = () => ({ createdAt: null, discord: null, reviews: [], reviewCount: 0, reviewAverage: 0 });
const profilePage = createProfile({
  $, esc, api, dayDate, count, sendPasswordReset, deleteAccount, isPreview,
  reload: async () => {
    const me = await api('me');
    if (!data) return;
    data.profile = me.profile || emptyProfile();
    renderProfile();
  }
});
function renderProfile() {
  if (!data || !session) return;
  profilePage.render({ session, profile: data.profile, keys: data.keys, orders: data.orders, owned: ownedProducts().length });
}

// ---- Loading the account ----
async function loadAccount() {
  const uid = loadedFor;
  showStage('loading');
  try {
    const [products, me] = await Promise.all([loadCatalog(), api('me')]);
    if (loadedFor !== uid) return;   // signed out, or someone else signed in, while this was loading
    catalog = products;
    data = { keys: me.keys, orders: me.orders, downloads: me.downloads, profile: me.profile || emptyProfile() };
    if (me.staff !== undefined) setAccess(me.staff, { fromServer: true });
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

function setSession(s) { session = s; }
function forgetAccount() {
  profilePage.forget();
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
  renderProfile();
  renderOverview();
  renderKeys();
  renderDownloads();
  renderGuide();
  renderOrders();
  renderStatus();
}

// ---- Who may see what ----
/* The staff pages and the permissions that open them ('owner' = the owner only,
   'staff' = anyone on the staff). */
const STAFF_PAGES = {
  sales: ['sales.view', 'orders.view'],
  customers: ['customers.view'],
  chats: ['chat.answer'],
  'all-orders': ['orders.view'],
  products: ['products.manage'],
  stock: ['stock.manage'],
  codes: ['codes.manage'],
  'site-status': ['status.manage'],
  approvals: 'staff',
  emails: 'owner',
  staff: 'owner'
};
const APPROVE = ['approve.bans', 'approve.accounts', 'approve.keys', 'approve.time'];
let access = { owner: false, roleName: '', permissions: [] };
let accessFor = null;          // uid the access belongs to
let staffTools = null;         // js/admin.js once loaded
let teamTools = null;          // js/staff-team.js once loaded

const can = (permission) => access.owner || access.permissions.includes(permission);
const isStaff = () => access.owner || access.permissions.length > 0;
function mayOpen(page) {
  const needs = STAFF_PAGES[page];
  if (!needs) return false;
  if (access.owner) return true;
  if (needs === 'staff') return isStaff();
  return needs !== 'owner' && needs.some(can);
}

/* staff: null for a customer, or { owner, roleName?, permissions }. */
function setAccess(staff, { fromServer = false } = {}) {
  const owner = Boolean(staff && staff.owner);
  const permissions = owner ? [...PERMISSIONS]
    : (staff && Array.isArray(staff.permissions) ? staff.permissions.filter(p => PERMISSIONS.includes(p)) : []);
  const roleName = staff && typeof staff.roleName === 'string' ? staff.roleName : (fromServer ? '' : access.roleName);
  access = { owner, roleName, permissions };

  // The role pill next to the logo
  const pill = owner ? 'Owner' : (permissions.length ? (roleName || 'Staff') : '');
  const pillTitle = owner ? 'You own the site' : (pill ? `Staff: ${pill}` : '');
  ['rolePill', 'rolePillMobile'].forEach(id => { $(id).textContent = pill; $(id).title = pillTitle; $(id).hidden = !pill; });

  // Menu: a staff page shows only when this account may open it; a group only when it has one
  document.querySelectorAll('.sidebar-nav-item[data-route]').forEach(link => {
    if (STAFF_PAGES[link.dataset.route]) link.hidden = !mayOpen(link.dataset.route);
  });
  document.querySelectorAll('[data-nav-group]').forEach(group => {
    group.hidden = ![...group.querySelectorAll('[data-route]')].some(link => !link.hidden);
  });
  // Buttons and cards inside the staff pages that need one permission more
  document.querySelectorAll('[data-needs]').forEach(el => { el.hidden = !can(el.dataset.needs); });

  // Staff answer chats on their own page: no chat button for them. Their own account folds away.
  document.body.toggleAttribute('data-staff', isStaff());
  if (isStaff() && !menuFoldSaved()) setGroupOpen('account', false, { remember: false });
  updateNavFade();

  if (isStaff()) startStaff();
  if (fromServer && isStaff() && (access.owner || APPROVE.some(can))) countApprovals();
  // Once the server has said what this account may do, an address for a staff page it
  // can't open is put right, so the address bar matches the page shown (the overview).
  const asked = window.location.hash.slice(1);
  if (fromServer && STAFF_PAGES[asked] && !mayOpen(asked)) {
    history.replaceState(null, '', window.location.pathname + window.location.search + '#overview');
  }
  showPage(window.location.hash.slice(1), { quiet: true });
}

async function startStaff() {
  if (!staffTools) {
    staffTools = import('./admin.js').then(async (mod) => {
      await mod.startStaffTools({ can, email: currentEmail });
      return mod;
    }).catch((e) => {
      console.error('[dashboard] the staff tools could not start:', e);
      staffTools = null;
      return null;
    });
  }
  if (access.owner && !teamTools) {
    teamTools = import('./staff-team.js').then(async (mod) => {
      await mod.startTeam();
      return mod;
    }).catch((e) => {
      console.error('[dashboard] the Staff page could not start:', e);
      teamTools = null;
      return null;
    });
  }
}

// ---- Menu groups fold open and closed; the choice is kept in this browser ----
const FOLD_KEY = 'exile:navFold';
const readFold = () => { try { return JSON.parse(localStorage.getItem(FOLD_KEY)) || {}; } catch { return {}; } };
const menuFoldSaved = () => Object.prototype.hasOwnProperty.call(readFold(), 'account');
function setGroupOpen(id, open, { remember = true } = {}) {
  const group = document.querySelector(`.nav-group[data-group="${id}"]`);
  if (!group) return;
  group.classList.toggle('is-folded', !open);
  const btn = group.querySelector('[data-group-toggle]');
  btn.setAttribute('aria-expanded', String(open));
  const sub = btn.querySelector('.nav-group-sub');
  if (sub) sub.hidden = open || !sub.textContent;
  if (remember) {
    const fold = readFold();
    fold[id] = !open;
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(fold)); } catch { /* storage blocked: it just isn't remembered */ }
  }
  updateNavFade();
}
document.querySelectorAll('[data-group-toggle]').forEach(btn => btn.addEventListener('click', () => {
  setGroupOpen(btn.dataset.groupToggle, btn.getAttribute('aria-expanded') !== 'true');
}));

// "more below" while the menu has links under the fold
const navList = document.querySelector('#appSidebar .sidebar-nav');
function updateNavFade() {
  if (!navList) return;
  $('navFade').hidden = navList.scrollHeight - navList.clientHeight - navList.scrollTop <= 4;
}
navList?.addEventListener('scroll', updateNavFade, { passive: true });
window.addEventListener('resize', updateNavFade);
Object.entries(readFold()).forEach(([id, folded]) => setGroupOpen(id, !folded, { remember: false }));

// The live dot next to Status in the menu
watchStatus((status, meta) => {
  const dot = $('navStatusDot');
  if (!meta) { dot.hidden = true; return; }
  dot.className = 'nav-live-dot ' + meta.cls;
  dot.title = 'Exile RR: ' + meta.label;
  dot.hidden = false;
}, () => { $('navStatusDot').hidden = true; });

// ---- The pages of the dashboard: one shows at a time ----
const CUSTOMER_PAGES = ['overview', 'keys', 'downloads', 'setup', 'orders', 'profile'];
let openPage = null;
let currentEmail = '';

const known = (page) => CUSTOMER_PAGES.includes(page) || mayOpen(page);

function showPage(wanted, { quiet = false } = {}) {
  // An address that names no page (a preview download link, a typo) leaves the open page alone;
  // a staff page this account can't open falls back to the overview.
  let page = known(wanted) ? wanted : (openPage && known(openPage) ? openPage : 'overview');
  openPage = page;
  const customer = CUSTOMER_PAGES.includes(page);
  $('customerArea').hidden = !customer;
  CUSTOMER_PAGES.forEach(t => { $(t).hidden = t !== page; });
  document.querySelectorAll('[data-page-route]').forEach(p => p.classList.toggle('active', p.dataset.pageRoute === page));
  document.querySelectorAll('.sidebar-nav-item[data-route]').forEach(link => {
    const here = link.dataset.route === page;
    link.classList.toggle('active', here);
    if (here) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (page === 'chats') openChatsPage();
  if (page === 'customers') openAccountsList();
  if (page === 'approvals') openApprovalsPage();
  if (!quiet) {
    closeMenu();
    window.scrollTo(0, 0);
  }
}

// "All accounts" on the Customers page (js/staff-accounts.js), loaded the first time it opens.
let accountsList = null;
function openAccountsList() {
  if (!accountsList) {
    accountsList = import('./staff-accounts.js')
      .catch((e) => { console.error('[dashboard] the accounts list could not start:', e); accountsList = null; return null; });
  }
  accountsList.then(mod => { if (mod) mod.openAccounts(); });
}

// The Approvals page (js/staff-approvals.js), loaded the first time it's needed:
// for the page, or for the menu badge of someone who can approve.
let approvalsPage = null;
function approvals() {
  if (!approvalsPage) {
    approvalsPage = import('./staff-approvals.js')
      .catch((e) => { console.error('[dashboard] the Approvals page could not start:', e); approvalsPage = null; return null; });
  }
  return approvalsPage;
}
function showWaiting(n) {
  $('approvalsBadge').textContent = String(n);
  $('approvalsBadge').hidden = !n;
}
function countApprovals() {
  approvals().then(mod => { if (mod) mod.countWaiting(showWaiting); });
}
function openApprovalsPage() {
  approvals().then(mod => { if (mod) mod.openApprovals(); });
}

// The Live chats page (js/staff-chats.js), loaded the first time it opens.
let chatsPage = null;
function openChatsPage() {
  if (!chatsPage) {
    chatsPage = import('./staff-chats.js').then(mod => { mod.startChats(); return mod; })
      .catch((e) => { console.error('[dashboard] the Live chats page could not start:', e); chatsPage = null; return null; });
  }
  chatsPage.then(mod => { if (mod) mod.openChats(); });
}

window.addEventListener('hashchange', () => {
  const wanted = window.location.hash.slice(1);
  if (!known(wanted)) return;
  showPage(wanted);
});
showPage(window.location.hash.slice(1), { quiet: true });

// ---- The menu on phones: slides in over the page ----
function closeMenu() {
  $('appSidebar').classList.remove('open');
  $('mobileMenuBtn').setAttribute('aria-expanded', 'false');
}
$('mobileMenuBtn').addEventListener('click', () => {
  const open = $('appSidebar').classList.toggle('open');
  $('mobileMenuBtn').setAttribute('aria-expanded', String(open));
});
$('sidebarBackdrop').addEventListener('click', closeMenu);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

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

/* ---- Games: art for each product, and the game picker ---- */
const PRODUCT_ART = { 'exile-rr': 'assets/thumb-robrun.jpg', 'exile-fn': 'assets/thumb-fortnite.jpg', 'exile-apex': 'assets/thumb-apex.jpg' };
const gameName = (id) => (catalog[id] && catalog[id].game) || '';
const gameHead = (id, sub = '') => `
  <div class="game-head">
    ${PRODUCT_ART[id] ? `<img src="${PRODUCT_ART[id]}" alt="" width="34" height="34" loading="lazy">` : '<span class="game-head-blank" aria-hidden="true"></span>'}
    <div><h3>${esc(productName(id))}</h3><p>${esc([gameName(id), sub].filter(Boolean).join(' · '))}</p></div>
  </div>`;
let gameFilter = null;   // a product id, or null for every game
const shownProducts = () => ownedProducts().filter(id => !gameFilter || id === gameFilter);
function gamePicker() {
  const owned = ownedProducts();
  if (owned.length < 2) { gameFilter = null; return ''; }
  const chip = (id, label) => `<button type="button" class="game-chip${gameFilter === id ? ' is-on' : ''}" data-game="${id || ''}" aria-pressed="${gameFilter === id}">${id && PRODUCT_ART[id] ? `<img src="${PRODUCT_ART[id]}" alt="" width="20" height="20">` : ''}${esc(label)}</button>`;
  return `<div class="game-picker" role="group" aria-label="Show one game">${chip(null, 'All games')}${owned.map(id => chip(id, productName(id))).join('')}</div>`;
}
document.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-game]');
  if (!chip) return;
  gameFilter = chip.dataset.game || null;
  renderAll();
});
const ICON = {
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 21 2"/><path d="m16 7 3 3"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  order: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  help: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/>'
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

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
      ${PRODUCT_ART[productId] ? `<img class="ov-row-art" src="${PRODUCT_ART[productId]}" alt="" width="96" height="56" loading="lazy">` : ''}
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

  // The menu counts running keys; the rest are still listed on the page.
  const active = keys.filter(k => k.state === 'active').length;
  $('navKeys').textContent = active ? `${active} active` : String(keys.length);
  $('navKeys').title = `${active} active of ${keys.length}`;
  $('navKeys').hidden = !keys.length;
  $('navOrders').textContent = String(data.orders.length);
  $('navOrders').hidden = !data.orders.length;

  if (!keys.length) {
    $('overview').insertBefore($('dashStatus'), $('overviewBody'));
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

  const tileIcons = ['key', 'download', 'order'];
  // The status box lives in the right column; park it outside before redrawing so it isn't lost.
  $('overview').insertBefore($('dashStatus'), $('overviewBody'));
  $('overviewBody').innerHTML = `
    ${gamePicker()}
    <div class="ov-cols">
      <div class="ov-main">
        <div class="ov-tiles">
          ${tiles.map(([href, label, value, sub], i) => `
            <a href="${href}" class="ov-tile glass-card">
              <span class="ov-tile-icon">${icon(tileIcons[i])}</span>
              <span class="ov-tile-text"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(sub)}</small></span>
            </a>`).join('')}
        </div>
        <div class="ov-access">
          <h2>Your access</h2>
          <ul class="ov-list glass-card">${shownProducts().map(accessRow).join('')}</ul>
        </div>
        <div class="ov-links">
          <a href="#setup" class="ov-link glass-card"><span class="ov-link-icon">${icon('book')}</span><span><strong>Setup guide</strong><span>The steps for your product, in order.</span></span><span class="ov-arrow" aria-hidden="true">→</span></a>
          <a href="status.html" class="ov-link glass-card"><span class="ov-link-icon">${icon('pulse')}</span><span><strong>Status page</strong><span>Check it before every session.</span></span><span class="ov-arrow" aria-hidden="true">→</span></a>
          <a href="forum-section.html?s=support" class="ov-link glass-card"><span class="ov-link-icon">${icon('help')}</span><span><strong>Support</strong><span>Forum or live chat.</span></span><span class="ov-arrow" aria-hidden="true">→</span></a>
        </div>
      </div>
      <aside class="ov-side" aria-label="News and status">
        <div id="ovStatusSlot"></div>
        <div class="ov-side-card glass-card" id="ovNews" hidden>
          <h4>Latest news</h4>
          <ul class="ov-news" id="ovNewsList"></ul>
        </div>
        <div class="ov-side-card ov-discord glass-card">
          <h4>Discord</h4>
          <p>Status alerts and quick help from the team.</p>
          <a href="/discord" class="btn btn-discord btn-sm" target="_blank" rel="noopener">Join Discord</a>
        </div>
      </aside>
    </div>`;
  // The status box sits in the right column.
  $('ovStatusSlot').appendChild($('dashStatus'));
  loadNews();
}

/* The forum's News section, newest first: three lines in the right column. */
let newsCache = null;
function loadNews() {
  const paint = (items) => {
    const box = $('ovNews');
    if (!box || !items || !items.length) return;
    $('ovNewsList').innerHTML = items.slice(0, 3).map(t => `
      <li><a href="forum-thread.html?s=news&t=${encodeURIComponent(t.id)}">${esc(t.title)}</a><span>${esc(t.createdAt ? dayDate(t.createdAt) : '')}</span></li>`).join('');
    box.hidden = false;
  };
  if (newsCache) return paint(newsCache);
  sectionSummary('news').then(sum => { newsCache = sum.recent || []; paint(newsCache); }).catch(() => { /* no news box */ });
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

// Running keys first, then ones not started; ended keys fold away under each game.
const KEY_RANK = { active: 0, unused: 1, unknown: 2, banned: 3, expired: 4 };
function renderKeys() {
  if (!data.keys.length) {
    $('keyList').innerHTML = `<div class="forum-empty"><strong>No keys yet.</strong>Keys you buy here show up automatically. <a href="products.html" class="text-link">Buy now</a>, or link a key you already have below.</div>`;
    return;
  }
  const indexed = data.keys.map((k, i) => ({ k, i }));
  const ids = [...new Set(data.keys.map(k => k.productId))].filter(id => !gameFilter || id === gameFilter);
  $('keyList').innerHTML = gamePicker() + ids.map(id => {
    const mine = indexed.filter(x => x.k.productId === id).sort((a, b) => (KEY_RANK[a.k.state] ?? 2) - (KEY_RANK[b.k.state] ?? 2));
    const live = mine.filter(x => x.k.state !== 'expired');
    const ended = mine.filter(x => x.k.state === 'expired');
    const summary = [live.filter(x => x.k.state === 'active').length && `${live.filter(x => x.k.state === 'active').length} active`,
      live.filter(x => x.k.state === 'unused').length && `${live.filter(x => x.k.state === 'unused').length} not started`,
      ended.length && `${ended.length} expired`].filter(Boolean).join(', ');
    return `
      <section class="game-group">
        ${gameHead(id, summary)}
        ${live.map(x => keyCard(x.k, x.i)).join('')}
        ${ended.length ? `
          <details class="key-fold">
            <summary><span>Show ${count(ended.length, 'expired key', 'expired keys')}</span><a href="products.html" class="btn btn-primary btn-sm">Buy more time</a></summary>
            ${ended.map(x => keyCard(x.k, x.i)).join('')}
          </details>` : ''}
      </section>`;
  }).join('');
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
  data = { keys: me.keys, orders: me.orders, downloads: me.downloads, profile: me.profile || emptyProfile() };
  renderAll();
}

// ---- Downloads ----
const downloadId = (d) => `${d.productId}:${d.kind || 'zip'}`;

function downloadRow(d, index, { start = false } = {}) {
  const product = productName(d.productId);
  const loader = d.kind === 'loader';
  const name = loader ? product + ' loader' : product;
  const facts = [
    d.version ? 'Version ' + d.version : '',
    fileSize(d.size),
    d.updatedAt ? 'Updated ' + dayDate(d.updatedAt) : ''
  ].filter(Boolean);
  const busy = busyDownload === downloadId(d);

  return `
    <li class="dl-row">
      <div class="dl-info">
        <h3>${esc(name)}${start && d.kind === 'loader' ? ' <span class="dl-start">Start here</span>' : ''}</h3>
        <p class="dl-file">${esc(d.fileName)}</p>
        <p class="dl-facts">${facts.map(esc).join('<span aria-hidden="true"> · </span>')}</p>
      </div>
      ${d.allowed
        ? `<button type="button" class="btn btn-primary btn-sm" data-download="${index}"${busy ? ' disabled' : ''}>${busy ? 'Preparing…' : (loader ? 'Download loader' : 'Download')}</button>`
        : `<p class="dl-locked">You need an active key for ${esc(product)}. <a href="products.html" class="text-link">Buy now</a></p>`}
      ${note(downloadNotes.get(downloadId(d)))}
    </li>`;
}

// Per game: the loader first, marked "Start here"; any other file under it, with when it's needed.
function renderDownloads() {
  if (!data.downloads.length) {
    $('downloadList').innerHTML = '<div class="forum-empty">No downloads are available yet.</div>';
    return;
  }
  const indexed = data.downloads.map((d, i) => ({ d, i }));
  const ids = [...new Set(data.downloads.map(d => d.productId))].filter(id => !gameFilter || id === gameFilter);
  $('downloadList').innerHTML = gamePicker() + ids.map(id => {
    const mine = indexed.filter(x => x.d.productId === id);
    const main = mine.find(x => x.d.kind === 'loader') || mine[0];
    const rest = mine.filter(x => x !== main);
    return `
      <section class="game-group">
        ${gameHead(id)}
        <ul class="dl-list glass-card dl-main">${downloadRow(main.d, main.i, { start: true })}</ul>
        ${rest.length ? `
          <p class="dl-also">Also available. Only needed if the loader can’t set things up for you:</p>
          <ul class="dl-list glass-card">${rest.map(x => downloadRow(x.d, x.i)).join('')}</ul>` : ''}
      </section>`;
  }).join('');
}

// The server hands out a short-lived https address; preview mode hands out a link to this page itself.
const isDownloadAddress = (url) => /^https:\/\//i.test(String(url)) || (isPreview && String(url).charAt(0) === '#');

$('downloadList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-download]');
  if (!btn || busyDownload) return;
  const d = data.downloads[Number(btn.dataset.download)];
  if (!d) return;

  const uid = loadedFor;
  const id = downloadId(d);
  busyDownload = id;
  downloadNotes.delete(id);
  renderDownloads();
  let result;
  try {
    const answer = await api('download', { productId: d.productId, kind: d.kind || 'zip' });
    if (!isDownloadAddress(answer.url)) throw new Error('The download link wasn’t valid. Try again.');
    result = { url: answer.url, note: { text: `Your download of ${answer.fileName} is starting.`, isError: false } };
  } catch (err) {
    result = { url: null, note: { text: errorText(err), isError: true } };
  }
  if (loadedFor !== uid) return;
  busyDownload = null;
  downloadNotes.set(id, result.note);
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
      ${gameHead(product.id)}
      ${requirements || steps
        ? requirements + steps
        : `<p>Setup steps for ${esc(product.name)} haven’t been published yet.</p>`}
    </article>`;
}

function renderGuide() {
  const products = shownProducts().map(id => catalog[id]).filter(Boolean);
  $('guideList').innerHTML = products.length
    ? gamePicker() + products.map(guideFor).join('')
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

// ---- Hidden keys: Show and Copy, anywhere on the page (the staff pages' keys too) ----
installKeyReveal({ copy: copyText });

// ---- Copy buttons (setup commands), anywhere on the page ----
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-copy]');
  if (!btn) return;
  const done = await copyText(btn.dataset.copy);
  btn.textContent = done ? 'Copied' : 'Copy failed';
  setTimeout(() => { btn.textContent = 'Copy'; }, 1600);
});

document.querySelectorAll('[data-sign-out]').forEach(btn => btn.addEventListener('click', async () => {
  const tools = staffTools ? await staffTools : null;
  if (tools && tools.hasUnsavedWork() && !confirm('You have unsaved product changes or an upload in progress. Sign out anyway?')) return;
  signOutUser();
}));

// ---- Start ----
document.querySelectorAll('[data-preview-banner]').forEach(el => { el.hidden = !isPreview; });

watchSession((session) => {
  // Staff tools hold another account's data once started: a different account starts afresh.
  if (accessFor && (!session || session.uid !== accessFor) && (staffTools || teamTools)) {
    window.location.reload();
    return;
  }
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
  currentEmail = session.email || '';
  accessFor = session.uid;
  setSession(session);
  setAccess(session.owner || (Array.isArray(session.permissions) && session.permissions.length)
    ? { owner: session.owner, permissions: session.permissions }
    : null);
  $('dashName').textContent = session.name;
  $('dashEmail').textContent = session.email || '';
  $('dashAvatar').textContent = session.name.slice(0, 2).toUpperCase();
  if (loadedFor === session.uid) return;   // the same account again (a refreshed session): keep the page as it is
  forgetAccount();
  loadedFor = session.uid;
  loadAccount();
});
