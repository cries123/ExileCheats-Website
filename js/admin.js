/* ============================================================
   Exile Cheats — staff tools, inside the dashboard.

   dashboard.js loads this file for staff only and calls
   startStaffTools() with what the signed-in account may do. Each
   page shows only with its permission (js/staff-permissions.js);
   the Firestore and Storage rules and the server check the same.
   It edits the documents the rest of the site reads:
     catalog/{productId}   products, plans, setup steps, download
     key_stock/{autoId}    license keys waiting to be sold
     discount_codes/{CODE} discount codes
     site/status, incidents  the public status page
   Orders are written by the server only; this panel reads them
   and asks the server (/api/admin-*) to create or re-send one.
   ============================================================ */

import {
  db, app, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  query, orderBy, limit, serverTimestamp, writeBatch, runTransaction, startAfter,
  getStorage, ref as storageRef, uploadBytesResumable, deleteObject
} from './admin-db.js';
import { api as callApi } from './api.js';
import { DEFAULT_CATALOG, money, planLabel } from './catalog.js';
import { keyHtml, maskKey } from './key-mask.js';

// ---- Constants ----
const DAY = 86400000;
const LOW_STOCK = 5;                       // warn when a plan has fewer available keys than this
const MAX_ZIP_BYTES = 300 * 1024 * 1024;   // 300 MB
const BATCH_SIZE = 400;                    // Firestore allows 500 writes per batch
const ORDER_PAGE = 300;
const ORDER_PAGES_MAX = 10;
const STOCK_RENDER_LIMIT = 500;
const CODE_RE = /^[A-Z0-9_-]{3,24}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PRODUCT_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
// Same test the server applies before it will hand a key out (netlify/functions/lib/keys.mjs):
// 10 to 80 printable characters, no spaces, no "/" (the key becomes a document id).
const KEY_RE = /^[\x21-\x2e\x30-\x7e]{10,80}$/;
const validKey = (key) => KEY_RE.test(key) && !/^__.*__$/.test(key);
const LEGACY_PRICES_COLLECTION = 'products';  // read once, only by the "Import current prices" helper

const STATUS_LABELS = { undetected: 'Undetected', updating: 'Updating', detected: 'Detected' };
const SEVERITY = {
  resolved: { label: 'Resolved', cls: 'delivered' },
  partial: { label: 'Partial outage', cls: 'pending' },
  major: { label: 'Major outage', cls: 'failed' }
};
const TEMPLATE_NAMES = { verify: 'confirmation', reset: 'password reset', delivery: 'key delivery' };

// ---- State (everything shown is computed from these documents) ----
const state = {
  catalog: {},        // productId -> product as saved, or the built-in default when nothing is saved
  catalogSaved: {},   // productId -> true when catalog/{productId} exists
  stock: [],
  orders: [],
  ordersCursor: null,
  ordersMore: false,
  codes: [],
  status: null,       // null = site/status does not exist
  incidents: [],
  legacyPlans: null,
  sales: null,
  errors: { catalog: '', stock: '', orders: '', codes: '', status: '', incidents: '', sales: '' }
};

const editor = { id: null, draft: null, dirty: false };
let codeEditing = null;      // code being edited, or null when creating
let uploadTask = null;
let updateTask = null;   // the program-update upload, separate from the zip's
let panelStarted = false;
let staffEmail = '';
let staffCan = () => false;  // (permission) -> boolean, set by startStaffTools
let storage = null;

// ---- Small helpers ----
const $ = (id) => document.getElementById(id);

function esc(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

/* Firestore Timestamp, { seconds }, ISO string or number -> Date (or null). */
function toDate(v) {
  if (v == null || v === '') return null;
  if (typeof v.toDate === 'function') return v.toDate();
  if (typeof v === 'object' && typeof v.seconds === 'number') return new Date(v.seconds * 1000);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmtDate(v) {
  const d = toDate(v);
  return d ? d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
}

function fmtDateTime(v) {
  const d = toDate(v);
  return d ? d.toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
}

function fmtMoney(n) {
  const v = Number(n);
  return n == null || n === '' || !Number.isFinite(v) ? '—' : money(v);
}

function fmtSize(bytes) {
  const b = Number(bytes);
  if (!Number.isFinite(b) || b <= 0) return '—';
  if (b < 1024 * 1024) return Math.max(1, Math.round(b / 1024)) + ' KB';
  return (b / (1024 * 1024)).toFixed(1) + ' MB';
}

function productName(id) {
  const p = state.catalog[id];
  return (p && p.name) || id || '—';
}

function planText(planId, planDays) {
  const days = Number(planDays);
  if (Number.isFinite(days) && days > 0) return planLabel(days);
  const m = /^(\d+)d$/.exec(String(planId || ''));
  return m ? planLabel(Number(m[1])) : (planId ? String(planId) : '—');
}

function plansOf(productId) {
  const p = state.catalog[productId];
  return p ? p.plans : [];
}

function setMsg(el, text, kind) {
  el.textContent = text || '';
  el.classList.toggle('is-error', kind === 'error');
  el.classList.toggle('is-ok', kind === 'ok');
}

function showBox(el, text) {
  el.textContent = text || '';
  el.hidden = !text;
}

let toastTimer = 0;
function toast(msg, isError) {
  const el = $('adminToast');
  el.textContent = msg;
  el.classList.toggle('is-error', Boolean(isError));
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), isError ? 6000 : 3500);
}

function setLoading(on) {
  $('adminLoading').hidden = !on;
}

/* Disables a button while an async action runs, so it can't be pressed twice. */
async function busy(btn, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  try {
    await fn();
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) { /* fall through to the old way */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  return ok;
}

async function copyKey(key) {
  if (!key) return;
  toast(await copyText(key) ? 'Key copied' : 'Copying is blocked in this browser. Select the key and copy it by hand.', false);
}

function setOptions(select, options, keep) {
  const prev = keep !== undefined ? keep : select.value;
  select.innerHTML = options.map(o => `<option value="${esc(o.value)}"${o.disabled ? ' disabled' : ''}>${esc(o.label)}</option>`).join('');
  if (options.some(o => o.value === prev && !o.disabled)) select.value = prev;
}

function isOn(toggle) { return toggle.classList.contains('on'); }
function setToggle(toggle, on) {
  toggle.classList.toggle('on', Boolean(on));
  toggle.setAttribute('aria-checked', on ? 'true' : 'false');
}
function bindToggle(toggle, onChange) {
  toggle.addEventListener('click', () => {
    setToggle(toggle, !isOn(toggle));
    if (onChange) onChange(isOn(toggle));
  });
}

function firestoreMessage(e, doing) {
  const code = e && e.code ? String(e.code) : '';
  if (code === 'permission-denied') return `${doing} was refused by the database rules. Publish the current Firestore rules, then try again.`;
  if (code === 'unavailable' || code === 'deadline-exceeded') return `${doing} failed because the database couldn't be reached. Check your connection and try again.`;
  return `${doing} failed${code ? ' (' + code + ')' : ''}. Try again.`;
}

// ---- Server calls ----
/* POST /api/<name> as the signed-in account, through js/api.js (which answers from
   js/api-preview.js in preview mode). Always resolves to { ok, code, message, ... }. */
async function api(name, body = {}) {
  try {
    return { ok: true, ...(await callApi(name, body)) };
  } catch (e) {
    return { ok: false, code: (e && e.code) || 'unknown', message: (e && e.message) || 'Something went wrong. Try again.' };
  }
}

// ============================================================
// Loading
// ============================================================
async function loadAll(quiet = false) {
  // The first load runs behind the dashboard without covering it; Refresh shows the overlay.
  if (quiet !== true) setLoading(true);
  try {
    const loads = [loadCatalogDocs()];
    if (staffCan('stock.manage')) loads.push(loadStock());
    if (staffCan('orders.view')) loads.push(loadOrders(true));
    if (staffCan('codes.manage')) loads.push(loadCodes());
    if (staffCan('status.manage') || staffCan('orders.view') || staffCan('sales.view')) loads.push(loadStatus());
    if (staffCan('sales.view')) loads.push(loadSales());
    if (staffCan('status.manage')) loads.push(loadIncidents());
    await Promise.all(loads);
    await findLegacyPlans();
    if (!editor.dirty) {
      const ids = Object.keys(state.catalog);
      openProduct(editor.id && state.catalog[editor.id] ? editor.id : ids[0]);
    }
    renderAll();
  } finally {
    if (quiet !== true) setLoading(false);
  }
}

async function loadCatalogDocs() {
  state.errors.catalog = '';
  const saved = {};
  try {
    const snap = await getDocs(collection(db, 'catalog'));
    snap.forEach(d => { saved[d.id] = d.data(); });
  } catch (e) {
    state.errors.catalog = firestoreMessage(e, 'Loading the saved products') + ' The built-in defaults are shown below.';
  }
  const ids = [...new Set([...Object.keys(DEFAULT_CATALOG), ...Object.keys(saved)])];
  state.catalog = {};
  state.catalogSaved = {};
  for (const id of ids) {
    state.catalog[id] = normaliseProduct(id, saved[id]);
    state.catalogSaved[id] = Object.prototype.hasOwnProperty.call(saved, id);
  }
}

async function loadStock() {
  state.errors.stock = '';
  try {
    const snap = await getDocs(collection(db, 'key_stock'));
    state.stock = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    return true;
  } catch (e) {
    state.errors.stock = firestoreMessage(e, 'Loading the key stock');
    return false;
  }
}

/* Newest orders first, a page at a time. The first load keeps going until the last
   30 days are covered, so the Overview counts are complete. */
async function loadOrders(reset) {
  state.errors.orders = '';
  if (reset) {
    state.orders = [];
    state.ordersCursor = null;
    state.ordersMore = false;
  }
  try {
    const cutoff = Date.now() - 30 * DAY;
    let pages = 0;
    do {
      const parts = [orderBy('createdAt', 'desc')];
      if (state.ordersCursor) parts.push(startAfter(state.ordersCursor));
      parts.push(limit(ORDER_PAGE));
      const snap = await getDocs(query(collection(db, 'orders'), ...parts));
      snap.docs.forEach(d => state.orders.push({ ...d.data(), id: d.id }));
      state.ordersMore = snap.docs.length === ORDER_PAGE;
      if (snap.docs.length) state.ordersCursor = snap.docs[snap.docs.length - 1];
      pages++;
    } while (reset && state.ordersMore && pages < ORDER_PAGES_MAX && oldestLoadedOrder() >= cutoff);
  } catch (e) {
    state.errors.orders = firestoreMessage(e, 'Loading the orders');
  }
}

function oldestLoadedOrder() {
  const last = state.orders[state.orders.length - 1];
  const d = last ? toDate(last.createdAt) : null;
  return d ? d.getTime() : 0;
}

async function loadCodes() {
  state.errors.codes = '';
  try {
    const snap = await getDocs(collection(db, 'discount_codes'));
    state.codes = snap.docs.map(d => ({ ...d.data(), id: d.id }));
  } catch (e) {
    state.errors.codes = firestoreMessage(e, 'Loading the discount codes');
  }
}

async function loadStatus() {
  state.errors.status = '';
  try {
    const snap = await getDoc(doc(db, 'site', 'status'));
    state.status = snap.exists() ? snap.data() : null;
  } catch (e) {
    state.status = null;
    state.errors.status = firestoreMessage(e, 'Loading the status');
  }
}

async function loadIncidents() {
  state.errors.incidents = '';
  try {
    const snap = await getDocs(collection(db, 'incidents'));
    state.incidents = snap.docs.map(d => ({ ...d.data(), id: d.id }));
  } catch (e) {
    state.errors.incidents = firestoreMessage(e, 'Loading the update log');
  }
}

/* One-time migration: prices used to live in a `products` collection. If Exile RR has never
   been saved to the catalog and the old prices can still be read, offer to import them.
   The current rules deny that read, in which case the built-in defaults simply stay. */
async function findLegacyPlans() {
  state.legacyPlans = null;
  if (!staffCan('products.manage') || state.catalogSaved['exile-rr'] || state.errors.catalog) return;
  try {
    const snap = await getDocs(collection(db, LEGACY_PRICES_COLLECTION));
    const byDays = new Map();
    snap.forEach(d => {
      const p = d.data() || {};
      const days = Number(p.duration);
      const price = Number(p.price);
      if (Number.isInteger(days) && days > 0 && Number.isFinite(price) && price > 0 && !byDays.has(days)) {
        byDays.set(days, { days: String(days), price: String(price), featured: Boolean(p.featured) });
      }
    });
    if (byDays.size) state.legacyPlans = [...byDays.values()].sort((a, b) => Number(a.days) - Number(b.days));
  } catch (e) {
    state.legacyPlans = null;
  }
}

// ============================================================
// Navigation
// ============================================================
function openModal(id) { document.getElementById(id).classList.add('visible'); }
function closeModal(id) { document.getElementById(id).classList.remove('visible'); }

// ---- Sales totals (See sales): from /api/staff-sales, totals only, never orders ----
let salesDays = 30;
async function loadSales(days = salesDays) {
  salesDays = days;
  state.errors.sales = '';
  const res = await api('staff-sales', { days });
  if (res.ok) state.sales = res;
  else { state.sales = null; state.errors.sales = res.message || 'The sales totals couldn’t be loaded.'; }
}

function renderSales() {
  if (!staffCan('sales.view')) return;
  const s = state.sales;
  document.querySelectorAll('[data-sales-days]').forEach(b => b.classList.toggle('is-on', Number(b.dataset.salesDays) === salesDays));
  if (!s) {
    for (const id of ['salesRevenue30', 'salesOrders30', 'salesRevenue7']) $(id).textContent = '—';
    $('salesMsg').textContent = state.errors.sales || '';
    $('salesBars').innerHTML = '';
    $('salesPlans').innerHTML = '';
    return;
  }
  $('salesMsg').textContent = '';
  const t = s.totals;
  const label = s.days === 30 ? '30 days' : `${s.days} days`;
  document.querySelector('#salesRevenue30').closest('.stat-card').querySelector('.stat-label').textContent = `Revenue, last ${label}`;
  document.querySelector('#salesOrders30').closest('.stat-card').querySelector('.stat-label').textContent = `Orders, last ${label}`;
  $('salesRevenue30').textContent = fmtMoney(t.revenue);
  const change = t.previousRevenue > 0 ? Math.round(((t.revenue - t.previousRevenue) / t.previousRevenue) * 100) : null;
  $('salesRevenue30Sub').textContent = change == null ? `Nothing in the ${label} before` : `${change >= 0 ? '▲' : '▼'} ${Math.abs(change)}% vs the ${label} before`;
  $('salesRevenue30Sub').className = 'stat-sub ' + (change == null ? '' : change >= 0 ? 'is-up' : 'is-down');
  $('salesOrders30').textContent = String(t.orders);
  $('salesOrders30Sub').textContent = t.orders ? `${fmtMoney(t.average)} average order` : 'No paid orders yet';
  $('salesRevenue7').textContent = fmtMoney(s.last7.revenue);
  $('salesRevenue7Sub').textContent = `${s.last7.orders} ${s.last7.orders === 1 ? 'order' : 'orders'}`;

  const max = Math.max(...s.series.map(d => d.revenue), 0);
  $('salesBars').innerHTML = s.series.map(d => {
    const h = max ? Math.max(2, Math.round((d.revenue / max) * 100)) : 2;
    const day = new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `<span class="sales-bar${d.revenue ? '' : ' is-zero'}" style="height:${h}%" title="${esc(day)} · ${esc(fmtMoney(d.revenue))} · ${d.orders} ${d.orders === 1 ? 'order' : 'orders'}"></span>`;
  }).join('');
  const first = s.series[0], last = s.series[s.series.length - 1];
  const fmt = (d) => new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  $('salesAxis').innerHTML = first ? `<span>${esc(fmt(first))}</span><span>Today</span>` : '';

  const top = s.plans[0] ? s.plans[0].orders : 0;
  $('salesPlans').innerHTML = s.plans.length
    ? s.plans.map(p => `<li><span>${esc(p.name)}</span><span class="sales-plan-bar"><i style="width:${top ? Math.round((p.orders / top) * 100) : 0}%"></i></span><span>${p.orders} · ${esc(fmtMoney(p.revenue))}</span></li>`).join('')
    : '<li class="cell-empty">No paid orders in this period.</li>';
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-sales-days]');
  if (!btn) return;
  busy(btn, async () => { await loadSales(Number(btn.dataset.salesDays)); renderSales(); });
});

