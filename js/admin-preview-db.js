/* ============================================================
   Exile Cheats — a stand-in for Firestore and Storage, used by the
   staff tools in preview mode only (localhost with ?preview=1).
   It offers the handful of calls js/admin.js makes, keeps the
   documents in this tab's sessionStorage and never goes online.
   Orders come from the preview shop in js/api-preview.js, so an
   order created in preview shows up on the Orders page too.
   To start again run sessionStorage.removeItem('exile:adminPreview:v1').
   ============================================================ */
const STORE_KEY = 'exile:adminPreview:v1';
const SHOP_KEY = 'exile:apiPreview:v1';      // js/api-preview.js keeps its sample shop here
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();

function seed() {
  const now = Date.now();
  const stock = {};
  const add = (planId, n, status = 'available') => {
    for (let i = 0; i < n; i++) {
      const id = 'stk' + Object.keys(stock).length;
      const tail = Math.random().toString(36).slice(2, 7).toUpperCase();
      stock[id] = {
        productId: 'exile-rr', planId, key: `EXILE-${planId.toUpperCase()}-STOCK-${tail}`, status,
        addedAt: iso(now - (i + 2) * DAY), ...(status === 'assigned' ? { orderId: 'EX-OLD00' + i, assignedAt: iso(now - i * DAY) } : {})
      };
    }
  };
  add('1d', 6);
  add('7d', 3);
  add('30d', 9);
  add('7d', 2, 'assigned');
  return {
    catalog: {},
    key_stock: stock,
    discount_codes: {
      PREVIEW10: { percent: 10, label: 'Preview sample code', active: true, uses: 3, maxUses: 0, createdAt: iso(now - 20 * DAY) }
    },
    site: {
      status: { cheatStatus: 'undetected', gameVersion: '2.41', undetectedSince: iso(now - 12 * DAY), updatedAt: iso(now - DAY) }
    },
    incidents: {
      inc1: { title: 'Game patch: offsets updated', description: 'Exile RR works again after today’s game update.', severity: 'resolved', createdAt: iso(now - 6 * DAY) }
    },
    orders: {
      'EX-OTHER001': { uid: 'u_player', email: 'player@example.com', productId: 'exile-rr', planId: '30d', planDays: 30, price: 29.99, discountCode: null, key: 'EXILE-SAMPLE-OTHER-0001', status: 'delivered', createdAt: iso(now - 4 * DAY) },
      'EX-OTHER002': { uid: null, email: 'second@example.com', productId: 'exile-rr', planId: '1d', planDays: 1, price: 5.99, discountCode: null, key: 'EXILE-SAMPLE-OTHER-0002', status: 'delivered', createdAt: iso(now - 9 * DAY) }
    }
  };
}

function load() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE_KEY));
    if (saved && typeof saved === 'object') return saved;
  } catch (e) { /* start again */ }
  const fresh = seed();
  save(fresh);
  return fresh;
}
function save(data) { sessionStorage.setItem(STORE_KEY, JSON.stringify(data)); }

/* The preview shop's own orders (the signed-in preview customer's). */
function shopOrders() {
  try {
    const shop = JSON.parse(sessionStorage.getItem(SHOP_KEY));
    const list = shop && Array.isArray(shop.orders) ? shop.orders : [];
    return Object.fromEntries(list.map(o => [o.id, { ...o, uid: 'u_preview', email: 'you@example.com', id: undefined }]));
  } catch (e) {
    return {};
  }
}

function table(data, name) {
  if (name === 'orders') return { ...(data.orders || {}), ...shopOrders() };
  if (!data[name]) data[name] = {};
  return data[name];
}

const pause = () => new Promise(resolve => setTimeout(resolve, 120));
const copy = (v) => v == null ? v : JSON.parse(JSON.stringify(v));
let autoId = 0;
const newId = () => 'pv' + Date.now().toString(36) + (autoId++).toString(36);

function previewError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

// ---- References ----
export const db = { preview: true };
export const app = { preview: true };
export const collection = (_db, name) => ({ kind: 'collection', name });
export function doc(a, name, id) {
  if (a && a.kind === 'collection') return { kind: 'doc', name: a.name, id: name || newId() };
  return { kind: 'doc', name, id };
}
export const orderBy = (field, dir = 'asc') => ({ kind: 'orderBy', field, dir });
export const limit = (n) => ({ kind: 'limit', n });
export const startAfter = (snap) => ({ kind: 'startAfter', id: snap && snap.id });
export const query = (coll, ...parts) => ({ kind: 'query', name: coll.name, parts });
export const serverTimestamp = () => new Date().toISOString();