function renderAll() {
  renderSelects();
  renderSales();
  renderOverview();
  renderProductTabs();
  renderProductNotices();
  renderStock();
  renderOrders();
  renderCodes();
  renderStatus();
  renderIncidents();
}

// ============================================================
// Overview
// ============================================================
function stockCounts() {
  const map = new Map();
  for (const k of state.stock) {
    const id = k.productId + '|' + k.planId;
    if (!map.has(id)) map.set(id, { productId: k.productId, planId: k.planId, available: 0, assigned: 0 });
    const row = map.get(id);
    if (k.status === 'available') row.available++;
    else row.assigned++;
  }
  return map;
}

function currentDaysUndetected(s) {
  if (!s || s.cheatStatus !== 'undetected') return null;
  const since = s.undetectedSince ? new Date(s.undetectedSince).getTime() : NaN;
  if (!Number.isNaN(since)) return Math.max(0, Math.floor((Date.now() - since) / DAY));
  return typeof s.daysUndetected === 'number' ? s.daysUndetected : null;
}

function renderOverview() {
  const countsOnly = staffCan('orders.view') && !staffCan('sales.view');
  document.querySelectorAll('[data-counts-only]').forEach(el => { el.hidden = !countsOnly; });
  $('ordersLockNote').hidden = !(staffCan('sales.view') && !staffCan('orders.view'));
  $('overviewDate').textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  // Orders in the last 7 and 30 days
  const windows = [[7, $('statOrders7'), $('statOrders7Sub')], [30, $('statOrders30'), $('statOrders30Sub')]];
  for (const [days, valueEl, subEl] of windows) {
    if (state.errors.orders) {
      valueEl.textContent = '—';
      subEl.textContent = "Orders couldn't be loaded";
      continue;
    }
    const cutoff = Date.now() - days * DAY;
    const inWindow = state.orders.filter(o => {
      const d = toDate(o.createdAt);
      return d && d.getTime() >= cutoff;
    });
    const total = inWindow.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
    const incomplete = state.ordersMore && oldestLoadedOrder() >= cutoff;
    valueEl.textContent = inWindow.length + (incomplete ? '+' : '');
    // Money only with See sales (whose cards show it); here, counts only.
    subEl.textContent = (staffCan('sales.view') ? money(total) + ' total' : 'orders') + (incomplete ? ' so far loaded' : '');
  }

  // Key stock
  const counts = stockCounts();
  const summary = $('stockSummaryBody');
  const lowNote = $('lowStockNote');
  if (state.errors.stock) {
    $('statKeysAvail').textContent = '—';
    $('statKeysSub').textContent = "Stock couldn't be loaded";
    summary.innerHTML = `<tr><td colspan="4" class="cell-error">${esc(state.errors.stock)}</td></tr>`;
    lowNote.hidden = true;
  } else {
    const available = state.stock.filter(k => k.status === 'available').length;
    $('statKeysAvail').textContent = available;
    $('statKeysSub').textContent = (state.stock.length - available) + ' assigned to orders';

    const rows = [];
    const low = [];
    const seen = new Set();
    for (const id of Object.keys(state.catalog)) {
      const product = state.catalog[id];
      for (const plan of product.plans) {
        const c = counts.get(id + '|' + plan.id) || { available: 0, assigned: 0 };
        seen.add(id + '|' + plan.id);
        const cls = c.available === 0 ? 'count-out' : (c.available < LOW_STOCK ? 'count-low' : 'count-ok');
        rows.push(`<tr>
          <td data-label="Product" class="cell-strong">${esc(product.name)}</td>
          <td data-label="Plan">${esc(planLabel(plan.days))}</td>
          <td data-label="Available" class="cell-num"><span class="${cls}">${c.available}</span></td>
          <td data-label="Assigned" class="cell-num">${c.assigned}</td>
        </tr>`);
        if (product.released && c.available < LOW_STOCK) {
          low.push(`${product.name}, ${planLabel(plan.days)}: ${c.available === 0 ? 'none left' : c.available + ' left'}`);
        }
      }
    }
    // Keys filed under a product or plan that no longer exists
    for (const [id, c] of counts) {
      if (seen.has(id)) continue;
      rows.push(`<tr>
        <td data-label="Product" class="cell-strong">${esc(productName(c.productId))}</td>
        <td data-label="Plan">${esc(planText(c.planId))}<span class="cell-sub">This plan is not in the product any more</span></td>
        <td data-label="Available" class="cell-num">${c.available}</td>
        <td data-label="Assigned" class="cell-num">${c.assigned}</td>
      </tr>`);
    }
    summary.innerHTML = rows.join('') || '<tr><td colspan="4" class="cell-empty">No product has plans yet. Add plans under Products.</td></tr>';

    // Only someone who can see the stock gets told it's low (otherwise the list above is empty, not short).
    if (low.length && staffCan('stock.manage')) {
      lowNote.innerHTML = `<strong>Low stock.</strong> Fewer than ${LOW_STOCK} keys are available for:<ul>${low.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`;
      lowNote.hidden = false;
    } else {
      lowNote.hidden = true;
    }
  }

  // Status
  const statusEl = $('statStatus');
  const statusSub = $('statStatusSub');
  const s = state.status;
  if (state.errors.status) {
    statusEl.textContent = '—';
    statusSub.textContent = "The status couldn't be loaded";
  } else if (!s || !STATUS_LABELS[s.cheatStatus]) {
    statusEl.textContent = 'Not set';
    statusSub.textContent = 'Save one under Status';
  } else {
    statusEl.innerHTML = `<span class="status-badge ${s.cheatStatus}"><span class="dot"></span>${STATUS_LABELS[s.cheatStatus]}</span>`;
    const bits = [];
    if (s.gameVersion) bits.push('Game version ' + s.gameVersion);
    const days = currentDaysUndetected(s);
    if (days != null) bits.push('undetected for ' + planLabel(days));
    statusSub.textContent = bits.join(', ');
  }

  // Recent orders
  const recent = $('recentOrdersBody');
  if (state.errors.orders) {
    recent.innerHTML = `<tr><td colspan="6" class="cell-error">${esc(state.errors.orders)}</td></tr>`;
  } else {
    recent.innerHTML = state.orders.slice(0, 5).map(o => `<tr>
      <td data-label="Order" class="mono">${esc(o.id)}</td>
      <td data-label="Date" class="mono">${esc(fmtDate(o.createdAt))}</td>
      <td data-label="Email"><span class="cell-email">${esc(o.email) || '—'}</span></td>
      <td data-label="Product">${esc(productName(o.productId))}, ${esc(planText(o.planId, o.planDays))}</td>
      <td data-label="Price" class="cell-num">${esc(fmtMoney(o.price))}</td>
      <td data-label="Status">${orderBadge(o.status)}</td>
    </tr>`).join('') || '<tr><td colspan="6" class="cell-empty">No orders yet.</td></tr>';
  }

  const pending = state.orders.filter(o => o.status === 'pending').length;
  $('pendingBadge').textContent = pending;
  $('pendingBadge').hidden = pending === 0;
}

function orderBadge(status) {
  if (status === 'delivered') return '<span class="delivery-badge delivered">Delivered</span>';
  if (status === 'pending') return '<span class="delivery-badge pending">Pending</span>';
  return `<span class="delivery-badge off">${esc(status) || 'Unknown'}</span>`;
}

// ============================================================
// Products
// ============================================================
function isoOrNull(v) {
  const d = toDate(v);
  return d ? d.toISOString() : null;
}

function normaliseDownload(d) {
  if (!d || typeof d !== 'object' || !d.path) return null;
  const path = String(d.path);
  return {
    path,
    fileName: String(d.fileName || path.split('/').pop()),
    version: String(d.version || ''),
    size: Number(d.size) || 0,
    updatedAt: isoOrNull(d.updatedAt)
  };
}

/* The auto-updater's program: catalog/{productId}.update, which the server hands to
   customers' programs after checking their key. */
const UPDATE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,30}$/;
function normaliseUpdate(u) {
  if (!u || typeof u !== 'object' || !u.path) return null;
  return {
    path: String(u.path),
    fileName: String(u.fileName || String(u.path).split('/').pop()),
    version: String(u.version || ''),
    hash: String(u.hash || ''),
    size: Number(u.size) || 0,
    changelog: String(u.changelog || ''),
    updatedAt: isoOrNull(u.updatedAt)
  };
}

/* Saved document (or nothing) -> the product this panel works with. A field the saved
   document lacks falls back to the built-in default, the same way js/catalog.js reads it. */
function normaliseProduct(id, data) {
  const base = DEFAULT_CATALOG[id] || {};
  const src = data || {};
  const pick = (key, fallback) => (src[key] !== undefined ? src[key] : (base[key] !== undefined ? base[key] : fallback));
  const plans = (Array.isArray(src.plans) ? src.plans : (base.plans || []))
    .map(p => ({ days: Number(p && p.days), price: Number(p && p.price), featured: Boolean(p && p.featured) }))
    .filter(p => Number.isInteger(p.days) && p.days > 0 && Number.isFinite(p.price) && p.price > 0)
    .map(p => ({ id: p.days + 'd', days: p.days, price: p.price, featured: p.featured }))
    .sort((a, b) => a.days - b.days);
  const setupSteps = (Array.isArray(src.setupSteps) ? src.setupSteps : (base.setupSteps || []))
    .filter(s => s && s.title)
    .map(s => ({ title: String(s.title), text: String(s.text || ''), code: s.code ? String(s.code) : '' }));
  const requirements = (Array.isArray(src.requirements) ? src.requirements : (base.requirements || []))
    .map(r => String(r).trim()).filter(Boolean);
  return {
    name: String(pick('name', id)),
    game: String(pick('game', '')),
    released: Boolean(pick('released', false)),
    stage: String(pick('stage', '') || ''),
    plans,
    requirements,
    setupSteps,
    download: normaliseDownload(src.download),
    update: normaliseUpdate(src.update)
  };
}

/* The product exactly as it is stored in catalog/{productId} (see the contract's table). */
function toDoc(p) {
  const out = {
    name: p.name,
    game: p.game,
    released: p.released,
    plans: p.plans.map(pl => (pl.featured
      ? { id: pl.id, days: pl.days, price: pl.price, featured: true }
      : { id: pl.id, days: pl.days, price: pl.price })),
    requirements: [...p.requirements],
    setupSteps: p.setupSteps.map(s => (s.code
      ? { title: s.title, text: s.text, code: s.code }
      : { title: s.title, text: s.text })),
    download: p.download
      ? { path: p.download.path, fileName: p.download.fileName, version: p.download.version, size: p.download.size, updatedAt: p.download.updatedAt }
      : null,
    update: p.update
      ? { path: p.update.path, fileName: p.update.fileName, version: p.update.version, hash: p.update.hash, size: p.update.size, changelog: p.update.changelog, updatedAt: p.update.updatedAt }
      : null
  };
  if (!p.released && p.stage) out.stage = p.stage;
  return out;
}

function toDraft(p) {
  return {
    name: p.name,
    game: p.game,
    released: p.released,
    stage: p.stage,
    requirements: p.requirements.join('\n'),
    plans: p.plans.map(pl => ({ days: String(pl.days), price: String(pl.price), featured: pl.featured })),
    steps: p.setupSteps.map(s => ({ title: s.title, text: s.text, code: s.code }))
  };
}

function setDirty(on) {
  editor.dirty = Boolean(on);
  $('productDirty').hidden = !editor.dirty;
  if (!editor.dirty) dirtyTabs.clear();
  else if (typeof productTab === 'string') dirtyTabs.add(productTab);   // changes are made on the tab that's open
  $('productSaveBar').classList.toggle('is-dirty', editor.dirty);
  $('productSaveText').textContent = editor.dirty ? 'Unsaved changes' : 'No unsaved changes';
  document.querySelector('[data-action="discard-product"]').disabled = !editor.dirty;
  document.querySelectorAll('[data-ptab-show]').forEach(b => { b.querySelector('i').hidden = !dirtyTabs.has(b.dataset.ptabShow); });
}

/* ---- Products editor in tabs: one part of the product at a time ---- */
let productTab = 'details';
const dirtyTabs = new Set();   // tabs with unsaved changes (a dot on the tab)
function showProductTab(tab) {
  productTab = tab;
  document.querySelectorAll('#page-products [data-ptab]').forEach(card => { card.hidden = card.dataset.ptab !== tab; });
  document.querySelectorAll('[data-ptab-show]').forEach(b => {
    const on = b.dataset.ptabShow === tab;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-selected', String(on));
  });
}

function openProduct(id) {
  if (!id || !state.catalog[id]) return;
  editor.id = id;
  editor.draft = toDraft(state.catalog[id]);
  showBox($('productError'), '');
  setMsg($('dlMsg'), '');
  setMsg($('upMsg'), '');
  renderProductTabs();
  renderProductEditor();
  setDirty(false);
}

function renderProductTabs() {
  $('productTabs').innerHTML = Object.keys(state.catalog).map(id => {
    const p = state.catalog[id];
    const active = id === editor.id;
    return `<button type="button" role="tab" class="admin-tab${active ? ' active' : ''}" aria-selected="${active}" data-product="${esc(id)}">${esc(p.name || id)}<small>${p.released ? 'Released' : 'Not released'}</small></button>`;
  }).join('');
}

function renderProductNotices() {
  showBox($('catalogError'), state.errors.catalog);
  const id = editor.id;
  const unsaved = id && !state.catalogSaved[id] && !state.errors.catalog;
  showBox($('productNotice'), unsaved
    ? 'This product has not been saved yet, so the site is showing the built-in defaults you see here. Check them and press Save product.'
    : '');
  $('importPricesBtn').hidden = !(id === 'exile-rr' && !state.catalogSaved[id] && state.legacyPlans && state.legacyPlans.length);
}

function renderProductEditor() {
  const d = editor.draft;
  if (!d) return;
  $('prodName').value = d.name;
  $('prodGame').value = d.game;
  $('prodStage').value = d.stage;
  $('prodRequirements').value = d.requirements;
  setToggle($('prodReleased'), d.released);
  $('prodStageGroup').hidden = d.released;
  renderPlans();
  renderSteps();
  renderDownload();
  renderUpdate();
  renderProductNotices();
}

function renderPlans() {
  const plans = editor.draft.plans;
  $('plansBody').innerHTML = plans.map((p, i) => `<tr data-plan-row data-index="${i}">
    <td data-label="Length"><input type="number" class="admin-input admin-input--num" data-field="days" min="1" step="1" value="${esc(p.days)}" aria-label="Length in days, plan ${i + 1}"></td>
    <td data-label="Price"><input type="number" class="admin-input admin-input--num" data-field="price" min="0" step="0.01" value="${esc(p.price)}" aria-label="Price in USD, plan ${i + 1}"></td>
    <td data-label="Featured"><input type="checkbox" class="admin-check" data-field="featured"${p.featured ? ' checked' : ''} aria-label="Featured, plan ${i + 1}"></td>
    <td data-label=""><div class="table-actions"><button type="button" class="danger" data-action="plan-remove">Remove</button></div></td>
  </tr>`).join('') || '<tr><td colspan="4" class="cell-empty">No plans yet. Add one to sell this product.</td></tr>';
}

function renderSteps() {
  const steps = editor.draft.steps;
  const last = steps.length - 1;
  $('stepsList').innerHTML = steps.map((s, i) => `<li class="step-item" data-step data-index="${i}">
    <div class="step-head">
      <span class="step-num">Step ${i + 1}</span>
      <div class="table-actions">
        <button type="button" data-action="step-up"${i === 0 ? ' disabled' : ''} aria-label="Move step ${i + 1} up">Move up</button>
        <button type="button" data-action="step-down"${i === last ? ' disabled' : ''} aria-label="Move step ${i + 1} down">Move down</button>
        <button type="button" class="danger" data-action="step-remove" aria-label="Remove step ${i + 1}">Remove</button>
      </div>
    </div>
    <div class="input-group">
      <label for="stepTitle${i}">Title</label>
      <input type="text" id="stepTitle${i}" data-field="title" maxlength="120" value="${esc(s.title)}">
    </div>
    <div class="input-group">
      <label for="stepText${i}">Text</label>
      <textarea id="stepText${i}" data-field="text" maxlength="1000">${esc(s.text)}</textarea>
    </div>
    <div class="input-group">
      <label for="stepCode${i}">Command (optional)</label>
      <input type="text" id="stepCode${i}" data-field="code" maxlength="300" spellcheck="false" autocomplete="off" value="${esc(s.code)}">
    </div>
  </li>`).join('') || '<li class="step-empty">No setup steps yet. Customers see no setup guide for this product.</li>';
}

/* Copies what is typed in the form into the draft, so add / remove / move work on current values. */
function readDraft() {
  const d = editor.draft;
  if (!d) return;
  d.name = $('prodName').value;
  d.game = $('prodGame').value;
  d.stage = $('prodStage').value;
  d.requirements = $('prodRequirements').value;
  d.released = isOn($('prodReleased'));
  d.plans = [...$('plansBody').querySelectorAll('tr[data-plan-row]')].map(tr => ({
    days: tr.querySelector('[data-field="days"]').value,
    price: tr.querySelector('[data-field="price"]').value,
    featured: tr.querySelector('[data-field="featured"]').checked
  }));
  d.steps = [...$('stepsList').querySelectorAll('li[data-step]')].map(li => ({
    title: li.querySelector('[data-field="title"]').value,
    text: li.querySelector('[data-field="text"]').value,
    code: li.querySelector('[data-field="code"]').value
  }));
}

function rowIndex(el, selector) {
  const row = el.closest(selector);
  return row ? Number(row.dataset.index) : -1;
}

function onPlansClick(e) {
  const btn = e.target.closest('button[data-action="plan-remove"]');
  if (!btn) return;
  const i = rowIndex(btn, 'tr[data-plan-row]');
  if (i < 0) return;
  readDraft();
  editor.draft.plans.splice(i, 1);
  renderPlans();
  setDirty(true);
}

/* Only one plan is highlighted on the site, so ticking one unticks the others. */
function onPlansChange(e) {
  const box = e.target;
  if (!box.matches('input[data-field="featured"]') || !box.checked) return;
  $('plansBody').querySelectorAll('input[data-field="featured"]').forEach(other => {
    if (other !== box) other.checked = false;
  });
}

function addPlan() {
  readDraft();
  editor.draft.plans.push({ days: '', price: '', featured: false });
  renderPlans();
  setDirty(true);
  const rows = $('plansBody').querySelectorAll('tr[data-plan-row]');
  const input = rows.length ? rows[rows.length - 1].querySelector('[data-field="days"]') : null;
  if (input) input.focus();
}

function importLegacyPlans() {
  if (!state.legacyPlans || !state.legacyPlans.length) return;
  readDraft();
  editor.draft.plans = state.legacyPlans.map(p => ({ ...p }));
  renderPlans();
  setDirty(true);
  toast('Prices imported. Check them, then press Save product.');
}

function onStepsClick(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const i = rowIndex(btn, 'li[data-step]');
  if (i < 0) return;
  readDraft();
  const steps = editor.draft.steps;
  const action = btn.dataset.action;
  let focus = -1;
  if (action === 'step-remove') {
    const s = steps[i];
    if ((s.title.trim() || s.text.trim() || s.code.trim()) && !confirm(`Remove step ${i + 1}?`)) return;
    steps.splice(i, 1);
  } else if (action === 'step-up' && i > 0) {
    [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
    focus = i - 1;
  } else if (action === 'step-down' && i < steps.length - 1) {
    [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]];
    focus = i + 1;
  } else {
    return;
  }
  renderSteps();
  setDirty(true);
  if (focus >= 0) {
    const moved = $('stepsList').querySelector(`li[data-index="${focus}"] button[data-action="${action}"]`);
    const fallback = $('stepsList').querySelector(`li[data-index="${focus}"] button:not([disabled])`);
    const target = moved && !moved.disabled ? moved : fallback;
    if (target) target.focus();
  }
}

function addStep() {
  readDraft();
  editor.draft.steps.push({ title: '', text: '', code: '' });
  renderSteps();
  setDirty(true);
  const items = $('stepsList').querySelectorAll('li[data-step]');
  const input = items.length ? items[items.length - 1].querySelector('[data-field="title"]') : null;
  if (input) input.focus();
}

function onProductTabClick(e) {
  const tab = e.target.closest('button[data-product]');
  if (!tab || tab.dataset.product === editor.id) return;
  if (uploadTask || updateTask) { toast('Wait for the upload to finish, or cancel it, before switching product.', true); return; }
  if (editor.dirty && !confirm('You have unsaved changes to this product. Leave without saving them?')) return;
  openProduct(tab.dataset.product);
}

async function saveProduct() {
  const id = editor.id;
  if (!id) return;
  readDraft();
  const d = editor.draft;
  const errors = [];

  const name = d.name.trim();
  if (!name) errors.push('Enter the product name.');

  const plans = [];
  const seenDays = new Set();
  d.plans.forEach((p, i) => {
    const daysRaw = String(p.days).trim();
    const priceRaw = String(p.price).trim();
    if (!daysRaw && !priceRaw) return;   // an untouched new row
    const days = Number(daysRaw);
    const price = Number(priceRaw);
    if (!daysRaw || !Number.isInteger(days) || days < 1 || days > 3650) { errors.push(`Plan ${i + 1}: the length must be a whole number of days, from 1 to 3650.`); return; }
    if (!priceRaw || !Number.isFinite(price) || price <= 0) { errors.push(`Plan ${i + 1}: enter a price above 0.`); return; }
    if (seenDays.has(days)) { errors.push(`There are two ${planLabel(days)} plans. Keep one.`); return; }
    seenDays.add(days);
    plans.push({ id: days + 'd', days, price: Math.round(price * 100) / 100, featured: Boolean(p.featured) });
  });
  plans.sort((a, b) => a.days - b.days);
  if (d.released && !plans.length) errors.push('A released product needs at least one plan.');

  const setupSteps = [];
  d.steps.forEach((s, i) => {
    const title = s.title.trim();
    const text = s.text.trim();
    const code = s.code.trim();
    if (!title && !text && !code) return;   // an untouched new step
    if (!title) { errors.push(`Step ${i + 1} needs a title.`); return; }
    setupSteps.push({ title, text, code });
  });

  const requirements = d.requirements.split(/\r?\n/).map(r => r.trim()).filter(Boolean);

  if (errors.length) {
    showBox($('productError'), errors.join(' '));
    $('productError').scrollIntoView({ block: 'center' });
    return;
  }
  showBox($('productError'), '');

  // Keys are filed under a plan id. Removing or changing a plan's length leaves its keys behind.
  const before = new Set(state.catalog[id].plans.map(p => p.id));
  const after = new Set(plans.map(p => p.id));
  const stranded = state.stock.filter(k => k.productId === id && k.status === 'available' && before.has(k.planId) && !after.has(k.planId));
  if (stranded.length && !confirm(`${stranded.length} available key${stranded.length === 1 ? ' is' : 's are'} filed under a plan you are removing or changing. They stay in the stock list but can't be sold until that plan length exists again. Save anyway?`)) return;

  const product = {
    name,
    game: d.game.trim(),
    released: Boolean(d.released),
    stage: d.stage.trim(),
    plans,
    requirements,
    setupSteps,
    download: state.catalog[id].download,   // changed only by the Download card
    update: state.catalog[id].update || null   // changed only by the Program updates card
  };

  try {
    await setDoc(doc(db, 'catalog', id), toDoc(product));
  } catch (e) {
    showBox($('productError'), firestoreMessage(e, 'Saving the product'));
    $('productError').scrollIntoView({ block: 'center' });
    return;
  }
  state.catalog[id] = product;
  state.catalogSaved[id] = true;
  if (editor.id === id) openProduct(id);
  renderAll();
  toast(`${name} saved. The site now shows these details.`);
}

// ---- Download (Firebase Storage) ----
function getStore() {
  if (!storage) {
    storage = getStorage(app);
    storage.maxUploadRetryTime = 120000;
    storage.maxOperationRetryTime = 30000;
  }
  return storage;
}