// ---- Snapshots ----
function docSnap(ref, data) {
  return { id: ref.id, ref, exists: () => data !== undefined, data: () => copy(data) };
}
function listSnap(docs) {
  return { docs, size: docs.length, empty: docs.length === 0, forEach: (fn) => docs.forEach(fn) };
}

// ---- Reads ----
export async function getDoc(ref) {
  await pause();
  return docSnap(ref, table(load(), ref.name)[ref.id]);
}

export async function getDocs(target) {
  await pause();
  const name = target.name;
  let rows = Object.entries(table(load(), name)).map(([id, data]) => ({ id, data }));
  const parts = target.kind === 'query' ? target.parts : [];
  for (const p of parts.filter(x => x.kind === 'orderBy')) {
    rows.sort((a, b) => {
      const x = String(a.data[p.field] ?? '');
      const y = String(b.data[p.field] ?? '');
      return p.dir === 'desc' ? y.localeCompare(x) : x.localeCompare(y);
    });
  }
  const after = parts.find(x => x.kind === 'startAfter');
  if (after) {
    const at = rows.findIndex(r => r.id === after.id);
    rows = at >= 0 ? rows.slice(at + 1) : rows;
  }
  const lim = parts.find(x => x.kind === 'limit');
  if (lim) rows = rows.slice(0, lim.n);
  return listSnap(rows.map(r => docSnap({ kind: 'doc', name, id: r.id }, r.data)));
}

// ---- Writes ----
function writable(name) {
  if (name === 'orders') throw previewError('permission-denied', 'Orders are written by the server only.');
}

function put(data, ref, value, { merge = false } = {}) {
  writable(ref.name);
  const t = table(data, ref.name);
  t[ref.id] = merge && t[ref.id] ? { ...t[ref.id], ...copy(value) } : copy(value);
}
function patch(data, ref, value) {
  writable(ref.name);
  const t = table(data, ref.name);
  if (!t[ref.id]) throw previewError('not-found', 'No document to update.');
  t[ref.id] = { ...t[ref.id], ...copy(value) };
}
function drop(data, ref) {
  writable(ref.name);
  delete table(data, ref.name)[ref.id];
}

export async function setDoc(ref, value, options) { await pause(); const d = load(); put(d, ref, value, options); save(d); }
export async function updateDoc(ref, value) { await pause(); const d = load(); patch(d, ref, value); save(d); }
export async function deleteDoc(ref) { await pause(); const d = load(); drop(d, ref); save(d); }

export function writeBatch() {
  const ops = [];
  return {
    set: (ref, value, options) => { ops.push(d => put(d, ref, value, options)); },
    update: (ref, value) => { ops.push(d => patch(d, ref, value)); },
    delete: (ref) => { ops.push(d => drop(d, ref)); },
    async commit() { await pause(); const d = load(); ops.forEach(op => op(d)); save(d); }
  };
}

export async function runTransaction(_db, fn) {
  await pause();
  const d = load();
  const ops = [];
  const tx = {
    get: async (ref) => docSnap(ref, table(d, ref.name)[ref.id]),
    set: (ref, value, options) => { ops.push(x => put(x, ref, value, options)); return tx; },
    update: (ref, value) => { ops.push(x => patch(x, ref, value)); return tx; },
    delete: (ref) => { ops.push(x => drop(x, ref)); return tx; }
  };
  const result = await fn(tx);
  ops.forEach(op => op(d));
  save(d);
  return result;
}

// ---- Storage: pretends to upload, nothing leaves the browser ----
export const getStorage = () => ({ preview: true });
export const ref = (_storage, path) => ({ fullPath: path });
export async function deleteObject() { await pause(); }

export function uploadBytesResumable(_ref, file) {
  const total = file.size || 1;
  let sent = 0;
  let timer = 0;
  let cancelled = false;
  const listeners = [];
  const task = {
    on(_event, next, error, complete) {
      listeners.push({ next, error, complete });
      const tick = () => {
        if (cancelled) return;
        sent = Math.min(total, sent + Math.ceil(total / 8));
        listeners.forEach(l => l.next && l.next({ bytesTransferred: sent, totalBytes: total }));
        if (sent >= total) listeners.forEach(l => l.complete && l.complete());
        else timer = setTimeout(tick, 150);
      };
      timer = setTimeout(tick, 150);
    },
    cancel() {
      cancelled = true;
      clearTimeout(timer);
      listeners.forEach(l => l.error && l.error(previewError('storage/canceled', 'Upload cancelled.')));
    }
  };
  return task;
}