function safeFileName(name) {
  let base = String(name)
    .replace(/\.zip$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  if (!base) base = 'download';
  return base.slice(0, 80) + '.zip';
}

function storageMessage(e) {
  const code = e && e.code ? String(e.code) : '';
  const http = e && typeof e.status === 'number' ? e.status : 0;
  const tail = code ? ' (' + code + (http ? ', HTTP ' + http : '') + ')' : '';
  const notOn = "Firebase Storage isn't switched on for this project yet. Turn it on in the Firebase console under Build, Storage, publish the storage rules, then upload again.";
  if (code === 'storage/canceled') return 'Upload cancelled.';
  if (code === 'storage/bucket-not-found' || code === 'storage/project-not-found') return notOn + tail;
  if (code === 'storage/unknown' && (http === 404 || http === 412 || http === 0)) return notOn + tail;
  if (code === 'storage/unauthorized') return 'Firebase Storage refused this. The storage rules have to let the admin account write to downloads/. Publish them, then try again.' + tail;
  if (code === 'storage/unauthenticated') return 'Your session ended. Sign in again, then upload.' + tail;
  if (code === 'storage/quota-exceeded') return 'The Firebase Storage quota for this project is used up.' + tail;
  if (code === 'storage/retry-limit-exceeded') return 'The upload kept failing. Check your connection, and check that Firebase Storage is switched on for this project.' + tail;
  return 'The upload failed' + (tail || '.') + (tail ? '. Firebase Storage may not be switched on for this project yet.' : '');
}

function renderDownload() {
  const id = editor.id;
  const dl = id && state.catalog[id] ? state.catalog[id].download : null;
  $('downloadCurrent').innerHTML = dl
    ? `<dl class="file-info">
        <dt>Current file</dt><dd>${esc(dl.fileName)}</dd>
        <dt>Version</dt><dd>${esc(dl.version) || '—'}</dd>
        <dt>Size</dt><dd>${esc(fmtSize(dl.size))}</dd>
        <dt>Updated</dt><dd>${esc(fmtDateTime(dl.updatedAt))}</dd>
      </dl>`
    : '<p class="admin-help">No file uploaded yet. Customers see no download for this product.</p>';
  $('dlFile').value = '';
  $('dlVersion').value = dl ? dl.version : '';
  $('dlRemoveBtn').hidden = !dl || Boolean(uploadTask);
  syncDownloadButton();
}

function syncDownloadButton() {
  const id = editor.id;
  const dl = id && state.catalog[id] ? state.catalog[id].download : null;
  const hasFile = $('dlFile').files.length > 0;
  $('dlSaveBtn').textContent = !hasFile && dl ? 'Save version' : 'Upload file';
}

/* Writes the download onto the product. An existing document only gets its `download`
   field changed; a product that was never saved is created from what the site shows now. */
async function persistDownload(id, download) {
  const ref = doc(db, 'catalog', id);
  if (state.catalogSaved[id]) {
    await updateDoc(ref, { download });
  } else {
    await setDoc(ref, toDoc({ ...state.catalog[id], download }));
  }
  state.catalog[id].download = download;
  state.catalogSaved[id] = true;
}

async function removeStoredFile(path) {
  try {
    await deleteObject(storageRef(getStore(), path));
    return '';
  } catch (e) {
    if (e && e.code === 'storage/object-not-found') return '';
    return ' The old file could not be deleted from Storage' + (e && e.code ? ' (' + e.code + ')' : '') + '; delete it in the Firebase console.';
  }
}

async function saveDownload() {
  const id = editor.id;
  const msg = $('dlMsg');
  if (!id || uploadTask) return;
  const current = state.catalog[id].download;
  const file = $('dlFile').files[0];
  const version = $('dlVersion').value.trim();
  setMsg(msg, '');

  if (!PRODUCT_ID_RE.test(id)) { setMsg(msg, 'This product id can\'t be used as a folder name, so a file can\'t be uploaded for it.', 'error'); return; }
  if (!version) { setMsg(msg, 'Enter a version, for example 1.0.3.', 'error'); return; }

  // No new file: only the version label changes.
  if (!file) {
    if (!current) { setMsg(msg, 'Choose a .zip file first.', 'error'); return; }
    if (version === current.version) { setMsg(msg, 'Choose a new .zip file, or change the version.', 'error'); return; }
    try {
      await persistDownload(id, { ...current, version });
    } catch (e) {
      setMsg(msg, firestoreMessage(e, 'Saving the version'), 'error');
      return;
    }
    if (editor.id === id) renderDownload();
    renderProductNotices();
    setMsg(msg, 'Version saved.', 'ok');
    return;
  }

  if (!/\.zip$/i.test(file.name)) { setMsg(msg, 'Only .zip files can be uploaded.', 'error'); return; }
  if (file.size === 0) { setMsg(msg, 'That file is empty.', 'error'); return; }
  // storage.rules allows only files strictly under 300 MB, so the same edge is refused here.
  if (file.size >= MAX_ZIP_BYTES) { setMsg(msg, `That file is ${fmtSize(file.size)}. It has to be under 300 MB.`, 'error'); return; }

  const fileName = safeFileName(file.name);
  const path = `downloads/${id}/${fileName}`;
  const bar = $('dlProgress');
  const barText = $('dlProgressText');

  $('dlSaveBtn').disabled = true;
  $('dlRemoveBtn').hidden = true;
  $('dlCancelBtn').hidden = false;
  $('dlProgressWrap').hidden = false;
  bar.value = 0;
  barText.textContent = 'Starting the upload';

  let uploaded = false;
  try {
    uploadTask = uploadBytesResumable(storageRef(getStore(), path), file, { contentType: 'application/zip' });
    await new Promise((resolve, reject) => {
      uploadTask.on('state_changed', (snap) => {
        const pct = snap.totalBytes ? Math.floor((snap.bytesTransferred / snap.totalBytes) * 100) : 0;
        bar.value = pct;
        barText.textContent = `${fmtSize(snap.bytesTransferred)} of ${fmtSize(snap.totalBytes)} (${pct}%)`;
      }, reject, resolve);
    });
    uploaded = true;
    barText.textContent = 'Uploaded. Saving it to the product';
    const download = { path, fileName, version, size: file.size, updatedAt: new Date().toISOString() };
    await persistDownload(id, download);
    let extra = '';
    if (current && current.path && current.path !== path) extra = await removeStoredFile(current.path);
    setMsg(msg, `${fileName} uploaded and saved as version ${version}.${extra}`, extra ? 'error' : 'ok');
  } catch (e) {
    setMsg(msg, uploaded
      ? 'The file uploaded, but it could not be saved to the product. ' + firestoreMessage(e, 'Saving the download') + ' Press Upload file again.'
      : storageMessage(e), 'error');
  } finally {
    uploadTask = null;
    $('dlSaveBtn').disabled = false;
    $('dlCancelBtn').hidden = true;
    $('dlProgressWrap').hidden = true;
    if (editor.id === id) {
      if (uploaded && state.catalog[id].download && state.catalog[id].download.path === path) renderDownload();
      else { $('dlRemoveBtn').hidden = !state.catalog[id].download; syncDownloadButton(); }
    }
    renderProductNotices();
  }
}

async function removeDownload() {
  const id = editor.id;
  const msg = $('dlMsg');
  if (!id || uploadTask) return;
  const current = state.catalog[id].download;
  if (!current) return;
  if (!confirm(`Remove ${current.fileName}? Customers will no longer be able to download ${productName(id)} until you upload a file again.`)) return;
  setMsg(msg, '');
  try {
    await persistDownload(id, null);
  } catch (e) {
    setMsg(msg, firestoreMessage(e, 'Removing the file'), 'error');
    return;
  }
  const extra = await removeStoredFile(current.path);
  if (editor.id === id) renderDownload();
  setMsg(msg, 'File removed.' + extra, extra ? 'error' : 'ok');
}

// ---- Program updates (the auto-updater's .exe, also in Firebase Storage) ----
const MAX_CHANGELOG = 500;

function safeExeName(name) {
  let base = String(name)
    .replace(/\.exe$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  if (!base) base = 'program';
  return base.slice(0, 80) + '.exe';
}

async function sha256Hex(file) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function renderUpdate() {
  const id = editor.id;
  const up = id && state.catalog[id] ? state.catalog[id].update : null;
  $('updateCurrent').innerHTML = up
    ? `<dl class="file-info">
        <dt>Current version</dt><dd>${esc(up.version) || '—'}</dd>
        <dt>File</dt><dd>${esc(up.fileName)}</dd>
        <dt>Size</dt><dd>${esc(fmtSize(up.size))}</dd>
        <dt>Published</dt><dd>${esc(fmtDateTime(up.updatedAt))}</dd>
        <dt>SHA-256</dt><dd class="mono" title="${esc(up.hash)}">${esc(up.hash.slice(0, 12))}${up.hash ? '…' : '—'}</dd>
        <dt>What changed</dt><dd>${esc(up.changelog) || '—'}</dd>
      </dl>`
    : '<p class="admin-help">No update published yet. Customers\' programs stay on the version they have.</p>';
  $('upFile').value = '';
  if ($('upDrop')) $('upDrop').textContent = 'Drag the .exe here, or choose it below.';
  $('upVersion').value = '';
  $('upChangelog').value = '';
  $('upRemoveBtn').hidden = !up || Boolean(updateTask);
}

/* Writes `update` onto the product, like persistDownload does for `download`. */
async function persistUpdate(id, update) {
  const ref = doc(db, 'catalog', id);
  if (state.catalogSaved[id]) {
    await updateDoc(ref, { update });
  } else {
    await setDoc(ref, toDoc({ ...state.catalog[id], update }));
  }
  state.catalog[id].update = update;
  state.catalogSaved[id] = true;
}

async function publishUpdate() {
  const id = editor.id;
  const msg = $('upMsg');
  if (!id || updateTask) return;
  const current = state.catalog[id].update;
  const file = $('upFile').files[0];
  const version = $('upVersion').value.trim();
  const changelog = $('upChangelog').value.trim();
  setMsg(msg, '');

  if (!PRODUCT_ID_RE.test(id)) { setMsg(msg, 'This product id can\'t be used as a folder name, so a file can\'t be uploaded for it.', 'error'); return; }
  if (!file) { setMsg(msg, 'Choose the new .exe first.', 'error'); return; }
  if (!/\.exe$/i.test(file.name)) { setMsg(msg, 'Only .exe files can be published as a program update.', 'error'); return; }
  if (file.size === 0) { setMsg(msg, 'That file is empty.', 'error'); return; }
  if (file.size >= MAX_ZIP_BYTES) { setMsg(msg, `That file is ${fmtSize(file.size)}. It has to be under 300 MB.`, 'error'); return; }
  if (!version) { setMsg(msg, 'Enter the new version, for example 1.1.0. It must match the version built into the program.', 'error'); return; }
  if (!UPDATE_VERSION_RE.test(version)) { setMsg(msg, 'The version can only use letters, numbers, dots, + and -, like 1.1.0.', 'error'); return; }
  if (current && current.version === version) { setMsg(msg, `Version ${version} is already published. Give the new build a new version number.`, 'error'); return; }
  if (changelog.length > MAX_CHANGELOG) { setMsg(msg, `Keep what changed under ${MAX_CHANGELOG} characters.`, 'error'); return; }

  const fileName = safeExeName(file.name);
  const path = `downloads/${id}/program-${version}.exe`;
  const bar = $('upProgress');
  const barText = $('upProgressText');

  $('upSaveBtn').disabled = true;
  $('upRemoveBtn').hidden = true;
  $('upProgressWrap').hidden = false;
  bar.value = 0;
  barText.textContent = 'Checking the file';

  let uploaded = false;
  try {
    const hash = await sha256Hex(file);
    $('upCancelBtn').hidden = false;
    barText.textContent = 'Starting the upload';
    updateTask = uploadBytesResumable(storageRef(getStore(), path), file, { contentType: 'application/vnd.microsoft.portable-executable' });
    await new Promise((resolve, reject) => {
      updateTask.on('state_changed', (snap) => {
        const pct = snap.totalBytes ? Math.floor((snap.bytesTransferred / snap.totalBytes) * 100) : 0;
        bar.value = pct;
        barText.textContent = `${fmtSize(snap.bytesTransferred)} of ${fmtSize(snap.totalBytes)} (${pct}%)`;
      }, reject, resolve);
    });
    uploaded = true;
    barText.textContent = 'Uploaded. Publishing it';
    const update = { path, fileName, version, hash, size: file.size, changelog, updatedAt: new Date().toISOString() };
    await persistUpdate(id, update);
    let extra = '';
    if (current && current.path && current.path !== path) extra = await removeStoredFile(current.path);
    const statusNote = id === 'exile-rr' ? await statusAfterRelease(version) : '';
    if (editor.id === id) renderUpdate();
    setMsg(msg, `Version ${version} published. Customers' programs get it on their next launch.${statusNote}${extra}`, extra ? 'error' : 'ok');
  } catch (e) {
    setMsg(msg, uploaded
      ? 'The file uploaded, but it could not be published. ' + firestoreMessage(e, 'Publishing the update') + ' Press Publish update again.'
      : (e && e.code ? storageMessage(e) : 'The file could not be read. Choose it again.'), 'error');
  } finally {
    updateTask = null;
    $('upSaveBtn').disabled = false;
    $('upCancelBtn').hidden = true;
    $('upProgressWrap').hidden = true;
    if (editor.id === id) $('upRemoveBtn').hidden = !state.catalog[id].update;
  }
}

/* A published Exile RR build is what the public Status page shows: its
   version, and "last updated" now. If the status was Updating (the game
   patched and this is the fix), it goes back to Undetected from now.
   Detected stays as it is: only staff clear that, on the Status page.
   Returns a sentence for the publish message. */
async function statusAfterRelease(version) {
  const ref = doc(db, 'site', 'status');
  try {
    const snap = await getDoc(ref);
    const prev = snap.exists() ? snap.data() : {};
    const now = new Date().toISOString();
    const data = { gameVersion: version, updatedAt: now, changedBy: 'Dashboard: published ' + version };
    const fixed = prev.cheatStatus === 'updating';
    if (fixed) Object.assign(data, { cheatStatus: 'undetected', statusSince: now, undetectedSince: now, daysUndetected: 0 });
    await setDoc(ref, data, { merge: true });
    state.status = { ...(state.status || prev), ...data };
    renderStatus();
    renderOverview();
    return fixed
      ? ' The status page now shows this version, and the status is back to Undetected.'
      : ' The status page now shows this version.';
  } catch (e) {
    return ' The status page could not be updated (' + firestoreMessage(e, 'Saving the status') + '). Set the version on the Status page.';
  }
}

async function removeUpdate() {
  const id = editor.id;
  const msg = $('upMsg');
  if (!id || updateTask) return;
  const current = state.catalog[id].update;
  if (!current) return;
  if (!confirm(`Remove version ${current.version}? Customers' programs will stop being offered an update until you publish one again.`)) return;
  setMsg(msg, '');
  try {
    await persistUpdate(id, null);
  } catch (e) {
    setMsg(msg, firestoreMessage(e, 'Removing the update'), 'error');
    return;
  }
  const extra = await removeStoredFile(current.path);
  if (editor.id === id) renderUpdate();
  setMsg(msg, 'Update removed.' + extra, extra ? 'error' : 'ok');
}

// ============================================================
// Key stock
// ============================================================
function renderSelects() {
  const ids = Object.keys(state.catalog);
  const sellable = ids.filter(id => state.catalog[id].plans.length);
  const productOptions = sellable.map(id => ({ value: id, label: state.catalog[id].name }));
  const none = [{ value: '', label: 'No product has plans yet', disabled: true }];

  setOptions($('stockProduct'), productOptions.length ? productOptions : none);
  fillPlanSelect($('stockPlan'), $('stockProduct').value, false);

  setOptions($('orderProduct'), productOptions.length ? productOptions : none);
  fillPlanSelect($('orderPlan'), $('orderProduct').value, true);

  // Filters also list products that only exist on old stock rows
  const stockOnly = [...new Set(state.stock.map(k => k.productId))].filter(id => id && !state.catalog[id]);
  setOptions($('stockFilterProduct'), [
    { value: 'all', label: 'All products' },
    ...ids.map(id => ({ value: id, label: state.catalog[id].name })),
    ...stockOnly.map(id => ({ value: id, label: id }))
  ]);
  fillStockFilterPlans();
}

function fillPlanSelect(select, productId, withStock) {
  const counts = withStock && staffCan('stock.manage') ? stockCounts() : null;
  const options = plansOf(productId).map(p => {
    let label = `${planLabel(p.days)}, ${money(p.price)}`;
    if (counts) {
      const c = counts.get(productId + '|' + p.id);
      label += `, ${c ? c.available : 0} in stock`;
    }
    return { value: p.id, label };
  });
  setOptions(select, options.length ? options : [{ value: '', label: 'No plans', disabled: true }]);
}

function fillStockFilterPlans() {
  const productId = $('stockFilterProduct').value;
  const select = $('stockFilterPlan');
  if (productId === 'all') {
    setOptions(select, [{ value: 'all', label: 'All plans' }], 'all');
    select.disabled = true;
    return;
  }
  select.disabled = false;
  const known = plansOf(productId).map(p => p.id);
  const extra = [...new Set(state.stock.filter(k => k.productId === productId).map(k => k.planId))].filter(id => id && !known.includes(id));
  setOptions(select, [
    { value: 'all', label: 'All plans' },
    ...known.map(id => ({ value: id, label: planText(id) })),
    ...extra.map(id => ({ value: id, label: planText(id) + ' (removed plan)' }))
  ]);
}

function filteredStock() {
  const productId = $('stockFilterProduct').value;
  const planId = $('stockFilterPlan').value;
  const status = $('stockFilterStatus').value;
  return state.stock.filter(k =>
    (productId === 'all' || k.productId === productId) &&
    (planId === 'all' || k.planId === planId) &&
    (status === 'all' || (status === 'available' ? k.status === 'available' : k.status !== 'available')));
}

function renderStock() {
  const body = $('stockBody');
  const foot = $('stockFoot');
  if (state.errors.stock) {
    body.innerHTML = `<tr><td colspan="8" class="cell-error">${esc(state.errors.stock)}</td></tr>`;
    $('stockCount').textContent = '';
    foot.hidden = true;
    return;
  }
  const time = (v) => { const d = toDate(v); return d ? d.getTime() : 0; };
  const list = filteredStock().sort((a, b) => time(b.addedAt) - time(a.addedAt));
  const shown = list.slice(0, STOCK_RENDER_LIMIT);
  $('stockCount').textContent = `${list.length} key${list.length === 1 ? '' : 's'}`;

  body.innerHTML = shown.map(k => {
    const available = k.status === 'available';
    return `<tr data-id="${esc(k.id)}">
      <td data-label="Key">${keyHtml(k.key, esc, { compact: true })}</td>
      <td data-label="Product">${esc(productName(k.productId))}</td>
      <td data-label="Plan">${esc(planText(k.planId))}</td>
      <td data-label="Status"><span class="delivery-badge ${available ? 'available' : 'assigned'}">${available ? 'Available' : 'Assigned'}</span></td>
      <td data-label="Added" class="mono">${esc(fmtDate(k.addedAt))}</td>
      <td data-label="Order" class="mono">${esc(k.orderId) || '—'}</td>
      <td data-label="Assigned" class="mono">${available ? '—' : esc(fmtDate(k.assignedAt))}${k.problem ? `<span class="cell-sub cell-warn">Taken out of stock by the server: ${esc(k.problem)}</span>` : ''}</td>
      <td data-label=""><div class="table-actions">${available ? '<button type="button" class="danger" data-action="delete-key">Delete</button>' : ''}</div></td>
    </tr>`;
  }).join('') || `<tr><td colspan="8" class="cell-empty">${state.stock.length ? 'No keys match these filters.' : 'No keys in stock yet. Paste some above.'}</td></tr>`;

  foot.hidden = list.length <= STOCK_RENDER_LIMIT;
  foot.textContent = list.length > STOCK_RENDER_LIMIT ? `Showing the newest ${STOCK_RENDER_LIMIT} of ${list.length}. Narrow the filters to see the rest.` : '';
}

async function addKeys() {
  const msg = $('stockAddMsg');
  const productId = $('stockProduct').value;
  const planId = $('stockPlan').value;
  setMsg(msg, '');
  if (!productId || !plansOf(productId).some(p => p.id === planId)) {
    setMsg(msg, 'Choose a product and a plan. A product gets plans under Products.', 'error');
    return;
  }
  const lines = $('stockKeys').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) { setMsg(msg, 'Paste at least one key.', 'error'); return; }

  // Check against the stock as it is right now, not as it was when the page loaded.
  if (!await loadStock()) { setMsg(msg, state.errors.stock + ' Nothing was added.', 'error'); renderStock(); return; }

  const existing = new Set(state.stock.map(k => k.key));
  const fresh = [];
  const seen = new Set();
  let duplicates = 0;
  let invalid = 0;
  for (const key of lines) {
    if (!validKey(key)) { invalid++; continue; }
    if (existing.has(key) || seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    fresh.push(key);
  }

  let added = 0;
  let failure = '';
  try {
    for (let i = 0; i < fresh.length; i += BATCH_SIZE) {
      const chunk = fresh.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      for (const key of chunk) {
        batch.set(doc(collection(db, 'key_stock')), { productId, planId, key, status: 'available', addedAt: serverTimestamp() });
      }
      await batch.commit();
      added += chunk.length;
    }
  } catch (e) {
    failure = firestoreMessage(e, 'Adding the keys');
  }

  await loadStock();
  renderSelects();
  renderStock();
  renderOverview();

  let text = `Added ${added}, skipped ${duplicates} duplicate${duplicates === 1 ? '' : 's'}`;
  if (invalid) text += `, ignored ${invalid} line${invalid === 1 ? '' : 's'} that can't be a key (keys are 10 to 80 characters with no spaces or slashes)`;
  text += '.';
  if (failure) {
    setMsg(msg, `${failure} ${text} The keys that were not added are still in the box.`, 'error');
    const done = new Set(state.stock.map(k => k.key));
    $('stockKeys').value = lines.filter(k => !done.has(k)).join('\n');
  } else {
    setMsg(msg, `${text} Filed under ${productName(productId)}, ${planText(planId)}.`, added ? 'ok' : undefined);
    $('stockKeys').value = '';
  }
}

async function deleteStockKey(id) {
  const item = state.stock.find(k => k.id === id);
  if (!item) return;
  if (!confirm(`Delete the key ${item.key} from stock? It is not deleted in KeyAuth.`)) return;
  try {
    // Checked inside a transaction, so a key the server has just handed to a customer is never deleted.
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'key_stock', id);
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      if (snap.data().status !== 'available') throw Object.assign(new Error('assigned'), { code: 'key-assigned' });
      tx.delete(ref);
    });
    state.stock = state.stock.filter(k => k.id !== id);
    toast('Key deleted from stock');
  } catch (e) {
    if (e && e.code === 'key-assigned') {
      toast('That key has just been assigned to an order, so it was not deleted.', true);
      await loadStock();
    } else {
      toast(firestoreMessage(e, 'Deleting the key'), true);
    }
  }
  renderSelects();
  renderStock();
  renderOverview();
}

async function exportAvailableKeys() {
  if (state.errors.stock) { toast(state.errors.stock, true); return; }
  const productId = $('stockFilterProduct').value;
  const planId = $('stockFilterPlan').value;
  const keys = state.stock
    .filter(k => k.status === 'available' && (productId === 'all' || k.productId === productId) && (planId === 'all' || k.planId === planId))
    .map(k => k.key);
  if (!keys.length) { toast('There are no available keys for the product and plan chosen in the filters.', true); return; }
  const ok = await copyText(keys.join('\n'));
  toast(ok ? `${keys.length} available key${keys.length === 1 ? '' : 's'} copied, one per line` : 'Copying is blocked in this browser.', !ok);
}

function onStockClick(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const row = btn.closest('tr[data-id]');
  if (!row) return;
  const id = row.dataset.id;
  if (btn.dataset.action === 'copy-key') {
    const item = state.stock.find(k => k.id === id);
    if (item) copyKey(item.key);
  } else if (btn.dataset.action === 'delete-key') {
    busy(btn, () => deleteStockKey(id));
  }
}

// ============================================================
// Orders
// ============================================================
function filteredOrders() {
  const status = $('orderFilterStatus').value;
  const text = $('orderSearch').value.trim().toLowerCase();
  return state.orders.filter(o => {
    if (status !== 'all' && o.status !== status) return false;
    if (!text) return true;
    return [o.id, o.email, o.key, o.discountCode].some(v => v && String(v).toLowerCase().includes(text));
  });
}

function renderOrders() {
  const body = $('ordersBody');
  const foot = $('ordersFoot');
  if (state.errors.orders) {
    body.innerHTML = `<tr><td colspan="9" class="cell-error">${esc(state.errors.orders)}</td></tr>`;
    $('orderCount').textContent = '';
    foot.hidden = true;
    return;
  }
  const list = filteredOrders();
  $('orderCount').textContent = `${list.length} order${list.length === 1 ? '' : 's'}${state.ordersMore ? ' loaded so far' : ''}`;

  body.innerHTML = list.map(o => `<tr data-id="${esc(o.id)}" class="${o.uid && staffCan('customers.view') ? 'is-link' : ''}" title="${o.uid && staffCan('customers.view') ? 'Open the customer' : ''}">
    <td data-label="Order" class="mono">${esc(o.id)}${o.note ? `<span class="cell-sub">${esc(o.note)}</span>` : ''}</td>
    <td data-label="Date" class="mono">${esc(fmtDateTime(o.createdAt))}</td>
    <td data-label="Email"><span class="cell-email" title="${esc(o.email)}">${esc(o.email) || '—'}</span></td>
    <td data-label="Product">${esc(productName(o.productId))}, ${esc(planText(o.planId, o.planDays))}</td>
    <td data-label="Price" class="cell-num">${esc(fmtMoney(o.price))}</td>
    <td data-label="Code" class="mono">${esc(o.discountCode) || '—'}</td>
    <td data-label="Key">${o.key ? keyHtml(o.key, esc, { compact: true }) : '—'}</td>
    <td data-label="Status">${orderBadge(o.status)}${o.emailError ? '<span class="cell-sub cell-warn">Email not sent</span>' : ''}</td>
    <td data-label="" class="cell-menu">${orderMenu(o)}</td>
  </tr>`).join('') || `<tr><td colspan="9" class="cell-empty">${state.orders.length ? 'No orders match.' : 'No orders yet. Use Create order when a customer has paid you directly.'}</td></tr>`;

  foot.hidden = !state.ordersMore;
  $('ordersFootText').textContent = state.ordersMore ? `The newest ${state.orders.length} orders are loaded. Search only looks through these.` : '';
}

/* The row's actions, behind a "⋯" button: only those this staff member can use. */
function orderMenu(o) {
  const items = [
    staffCan('orders.manage') ? '<button type="button" role="menuitem" data-action="resend">Resend key email</button>' : '',
    o.key ? '<button type="button" role="menuitem" data-action="copy-key">Copy key</button>' : '',
    o.uid && staffCan('customers.view') ? '<button type="button" role="menuitem" data-action="open-customer">Open customer</button>' : ''
  ].filter(Boolean);
  if (!items.length) return '';
  return `<div class="row-menu">
    <button type="button" class="row-menu-btn" data-action="menu" aria-haspopup="menu" aria-expanded="false" aria-label="Actions for order ${esc(o.id)}">⋯</button>
    <div class="row-menu-list" role="menu" hidden>${items.join('')}</div>
  </div>`;
}
function closeRowMenus(except = null) {
  document.querySelectorAll('.row-menu-list').forEach(list => {
    if (list === except) return;
    list.hidden = true;
    list.previousElementSibling.setAttribute('aria-expanded', 'false');
  });
}
document.addEventListener('click', (e) => { if (!e.target.closest('.row-menu')) closeRowMenus(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeRowMenus(); });

/* Opens the customer's profile on its Orders tab, with this order marked. */
function openOrderCustomer(order) {
  if (!order) return;
  if (!order.uid || !staffCan('customers.view')) { toast('This order isn’t linked to an account.', true); return; }
  window.location.hash = '#customers';
  openAccount(order.uid, { tab: 'orders', order: order.id });
}

async function resendDelivery(orderId) {
  const order = state.orders.find(o => o.id === orderId);
  const res = await api('admin-resend-delivery', { orderId });
  if (!res.ok) { toast(res.message, true); return; }
  if (order && order.emailError) { order.emailError = false; renderOrders(); }
  toast(`Delivery email sent again${order && order.email ? ' to ' + order.email : ''}`);
}

function onOrdersClick(e) {
  if (e.target.closest('[data-kmask]')) return;   // Show / Copy on the key: handled by js/key-mask.js
  const btn = e.target.closest('button[data-action]');
  const row = e.target.closest('tr[data-id]');
  if (!row) return;
  const id = row.dataset.id;
  if (!btn) {   // a click on the row itself opens the customer (rows that have one)
    if (row.classList.contains('is-link')) openOrderCustomer(state.orders.find(o => o.id === id));
    return;
  }
  if (btn.dataset.action === 'menu') {
    const list = btn.nextElementSibling;
    closeRowMenus(list);
    list.hidden = !list.hidden;
    btn.setAttribute('aria-expanded', String(!list.hidden));
    return;
  }
  closeRowMenus();
  if (btn.dataset.action === 'open-customer') { openOrderCustomer(state.orders.find(o => o.id === id)); return; }
  if (btn.dataset.action === 'copy-key') {
    const order = state.orders.find(o => o.id === id);
    if (order) copyKey(order.key);
  } else if (btn.dataset.action === 'resend') {
    busy(btn, () => resendDelivery(id));
  }
}

function resetOrderForm() {
  $('orderForm').hidden = false;
  $('orderResult').hidden = true;
  $('orderError').classList.remove('visible');
  $('orderEmail').value = '';
  $('orderCode').value = '';
  $('orderPrice').value = '';
  $('orderNote').value = '';
  fillPlanSelect($('orderPlan'), $('orderProduct').value, true);
}

function openOrderModal() {
  resetOrderForm();
  openModal('orderModal');
  $('orderEmail').focus();
}

async function createOrder() {
  const err = $('orderError');
  const fail = (text) => { err.textContent = text; err.classList.add('visible'); };
  err.classList.remove('visible');

  const email = $('orderEmail').value.trim();
  const productId = $('orderProduct').value;
  const planId = $('orderPlan').value;
  const code = $('orderCode').value.trim().toUpperCase();
  const priceRaw = $('orderPrice').value.trim();
  const note = $('orderNote').value.trim();

  if (!EMAIL_RE.test(email)) return fail("Enter the customer's email address.");
  if (!productId || !plansOf(productId).some(p => p.id === planId)) return fail('Choose a product and a plan.');
  if (code && !CODE_RE.test(code)) return fail('That discount code is not valid. Codes are 3 to 24 letters, numbers, dashes or underscores.');
  const body = { email, productId, planId };
  if (code) body.code = code;
  if (priceRaw) {
    const pricePaid = Number(priceRaw);
    if (!Number.isFinite(pricePaid) || pricePaid < 0) return fail('The price paid must be 0 or more.');
    body.pricePaid = Math.round(pricePaid * 100) / 100;
  }
  if (note) body.note = note;

  const res = await api('admin-create-order', body);
  if (!res.ok) return fail(res.message);

  const order = res.order || {};
  // The server reports whether the delivery email went out. The key is linked to the
  // customer's account either way, so it is on their dashboard.
  const emailFailed = res.emailSent === false;
  let outcome = 'The key is linked to their account and has been emailed to them.';
  if (order.status === 'pending') outcome = 'It is still pending: the key has not been delivered yet.';
  else if (emailFailed) outcome = 'The key is linked to their account and shows on their dashboard, but the email could not be sent. Use Resend email in the orders list once email is working.';
  const resultText = $('orderResultText');
  resultText.textContent = `Order ${order.id || ''} created for ${email}: ${productName(productId)}, ${planText(planId, order.planDays)}${order.price != null ? ', ' + fmtMoney(order.price) : ''}. ${outcome}`;
  resultText.classList.toggle('admin-note--ok', !emailFailed);
  resultText.classList.toggle('admin-note--warn', emailFailed);
  const keyBtn = $('orderResultKey');
  keyBtn.textContent = order.key ? maskKey(order.key) + '  (press to copy)' : 'No key returned';
  keyBtn.dataset.key = order.key || '';
  keyBtn.disabled = !order.key;
  $('orderForm').hidden = true;
  $('orderResult').hidden = false;

  // The server took a key from stock, wrote the order and may have counted a code use.
  await Promise.all([loadOrders(true), loadStock(), loadCodes()]);
  renderAll();
}

// ============================================================
// Discount codes
// ============================================================
function renderCodes() {
  const body = $('codesBody');
  if (state.errors.codes) {
    body.innerHTML = `<tr><td colspan="7" class="cell-error">${esc(state.errors.codes)}</td></tr>`;
    return;
  }
  const time = (v) => { const d = toDate(v); return d ? d.getTime() : 0; };
  const list = [...state.codes].sort((a, b) => time(b.createdAt) - time(a.createdAt) || a.id.localeCompare(b.id));
  body.innerHTML = list.map(c => {
    const uses = Number(c.uses) || 0;
    const max = Number(c.maxUses) || 0;
    const usedUp = max > 0 && uses >= max;
    return `<tr data-id="${esc(c.id)}">
      <td data-label="Code" class="cell-strong">${esc(c.id)}</td>
      <td data-label="Percent" class="cell-num">${esc(Number(c.percent) || 0)}%</td>
      <td data-label="Label">${esc(c.label) || '—'}</td>
      <td data-label="Uses" class="cell-num">${uses}${max > 0 ? ' of ' + max : ''}${usedUp ? '<span class="cell-sub">Used up</span>' : ''}</td>
      <td data-label="Active">${c.active ? '<span class="delivery-badge delivered">Active</span>' : '<span class="delivery-badge off">Off</span>'}</td>
      <td data-label="Created" class="mono">${esc(fmtDate(c.createdAt))}</td>
      <td data-label=""><div class="table-actions">
        <button type="button" data-action="edit-code">Edit</button>
        <button type="button" class="danger" data-action="delete-code">Delete</button>
      </div></td>
    </tr>`;
  }).join('') || '<tr><td colspan="7" class="cell-empty">No discount codes yet.</td></tr>';
}

function resetCodeForm() {
  codeEditing = null;
  $('codeFormTitle').textContent = 'New code';
  $('codeSaveBtn').textContent = 'Create code';
  $('codeCancelBtn').hidden = true;
  $('codeCode').disabled = false;
  $('codeCode').value = '';
  $('codePercent').value = '';
  $('codeLabel').value = '';
  $('codeMaxUses').value = '0';
  setToggle($('codeActive'), true);
}

function editCode(id) {
  const c = state.codes.find(x => x.id === id);
  if (!c) return;
  codeEditing = id;
  $('codeFormTitle').textContent = 'Edit ' + id;
  $('codeSaveBtn').textContent = 'Save changes';
  $('codeCancelBtn').hidden = false;
  $('codeCode').value = id;
  $('codeCode').disabled = true;
  $('codePercent').value = Number(c.percent) || '';
  $('codeLabel').value = c.label || '';
  $('codeMaxUses').value = Number(c.maxUses) || 0;
  setToggle($('codeActive'), Boolean(c.active));
  setMsg($('codeMsg'), '');
  $('codeFormTitle').scrollIntoView({ block: 'center' });
  $('codePercent').focus();
}

async function saveCode() {
  const msg = $('codeMsg');
  setMsg(msg, '');
  const code = codeEditing || $('codeCode').value.trim().toUpperCase();
  const percentRaw = $('codePercent').value.trim();
  const maxRaw = $('codeMaxUses').value.trim();
  const percent = Number(percentRaw);
  const maxUses = maxRaw === '' ? 0 : Number(maxRaw);
  const label = $('codeLabel').value.trim();
  const active = isOn($('codeActive'));

  if (!CODE_RE.test(code)) { setMsg(msg, 'The code must be 3 to 24 characters: letters, numbers, dash or underscore.', 'error'); return; }
  if (!percentRaw || !Number.isInteger(percent) || percent < 1 || percent > 90) { setMsg(msg, 'Percent off must be a whole number from 1 to 90.', 'error'); return; }
  if (!Number.isInteger(maxUses) || maxUses < 0) { setMsg(msg, 'Maximum uses must be 0 (unlimited) or a whole number.', 'error'); return; }

  const ref = doc(db, 'discount_codes', code);
  try {
    if (codeEditing) {
      // `uses` is counted by the server, so an edit leaves it alone.
      await updateDoc(ref, { percent, label, active, maxUses });
    } else {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists()) throw Object.assign(new Error('exists'), { code: 'code-exists' });
        tx.set(ref, { percent, label, active, uses: 0, maxUses, createdAt: serverTimestamp() });
      });
    }
  } catch (e) {
    if (e && e.code === 'code-exists') setMsg(msg, `${code} already exists. Edit it in the list below.`, 'error');
    else if (e && e.code === 'not-found') setMsg(msg, `${code} no longer exists. It may have been deleted in another tab.`, 'error');
    else setMsg(msg, firestoreMessage(e, 'Saving the code'), 'error');
    await loadCodes();
    renderCodes();
    return;
  }
  const wasEditing = Boolean(codeEditing);
  resetCodeForm();
  await loadCodes();
  renderCodes();
  setMsg(msg, wasEditing ? `${code} saved.` : `${code} created: ${percent}% off.`, 'ok');
}

async function deleteCode(id) {
  const c = state.codes.find(x => x.id === id);
  if (!c) return;
  const uses = Number(c.uses) || 0;
  if (!confirm(`Delete the code ${id}?${uses ? ` It has been used ${uses} time${uses === 1 ? '' : 's'}; past orders keep it on record.` : ''} To stop it working but keep it, switch it off instead.`)) return;
  try {
    await deleteDoc(doc(db, 'discount_codes', id));
  } catch (e) {
    toast(firestoreMessage(e, 'Deleting the code'), true);
    return;
  }
  state.codes = state.codes.filter(x => x.id !== id);
  if (codeEditing === id) resetCodeForm();
  renderCodes();
  toast(`${id} deleted`);
}

function onCodesClick(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const row = btn.closest('tr[data-id]');
  if (!row) return;
  if (btn.dataset.action === 'edit-code') editCode(row.dataset.id);
  else if (btn.dataset.action === 'delete-code') busy(btn, () => deleteCode(row.dataset.id));
}

// ============================================================
// Status and update log (site/status, incidents)
// ============================================================
function syncDaysField() {
  const undetected = $('cheatStatusSelect').value === 'undetected';
  $('daysUd').disabled = !undetected;
  if (!undetected) $('daysUd').value = '';
}

function renderStatus() {
  const s = state.status;
  let notice = '';
  if (state.errors.status) notice = state.errors.status;
  else if (!s) notice = "No status has been saved yet. Until you save one, the public pages can't show a status for Exile RR.";
  showBox($('statusNotice'), notice);
  $('statusNotice').classList.toggle('admin-note--error', Boolean(state.errors.status));

  $('cheatStatusSelect').value = s && STATUS_LABELS[s.cheatStatus] ? s.cheatStatus : '';
  $('gameVersion').value = s && s.gameVersion ? s.gameVersion : '';
  const days = currentDaysUndetected(s);
  $('daysUd').value = days == null ? '' : days;
  syncDaysField();
  setMsg($('statusMsg'), s && s.updatedAt ? 'Last saved ' + fmtDateTime(s.updatedAt) + '.' : '');
}

/* Same shape js/status.js reads: cheatStatus, gameVersion, daysUndetected, undetectedSince, updatedAt
   (plus statusSince and changedBy, which the bot's status board shows). */
async function saveStatus() {
  const msg = $('statusMsg');
  const cheatStatus = $('cheatStatusSelect').value;
  if (!STATUS_LABELS[cheatStatus]) { setMsg(msg, 'Choose a status first.', 'error'); return; }

  let days = 0;
  let undetectedSince = null;
  if (cheatStatus === 'undetected') {
    const raw = $('daysUd').value.trim();
    days = raw === '' ? 0 : Number(raw);
    if (!Number.isInteger(days) || days < 0 || days > 36500) { setMsg(msg, 'Days undetected must be a whole number, 0 or more.', 'error'); return; }
    // Keep the stored start date when the number wasn't changed, so re-saving doesn't shift it.
    const prev = state.status;
    const prevSince = prev && prev.cheatStatus === 'undetected' && prev.undetectedSince ? new Date(prev.undetectedSince) : null;
    const keep = prevSince && !Number.isNaN(prevSince.getTime()) && currentDaysUndetected(prev) === days;
    undetectedSince = keep ? prev.undetectedSince : new Date(Date.now() - days * DAY).toISOString();
  }

  const now = new Date().toISOString();
  const prevStatus = state.status;
  const data = {
    cheatStatus,
    gameVersion: $('gameVersion').value.trim(),
    daysUndetected: days,
    undetectedSince,
    // When this status began (the bot's status board shows "since"): kept
    // when only the game version or the days were changed.
    statusSince: prevStatus && prevStatus.cheatStatus === cheatStatus && prevStatus.statusSince ? prevStatus.statusSince : now,
    changedBy: 'Dashboard',
    updatedAt: now
  };
  try {
    await setDoc(doc(db, 'site', 'status'), data, { merge: true });
  } catch (e) {
    setMsg(msg, firestoreMessage(e, 'Saving the status'), 'error');
    return;
  }
  state.status = { ...(state.status || {}), ...data };
  state.errors.status = '';
  renderStatus();
  renderOverview();
  setMsg(msg, 'Status saved. The public pages show it now.', 'ok');
}

function renderIncidents() {
  const body = $('incidentsBody');
  if (state.errors.incidents) {
    body.innerHTML = `<tr><td colspan="4" class="cell-error">${esc(state.errors.incidents)}</td></tr>`;
    return;
  }
  const time = (v) => { const d = toDate(v); return d ? d.getTime() : 0; };
  const list = [...state.incidents].sort((a, b) => time(b.date) - time(a.date));
  body.innerHTML = list.map(i => {
    const sev = SEVERITY[i.severity] || SEVERITY.resolved;
    const desc = i.desc ? String(i.desc) : '';
    return `<tr data-id="${esc(i.id)}">
      <td data-label="Date" class="mono">${esc(fmtDate(i.date))}</td>
      <td data-label="Update"><span class="cell-strong">${esc(i.title)}</span>${desc ? `<span class="cell-sub">${esc(desc.length > 90 ? desc.slice(0, 90) + '…' : desc)}</span>` : ''}</td>
      <td data-label="Severity"><span class="delivery-badge ${sev.cls}">${sev.label}</span></td>
      <td data-label=""><div class="table-actions"><button type="button" class="danger" data-action="delete-incident">Delete</button></div></td>
    </tr>`;
  }).join('') || '<tr><td colspan="4" class="cell-empty">Nothing posted yet.</td></tr>';
}

async function addIncident() {
  const msg = $('incidentMsg');
  const title = $('incidentTitle').value.trim();
  const desc = $('incidentDesc').value.trim();
  const severity = SEVERITY[$('incidentSeverity').value] ? $('incidentSeverity').value : 'resolved';
  if (!title) { setMsg(msg, 'Give the update a title.', 'error'); return; }

  const ref = doc(collection(db, 'incidents'));
  const incident = { title, desc, severity, date: new Date().toISOString() };
  try {
    await setDoc(ref, incident);
  } catch (e) {
    setMsg(msg, firestoreMessage(e, 'Posting the update'), 'error');
    return;
  }
  state.incidents.push({ ...incident, id: ref.id });
  $('incidentTitle').value = '';
  $('incidentDesc').value = '';
  renderIncidents();
  setMsg(msg, 'Posted to the status page.', 'ok');
}

async function deleteIncident(id) {
  const item = state.incidents.find(i => i.id === id);
  if (!item) return;
  if (!confirm(`Delete "${item.title}" from the update log?`)) return;
  try {
    await deleteDoc(doc(db, 'incidents', id));
  } catch (e) {
    toast(firestoreMessage(e, 'Deleting the update'), true);
    return;
  }
  state.incidents = state.incidents.filter(i => i.id !== id);
  renderIncidents();
  toast('Update deleted');
}

function onIncidentsClick(e) {
  const btn = e.target.closest('button[data-action="delete-incident"]');
  if (!btn) return;
  const row = btn.closest('tr[data-id]');
  if (row) busy(btn, () => deleteIncident(row.dataset.id));
}

// ============================================================
// Customers: find a key and change it in KeyAuth (/api/admin-key-*)
// ============================================================
const KEY_STATES = {
  active: { label: 'Active', cls: 'delivered' },
  unused: { label: 'Not started', cls: 'pending' },
  expired: { label: 'Expired', cls: 'off' },
  banned: { label: 'Banned', cls: 'failed' },
  unknown: { label: 'Status unknown', cls: 'assigned' }
};
const STAFF_ACTION_LABELS = {
  'reset-hwid': 'HWID reset',
  'add-time': 'Time added',
  'remove-time': 'Time removed',
  ban: 'Banned',
  unban: 'Unbanned'
};
const REASON_MIN = 3;
const REASON_MAX = 300;

const cust = {
  matches: [],      // [{ customer, key }] from the last search, kept up to date after each change
  searched: '',     // the query those matches are for
  open: null,       // { key, action } whose form is showing
  notes: new Map()  // key -> { text, kind } shown under that card
};

function unitText(amount, unit) {
  const n = Number(amount);
  if (!Number.isFinite(n) || !unit) return '';
  const one = unit === 'hours' ? 'hour' : 'day';
  return n + ' ' + (n === 1 ? one : one + 's');
}

function timeLeftText(iso) {
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const days = Math.floor(ms / DAY);
  const hours = Math.floor((ms % DAY) / 3600000);
  if (days >= 1) return unitText(days, 'days') + (hours ? ' ' + unitText(hours, 'hours') : '');
  return hours >= 1 ? unitText(hours, 'hours') : 'Under an hour';
}

function keyTimeText(k) {
  if (k.state === 'unused') return 'Not started yet. The time starts the first time the loader is used.';
  if (k.state === 'unknown') return 'KeyAuth couldn’t be read for this key.';
  if (!k.expiresAt) return '—';
  const left = timeLeftText(k.expiresAt);
  if (k.state === 'expired' || !left) return 'Ended ' + fmtDateTime(k.expiresAt);
  return `${left} left · ends ${fmtDateTime(k.expiresAt)}`;
}

/* Which actions make sense for a key right now, and why not when they don't. */
function actionBlock(k, action) {
  if (k.state === 'unknown') return 'KeyAuth couldn’t be read for this key.';
  if (action === 'reset-hwid' && !k.hwidBound) return 'Not locked to a PC, so there is nothing to reset.';
  if ((action === 'add-time' || action === 'remove-time') && k.state === 'unused') return 'Not started yet, so there is no end date to change.';
  if (action === 'remove-time' && k.state === 'expired') return 'Already run out.';
  if (action === 'ban' && k.state === 'unused') return 'Not started yet, so KeyAuth has no user to ban. Delete the key in KeyAuth instead.';
  return '';
}

function confirmText(key, action, amount, unit) {
  const tail = ' This changes the customer’s key in KeyAuth.';
  if (action === 'reset-hwid') return `Reset the HWID on ${key}? The customer can then start the loader on a new PC, and their own 30-day reset isn’t used up.${tail}`;
  if (action === 'add-time') return `Add ${unitText(amount, unit)} to ${key}?${tail}`;
  if (action === 'remove-time') return `Remove ${unitText(amount, unit)} from ${key}?${tail}`;
  if (action === 'ban') return `Ban ${key}? The loader stops working for this key straight away.${tail}`;
  return `Unban ${key}? The key works again until its end date.${tail}`;
}

function actionForm(k, action, i) {
  const id = (name) => `cust${i}${name}`;
  const titles = { 'reset-hwid': 'Reset HWID', 'add-time': 'Add time', 'remove-time': 'Remove time', ban: 'Ban key', unban: 'Unban key' };
  let amount = '';
  if (action === 'add-time') {
    amount = `
      <div class="input-group">
        <label for="${id('Amount')}">Days to add</label>
        <input type="number" id="${id('Amount')}" data-field="amount" min="1" max="365" step="1" inputmode="numeric" value="1">
        <span class="field-hint">1 to 365.</span>
      </div>`;
  } else if (action === 'remove-time') {
    amount = `
      <div class="input-group">
        <label for="${id('Amount')}">Amount to remove</label>
        <div class="cust-amount">
          <input type="number" id="${id('Amount')}" data-field="amount" min="1" max="365" step="1" inputmode="numeric" value="1">
          <select data-field="unit" class="admin-select" aria-label="Days or hours">
            <option value="days">Days</option>
            <option value="hours">Hours</option>
          </select>
        </div>
        <span class="field-hint">Up to 365 days or 8,760 hours.</span>
      </div>`;
  }
  return `
    <form class="cust-form" data-cust-form="${esc(action)}" novalidate>
      <h3>${titles[action]}</h3>
      <div class="admin-fields">
        ${amount}
        <div class="input-group">
          <label for="${id('Reason')}">Reason</label>
          <input type="text" id="${id('Reason')}" data-field="reason" maxlength="${REASON_MAX}" autocomplete="off" placeholder="Why, for the staff log">
          <span class="field-hint">Required. Only staff see it.</span>
        </div>
      </div>
      <div class="admin-actions">
        <button type="submit" class="btn btn-primary btn-sm">${titles[action]}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-cust="cancel">Cancel</button>
      </div>
    </form>`;
}

function logTable(log) {
  if (!log || !log.length) return '<p class="admin-help cust-log-empty">No staff changes yet.</p>';
  return `
    <div class="admin-table-wrap">
      <table class="admin-table cust-log-table">
        <thead><tr><th>Date</th><th>Action</th><th>Amount</th><th>Reason</th><th>By</th></tr></thead>
        <tbody>${log.map(e => `
          <tr>
            <td data-label="Date" class="cell-num">${esc(fmtDateTime(e.at))}</td>
            <td data-label="Action">${esc(STAFF_ACTION_LABELS[e.action] || e.action)}</td>
            <td data-label="Amount" class="cell-num">${esc(unitText(e.amount, e.unit) || '—')}</td>
            <td data-label="Reason" class="cust-reason">${esc(e.reason || '—')}</td>
            <td data-label="By">${esc(e.by || '—')}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function custCard(match, i) {
  const k = match.key;
  const c = match.customer;
  const st = KEY_STATES[k.state] || KEY_STATES.unknown;
  const open = cust.open && cust.open.key === k.key ? cust.open.action : null;
  const banAction = k.state === 'banned' ? 'unban' : 'ban';
  const needs = { 'reset-hwid': 'keys.reset', 'add-time': 'keys.time', 'remove-time': 'keys.time', ban: 'keys.ban', unban: 'keys.ban' };
  const actions = ['reset-hwid', 'add-time', 'remove-time', banAction].filter(a => staffCan(needs[a]));
  const labels = { 'reset-hwid': 'Reset HWID', 'add-time': 'Add time', 'remove-time': 'Remove time', ban: 'Ban', unban: 'Unban' };
  const blocked = actions.map(a => actionBlock(k, a));
  const reasons = [...new Set(blocked.filter(Boolean))];
  const note = cust.notes.get(k.key);
  const resets = Number(k.resetCount) || 0;
  const nextReset = k.nextResetAt && new Date(k.nextResetAt).getTime() > Date.now() ? ' · their next one opens ' + fmtDate(k.nextResetAt) : '';
  const facts = [
    ['Product', `${productName(k.productId)} · ${k.planDays ? planText(null, k.planDays) : 'length unknown'}`],
    ['Time', keyTimeText(k)],
    ['PC lock', k.hwidBound ? 'Locked to a PC' : 'Not locked'],
    ['Customer resets used', resets + nextReset],
    ['Order', k.orderId || 'No order on this site'],
    ['KeyAuth user', k.keyauthUser || '—']
  ];

  return `
    <article class="glass-card admin-card cust-card" data-index="${i}">
      <header class="cust-head">
        <div class="cust-who">
          ${c
            ? `<h2>${esc(c.email || 'No email')}</h2><p>${c.name ? 'Username ' + esc(c.name) : 'No username picked yet'}</p>`
            : '<h2>Not linked to an account</h2><p>KeyAuth knows this key, but no account on the site has linked it.</p>'}
        </div>
        <span class="delivery-badge ${st.cls}">${st.label}</span>
      </header>
      <div class="cust-key">
        ${keyHtml(k.key, esc)}
      </div>
      <dl class="cust-facts">${facts.map(([t, d]) => `<div><dt>${t}</dt><dd>${esc(d)}</dd></div>`).join('')}</dl>
      <div class="cust-actions" role="group" aria-label="Change this key"${actions.length ? '' : ' hidden'}>
        ${actions.map((a, n) => `<button type="button" class="btn btn-sm ${a === open ? 'btn-primary' : 'btn-ghost'}" data-cust="open" data-action="${a}"${blocked[n] ? ' disabled' : ''}${a === open ? ' aria-pressed="true"' : ''}>${labels[a]}</button>`).join('')}
      </div>
      ${reasons.length ? `<p class="cust-hint">${reasons.map(esc).join(' ')}</p>` : ''}
      ${open ? actionForm(k, open, i) : ''}
      <p class="admin-msg${note && note.kind === 'error' ? ' is-error' : ''}${note && note.kind === 'ok' ? ' is-ok' : ''}" role="status">${note ? esc(note.text) : ''}</p>
      <section class="cust-log" aria-label="Staff log">
        <h3>Staff log</h3>
        ${logTable(k.log)}
      </section>
    </article>`;
}

function renderCustomers() {
  $('custResults').innerHTML = cust.matches.map(custCard).join('');
}

/* Until KEYAUTH_SELLER_KEY is set in Netlify the actions answer "not-configured" and the lookup
   answers keyauthConfigured: false (it still finds keys from the site's own records). Say so at the top. */
function keyauthAnswer(res) {
  if (res.code === 'not-configured' || (res.ok && res.keyauthConfigured === false)) $('keyauthNotice').hidden = false;
  else if (res.ok) $('keyauthNotice').hidden = true;
}

/* The account tools (js/staff-account-page.js): the found accounts, the
   account panel, ban, delete and generating keys. */
let accountTools = null;
function accountPage() {
  if (!accountTools) {
    accountTools = import('./staff-account-page.js').then(mod => { mod.startAccountTools(STAFF_UI); return mod; })
      .catch((e) => { console.error('[admin] the account tools could not start:', e); accountTools = null; return null; });
  }
  return accountTools;
}

/* Looks up keys only, and shows them as key cards. → the count, or null on failure. */
async function lookupKeys(q) {
  const res = await api('admin-key-lookup', { query: q });
  keyauthAnswer(res);
  if (!res.ok) return { error: res.message };
  cust.matches = Array.isArray(res.matches) ? res.matches.filter(m => m && m.key && m.key.key) : [];
  cust.searched = q;
  cust.open = null;
  cust.notes.clear();
  renderCustomers();
  return { count: cust.matches.length };
}

/* The master search: accounts (even ones that never bought) and keys. */
async function searchKeys() {
  const msg = $('custMsg');
  const q = $('custQuery').value.trim();
  if (q.length < 2) { setMsg(msg, 'Enter an email, username, key or order number.', 'error'); return; }
  setMsg(msg, 'Searching…');
  const [keys, people, tools] = await Promise.all([lookupKeys(q), api('staff-search', { query: q }), accountPage()]);
  const accounts = people.ok && Array.isArray(people.accounts) ? people.accounts : [];
  if (tools) tools.showAccounts(accounts, q);
  if (keys.error && !accounts.length) { setMsg(msg, keys.error, 'error'); return; }
  const parts = [];
  if (accounts.length) parts.push(`${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'}`);
  if (keys.count) parts.push(`${keys.count} ${keys.count === 1 ? 'key' : 'keys'}`);
  setMsg(msg, parts.length
    ? `Found ${parts.join(' and ')} for “${q}”.`
    : `Nothing matches “${q}”. Check the spelling, or try the order number or the key itself.`, parts.length ? '' : 'error');
}

/* What js/staff-account-page.js borrows from here. */
const STAFF_UI = {
  can: (p) => staffCan(p), api, esc, setMsg, toast, busy, copyKey, openModal, closeModal,
  fmtDate, fmtDateTime, fmtMoney, productName, planText, plansOf,
  products: () => Object.entries(state.catalog).map(([id, p]) => ({ id, name: p.name || id, plans: Array.isArray(p.plans) ? p.plans : [] })),
  showKeysFor: async (q) => {
    $('custQuery').value = q;
    const keys = await lookupKeys(q);
    if (keys.error) setMsg($('custMsg'), keys.error, 'error');
    else setMsg($('custMsg'), keys.count ? `${keys.count} ${keys.count === 1 ? 'key' : 'keys'} on this account, below.` : 'No keys on this account.');
  },
  clearKeys: () => { cust.matches = []; cust.searched = ''; renderCustomers(); },
  keyMatches: () => cust.matches,
  actionLabel: (a) => STAFF_ACTION_LABELS[a] || a,
  unitText,
  keyHtml: (key) => keyHtml(key, esc, { compact: true }),
  reloadStock: async () => { if (staffCan('stock.manage')) { await loadStock(); renderSelects(); renderStock(); renderOverview(); } }
};

/* Opens the account page for an account id (from the All accounts list). */
export async function openAccount(uid, opts) {
  const tools = await accountPage();
  if (tools) tools.openAccount(uid, opts);
}

function readReason(form) {
  return form.querySelector('[data-field="reason"]').value.trim();
}

async function runKeyAction(form, match) {
  const k = match.key;
  const action = form.dataset.custForm;
  const body = { key: k.key, action, amount: null, unit: null, reason: readReason(form) };
  const fail = (text) => { cust.notes.set(k.key, { text, kind: 'error' }); showNote(form, text, 'error'); };

  if (action === 'add-time' || action === 'remove-time') {
    body.unit = action === 'add-time' ? 'days' : form.querySelector('[data-field="unit"]').value;
    const max = body.unit === 'hours' ? 8760 : 365;
    const raw = form.querySelector('[data-field="amount"]').value.trim();
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < 1 || n > max) { fail(`Enter a whole number of ${body.unit} from 1 to ${max.toLocaleString('en-US')}.`); return; }
    body.amount = n;
  }
  if (body.reason.length < REASON_MIN || body.reason.length > REASON_MAX) {
    fail(`Give a reason of ${REASON_MIN} to ${REASON_MAX} characters. Customers never see it.`);
    return;
  }
  const asking = action === 'add-time' && !staffCan('approve.time');
  if (!confirm(asking
    ? `Ask for approval to add ${unitText(body.amount, body.unit)} to ${k.key}? Nothing changes until an owner approves it.`
    : confirmText(k.key, action, body.amount, body.unit))) return;

  showNote(form, asking ? 'Sending for approval…' : 'Changing the key in KeyAuth…');
  const res = await api('admin-key-action', body);
  keyauthAnswer(res);
  if (res.ok && res.requested) {
    cust.open = null;
    const asked = `Sent for approval: ${unitText(body.amount, body.unit)} for this key. You’ll see the answer on the Approvals page.`;
    cust.notes.set(k.key, { text: asked, kind: 'ok' });
    renderCustomers();
    toast('Sent for approval');
    return;
  }
  if (!res.ok || !res.key) {
    fail(res.message || 'The key wasn’t changed. Try again.');
    return;
  }
  cust.matches.forEach(m => { if (m.key.key === res.key.key) m.key = res.key; });
  cust.open = null;
  const done = {
    'reset-hwid': 'HWID reset. The customer can start the loader on a new PC.',
    'add-time': `${unitText(body.amount, body.unit)} added.`,
    'remove-time': `${unitText(body.amount, body.unit)} removed.`,
    ban: 'Key banned.',
    unban: 'Key unbanned.'
  }[action];
  cust.notes.set(k.key, { text: done, kind: 'ok' });
  renderCustomers();
  toast(done);
}

/* Writes into the card's message line without redrawing the card (so the form keeps what was typed). */
function showNote(form, text, kind) {
  const line = form.closest('.cust-card').querySelector('.admin-msg');
  setMsg(line, text, kind);
}

function onCustomersClick(e) {
  const btn = e.target.closest('button[data-cust]');
  if (!btn || btn.disabled) return;
  const card = btn.closest('.cust-card');
  const match = card && cust.matches[Number(card.dataset.index)];
  if (!match) return;
  const what = btn.dataset.cust;
  if (what === 'copy') { copyKey(match.key.key); return; }
  if (what === 'cancel') { cust.open = null; cust.notes.delete(match.key.key); renderCustomers(); return; }
  if (what === 'open') {
    const same = cust.open && cust.open.key === match.key.key && cust.open.action === btn.dataset.action;
    cust.open = same ? null : { key: match.key.key, action: btn.dataset.action };
    cust.notes.delete(match.key.key);
    renderCustomers();
    if (!same) {
      const field = $('custResults').querySelector(`.cust-card[data-index="${Number(card.dataset.index)}"] .cust-form input`);
      if (field) field.focus();
    }
  }
}

function onCustomersSubmit(e) {
  const form = e.target.closest('form[data-cust-form]');
  if (!form) return;
  e.preventDefault();
  const card = form.closest('.cust-card');
  const match = card && cust.matches[Number(card.dataset.index)];
  const btn = form.querySelector('button[type="submit"]');
  if (match && btn) busy(btn, () => runKeyAction(form, match));
}

// ---- Add time to every active key (two steps: ask, then confirm) ----
function readAddAll() {
  const raw = $('addAllDays').value.trim();
  const days = Number(raw);
  const reason = $('addAllReason').value.trim();
  if (!/^\d+$/.test(raw) || days < 1 || days > 30) return { error: 'Enter a whole number of days from 1 to 30.' };
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return { error: `Give a reason of ${REASON_MIN} to ${REASON_MAX} characters. Customers never see it.` };
  return { days, reason };
}

function askAddAll() {
  const msg = $('addAllMsg');
  const input = readAddAll();
  if (input.error) { setMsg(msg, input.error, 'error'); return; }
  setMsg(msg, '');
  $('addAllConfirmText').textContent = `Add ${unitText(input.days, 'days')} to every key with an active subscription? This changes every customer’s key in KeyAuth and can’t be undone in one step.`;
  $('addAllGoBtn').textContent = `Yes, add ${unitText(input.days, 'days')}`;
  $('addAllAsk').hidden = true;
  $('addAllConfirm').hidden = false;
  $('addAllGoBtn').focus();
}

function closeAddAll() {
  $('addAllConfirm').hidden = true;
  $('addAllAsk').hidden = false;
}

async function addTimeToAll() {
  const msg = $('addAllMsg');
  const input = readAddAll();
  if (input.error) { closeAddAll(); setMsg(msg, input.error, 'error'); return; }
  setMsg(msg, 'Adding the time in KeyAuth…');
  const res = await api('admin-add-time-all', { days: input.days, reason: input.reason });
  keyauthAnswer(res);
  closeAddAll();
  if (!res.ok) { setMsg(msg, res.message, 'error'); return; }
  $('addAllReason').value = '';
  if (res.requested) {
    setMsg(msg, `Sent for approval: ${unitText(input.days, 'days')} for every active key. An owner has to approve adding time.`, 'ok');
    return;
  }
  setMsg(msg, `${unitText(input.days, 'days')} added to every active key.`, 'ok');
  // Keys on screen are now out of date: search again so they show the new end dates.
  if (cust.searched) {
    $('custQuery').value = cust.searched;
    await searchKeys();
  }
}

// ============================================================
// Emails
// ============================================================
async function sendTestEmail(template) {
  const msg = $('emailMsg');
  if (!TEMPLATE_NAMES[template]) return;
  setMsg(msg, 'Sending the ' + TEMPLATE_NAMES[template] + ' email');
  const buttons = [...$('emailTests').querySelectorAll('button')];
  buttons.forEach(b => { b.disabled = true; });
  const res = await api('admin-test-email', { template });
  buttons.forEach(b => { b.disabled = false; });
  if (res.ok) setMsg(msg, `The ${TEMPLATE_NAMES[template]} email was sent to ${staffEmail || 'your email address'}. Check the inbox and the spam folder.`, 'ok');
  else setMsg(msg, res.message, 'error');
}

// ============================================================
// Wiring
// ============================================================
/* True while a product edit is unsaved or a file is uploading: the dashboard asks before signing out. */
export function hasUnsavedWork() {
  return Boolean(editor.dirty || uploadTask || updateTask);
}

/* Called once by dashboard.js for a staff account.
   can(permission) says what the account may do; email is where test emails go. */
export async function startStaffTools({ can, email }) {
  if (panelStarted) return;
  panelStarted = true;
  staffCan = can;
  staffEmail = email || '';
  $('emailsTo').textContent = staffEmail || 'your email address';
  wire();
  await loadAll(true);
}

function wire() {
  // Modals
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('visible'); });
  });
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') document.querySelectorAll('.modal-overlay.visible').forEach(o => o.classList.remove('visible'));
  });

  // Overview
  $('overviewRefreshBtn').addEventListener('click', () => busy($('overviewRefreshBtn'), loadAll));

  // Products
  const productsPage = document.querySelector('.admin-page[id="page-products"]');
  productsPage.addEventListener('input', (e) => {
    if (e.target.closest('#downloadCard') || e.target.closest('#updateCard')) return;
    const card = e.target.closest('[data-ptab]');
    if (card) dirtyTabs.add(card.dataset.ptab);
    setDirty(true);
  });
  productsPage.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-ptab-show]');
    if (tab) showProductTab(tab.dataset.ptabShow);
  });
  productsPage.querySelector('[data-action="discard-product"]').addEventListener('click', () => {
    if (editor.id && confirm('Discard your unsaved changes to this product?')) openProduct(editor.id);
  });
  showProductTab(productTab);
  productsPage.querySelectorAll('[data-action="save-product"]').forEach(btn => {
    btn.addEventListener('click', () => busy(btn, saveProduct));
  });
  $('productTabs').addEventListener('click', onProductTabClick);
  bindToggle($('prodReleased'), (on) => {
    $('prodStageGroup').hidden = on;
    setDirty(true);
  });
  $('plansBody').addEventListener('click', onPlansClick);
  $('plansBody').addEventListener('change', onPlansChange);
  $('addPlanBtn').addEventListener('click', addPlan);
  $('importPricesBtn').addEventListener('click', importLegacyPlans);
  $('stepsList').addEventListener('click', onStepsClick);
  $('addStepBtn').addEventListener('click', addStep);
  $('dlFile').addEventListener('change', syncDownloadButton);
  $('dlSaveBtn').addEventListener('click', saveDownload);
  $('dlCancelBtn').addEventListener('click', () => { if (uploadTask) uploadTask.cancel(); });
  $('dlRemoveBtn').addEventListener('click', () => busy($('dlRemoveBtn'), removeDownload));
  $('upSaveBtn').addEventListener('click', publishUpdate);
  $('upCancelBtn').addEventListener('click', () => { if (updateTask) updateTask.cancel(); });
  $('upRemoveBtn').addEventListener('click', () => busy($('upRemoveBtn'), removeUpdate));

  // Key stock
  $('stockProduct').addEventListener('change', () => fillPlanSelect($('stockPlan'), $('stockProduct').value, false));
  $('stockAddBtn').addEventListener('click', () => busy($('stockAddBtn'), addKeys));
  $('stockFilterProduct').addEventListener('change', () => { fillStockFilterPlans(); renderStock(); });
  $('stockFilterPlan').addEventListener('change', renderStock);
  $('stockFilterStatus').addEventListener('change', renderStock);
  $('stockExportBtn').addEventListener('click', exportAvailableKeys);
  $('stockBody').addEventListener('click', onStockClick);

  // Orders
  $('orderFilterStatus').addEventListener('change', renderOrders);
  $('orderSearch').addEventListener('input', renderOrders);
  $('ordersBody').addEventListener('click', onOrdersClick);
  $('ordersRefreshBtn').addEventListener('click', () => busy($('ordersRefreshBtn'), async () => {
    await loadOrders(true);
    renderOrders();
    renderOverview();
  }));
  $('ordersMoreBtn').addEventListener('click', () => busy($('ordersMoreBtn'), async () => {
    await loadOrders(false);
    renderOrders();
    renderOverview();
  }));
  $('orderOpenBtn').addEventListener('click', openOrderModal);
  $('orderProduct').addEventListener('change', () => fillPlanSelect($('orderPlan'), $('orderProduct').value, true));
  $('orderForm').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('orderSubmitBtn'), createOrder);
  });
  $('orderAnotherBtn').addEventListener('click', () => { resetOrderForm(); $('orderEmail').focus(); });
  $('orderResultKey').addEventListener('click', () => copyKey($('orderResultKey').dataset.key));

  // Discount codes
  bindToggle($('codeActive'));
  $('codeSaveBtn').addEventListener('click', () => busy($('codeSaveBtn'), saveCode));
  $('codeCancelBtn').addEventListener('click', () => { resetCodeForm(); setMsg($('codeMsg'), ''); });
  $('codeCode').addEventListener('input', () => {
    const el = $('codeCode');
    const upper = el.value.toUpperCase();
    if (upper !== el.value) el.value = upper;
  });
  $('codesBody').addEventListener('click', onCodesClick);

  // Status
  $('cheatStatusSelect').addEventListener('change', syncDaysField);
  $('saveStatusBtn').addEventListener('click', () => busy($('saveStatusBtn'), saveStatus));
  $('addIncidentBtn').addEventListener('click', () => busy($('addIncidentBtn'), addIncident));
  $('incidentsBody').addEventListener('click', onIncidentsClick);

  // Customers
  $('custSearchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('custSearchBtn'), searchKeys);
  });
  $('custResults').addEventListener('click', onCustomersClick);
  $('custResults').addEventListener('submit', onCustomersSubmit);
  $('addAllForm').addEventListener('submit', (e) => {
    e.preventDefault();
    askAddAll();
  });
  $('addAllGoBtn').addEventListener('click', () => busy($('addAllGoBtn'), addTimeToAll));
  $('addAllCancelBtn').addEventListener('click', () => { closeAddAll(); $('addAllBtn').focus(); });
  $('genOpenBtn').addEventListener('click', async () => {
    const tools = await accountPage();
    if (tools) tools.openGenerate();
  });

  // Emails
  $('emailTests').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-template]');
    if (btn && !btn.disabled) sendTestEmail(btn.dataset.template);
  });

  window.addEventListener('beforeunload', (e) => {
    if (editor.dirty || uploadTask || updateTask) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

/* Drag and drop for the program update: dropping an .exe anywhere on the
   card puts it in the file field, as if it had been chosen there. */
(function setUpUpdateDrop() {
  const card = $('updateCard');
  const zone = $('upDrop');
  if (!card || !zone) return;
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  card.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; zone.classList.add('is-over'); });
  card.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  card.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) zone.classList.remove('is-over'); });
  card.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    zone.classList.remove('is-over');
    const file = e.dataTransfer.files[0];
    if (!file) return;
    if (!/.exe$/i.test(file.name)) { setMsg($('upMsg'), 'Drop the .exe file, not ' + file.name + '.', 'error'); return; }
    const list = new DataTransfer();
    list.items.add(file);
    $('upFile').files = list.files;
    $('upFile').dispatchEvent(new Event('change', { bubbles: true }));
    zone.textContent = file.name + ' (' + fmtSize(file.size) + ') is ready. Enter the version, then Publish update.';
    $('upVersion').focus();
  });
})();
