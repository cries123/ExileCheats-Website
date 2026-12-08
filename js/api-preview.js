/* ============================================================
   Exile Cheats — preview answers for js/api.js.
   Only loaded in preview mode (localhost with ?preview=1). Nothing
   is sent anywhere: the sample keys, orders and download below are
   kept in this tab's sessionStorage, so linking a key or resetting
   an HWID visibly changes the dashboard until the tab is closed.
   To start again run sessionStorage.removeItem('exile:apiPreview:v1').

   Keys to try in "Link a key" (any other key of 8+ characters links
   as an active 7-day key):
     …TAKEN…    answers "linked to another account"
     …MISSING…  answers "doesn't exist"
     …BANNED…   links a banned key
     …UNKNOWN…  links a key whose status can't be read
   Discount code to try at checkout: PREVIEW10 (10% off).

   Admin key tools (Customers page) in preview:
     search an order number (EX-7K2M9QF4, EX-3T8WN5RA), any email,
     a key, or any username: emails and usernames all answer with
     the sample account's keys. EXILE-PRVW4-RESEL-5M2KD-H8QTN is a
     reseller key that isn't linked to an account. A query with
     "nobody" in it finds nothing.
   ============================================================ */
import { ApiError } from './api.js';
import { DEFAULT_CATALOG } from './catalog.js';

const STORE_KEY = 'exile:apiPreview:v1';
const DAY = 86400000;
const RESET_GAP_DAYS = 30;

const HOUR = 3600000;
const PREVIEW_CUSTOMER = { uid: 'u_preview', email: 'you@example.com', name: 'PreviewPlayer' };

const iso = (ms) => new Date(ms).toISOString();
const fail = (code, message) => { throw new ApiError(code, message); };
const pause = () => new Promise(resolve => setTimeout(resolve, 350));

function seed() {
  const now = Date.now();
  return {
    keys: [
      {
        key: 'EXILE-PRVW1-ACTIV-7K2M9-QF4XD', productId: 'exile-rr', planDays: 30, source: 'purchase',
        linkedAt: iso(now - 12 * DAY), state: 'active', expiresAt: iso(now + 18 * DAY + 5 * 3600000),
        hwidBound: true, nextResetAt: null, keyauthUser: 'PRVW1ACTIV', resetCount: 0,
        staffChanges: [{ at: iso(now - 3 * DAY), kind: 'time-added', amount: 2, unit: 'days' }],
        log: [{ at: iso(now - 3 * DAY), action: 'add-time', amount: 2, unit: 'days', reason: 'Exile RR was Updating for two days.', by: 'admin' }]
      },
      {
        key: 'EXILE-PRVW2-FRESH-3H8TN-W6RLC', productId: 'exile-rr', planDays: 7, source: 'purchase',
        linkedAt: iso(now - 2 * DAY), state: 'unused', expiresAt: null,
        hwidBound: false, nextResetAt: null, keyauthUser: '', resetCount: 0, staffChanges: [], log: []
      },
      {
        key: 'EXILE-PRVW3-ENDED-9D5VB-J2YPA', productId: 'exile-rr', planDays: 1, source: 'linked',
        linkedAt: iso(now - 21 * DAY), state: 'expired', expiresAt: iso(now - 20 * DAY),
        hwidBound: true, nextResetAt: iso(now + 9 * DAY), keyauthUser: 'PRVW3ENDED', resetCount: 1, staffChanges: [], log: []
      }
    ],
    // Keys KeyAuth knows about that no account on the site has linked (a reseller's key, say).
    unlinked: [
      {
        key: 'EXILE-PRVW4-RESEL-5M2KD-H8QTN', productId: 'exile-rr', planDays: 7, source: 'linked', linkedAt: null,
        state: 'active', expiresAt: iso(now + 4 * DAY + 7 * HOUR), hwidBound: true, nextResetAt: null,
        keyauthUser: 'PRVW4RESEL', resetCount: 0, staffChanges: [], log: []
      }
    ],
    orders: [
      {
        id: 'EX-7K2M9QF4', productId: 'exile-rr', planId: '7d', planDays: 7, price: 13.49, discountCode: 'PREVIEW10',
        key: 'EXILE-PRVW2-FRESH-3H8TN-W6RLC', status: 'delivered', createdAt: iso(now - 2 * DAY)
      },
      {
        id: 'EX-3T8WN5RA', productId: 'exile-rr', planId: '30d', planDays: 30, price: 29.99, discountCode: null,
        key: 'EXILE-PRVW1-ACTIV-7K2M9-QF4XD', status: 'delivered', createdAt: iso(now - 12 * DAY)
      }
    ],
    files: [
      { productId: 'exile-rr', version: '1.4', fileName: 'ExileRR-1.4.zip', size: 18874368, updatedAt: iso(now - 5 * DAY) }
    ]
  };
}

function load() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(STORE_KEY));
    if (stored && Array.isArray(stored.keys)) {
      if (!Array.isArray(stored.unlinked)) stored.unlinked = [];   // saved before the staff tools existed
      return stored;
    }
  } catch (e) { /* unreadable: start from the samples */ }
  const fresh = seed();
  save(fresh);
  return fresh;
}
function save(state) { sessionStorage.setItem(STORE_KEY, JSON.stringify(state)); }

// A running key runs out on its own, exactly as the real server would report it.
function settle(state) {
  const now = Date.now();
  [...state.keys, ...(state.unlinked || [])].forEach(k => {
    if (k.state === 'active' && k.expiresAt && new Date(k.expiresAt).getTime() <= now) k.state = 'expired';
    if (k.nextResetAt && new Date(k.nextResetAt).getTime() <= now) k.nextResetAt = null;
  });
  return state;
}

// What a customer is shown: never the staff log, its reasons, or KeyAuth's user name.
const CUSTOMER_FIELDS = ['key', 'productId', 'planDays', 'source', 'linkedAt', 'state', 'expiresAt', 'hwidBound', 'nextResetAt'];
function customerKey(k) {
  const out = {};
  CUSTOMER_FIELDS.forEach(f => { out[f] = k[f] ?? null; });
  out.staffChanges = (k.staffChanges || []).slice(0, 5);
  return out;
}

const usable = (k) => k.state !== 'expired' && k.state !== 'banned';
const downloadsFor = (state) => state.files.map(f => ({
  ...f,
  allowed: state.keys.some(k => k.productId === f.productId && usable(k))
}));

const cleanKey = (value) => String(value || '').trim();
const longDate = (isoDate) => new Date(isoDate).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

function findPlan(productId, planId) {
  const product = DEFAULT_CATALOG[productId];
  const plan = product && product.plans.find(p => p.id === planId);
  if (!product || !plan) fail('not-found', 'That product or plan doesn’t exist.');
  return { product, plan };
}

const PREVIEW_CODES = { PREVIEW10: 10 };
function priceWithCode(code, productId, planId) {
  const { plan } = findPlan(productId, planId);
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) fail('invalid', 'Enter a discount code.');
  const percent = PREVIEW_CODES[clean];
  if (!percent) fail('not-found', 'That code isn’t valid.');
  return { code: clean, percent, price: plan.price, finalPrice: Math.round(plan.price * (100 - percent)) / 100 };
}

const newOrderId = () => 'EX-' + Array.from({ length: 8 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
const newKey = () => 'EXILE-PRVW' + Math.floor(Math.random() * 9 + 1) + '-' +
  Array.from({ length: 3 }, () => Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, 'X')).join('-');

const handlers = {
  'send-verification': () => ({}),
  'send-password-reset': () => ({}),

  me() {
    const state = settle(load());
    save(state);
    return { keys: state.keys.map(customerKey), orders: state.orders, downloads: downloadsFor(state) };
  },

  'link-key'({ key }) {
    const value = cleanKey(key);
    if (!value) fail('invalid', 'Enter a license key.');
    const state = settle(load());
    if (state.keys.some(k => k.key.toLowerCase() === value.toLowerCase())) fail('conflict', 'That key is already on your account.');
    const upper = value.toUpperCase();
    if (upper.includes('TAKEN')) fail('conflict', 'That key is linked to another account.');
    if (upper.includes('MISSING') || value.length < 8) fail('not-found', 'That key doesn’t exist. Check it and try again.');

    const now = Date.now();
    const linked = {
      key: value, productId: 'exile-rr', planDays: 7, source: 'linked', linkedAt: iso(now),
      state: 'active', expiresAt: iso(now + 7 * DAY), hwidBound: true, nextResetAt: null,
      keyauthUser: value.replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase(), resetCount: 0, staffChanges: [], log: []
    };
    if (upper.includes('BANNED')) Object.assign(linked, { state: 'banned', expiresAt: null });
    if (upper.includes('UNKNOWN')) Object.assign(linked, { state: 'unknown', planDays: null, expiresAt: null, hwidBound: false });
    state.keys.unshift(linked);
    save(state);
    return { key: customerKey(linked) };
  },

  'hwid-reset'({ key }) {
    const value = cleanKey(key);
    const state = settle(load());
    const found = state.keys.find(k => k.key === value);
    if (!found) fail('not-found', 'That key isn’t on your account.');
    if (found.nextResetAt) fail('rate-limited', `This key was already reset in the last ${RESET_GAP_DAYS} days. The next reset is available ${longDate(found.nextResetAt)}.`);
    if (!found.hwidBound) fail('conflict', 'This key isn’t linked to a PC yet, so there is nothing to reset.');
    found.hwidBound = false;
    found.nextResetAt = iso(Date.now() + RESET_GAP_DAYS * DAY);
    found.resetCount = (found.resetCount || 0) + 1;
    save(state);
    return { key: customerKey(found) };
  },

  download({ productId }) {
    const state = settle(load());
    const file = downloadsFor(state).find(f => f.productId === productId);
    if (!file) fail('not-found', 'There is no download for that product yet.');
    if (!file.allowed) fail('forbidden', 'You need an active key for this product to download it.');
    // Preview has no file to hand out: the address only moves the page to itself.
    return { url: '#preview-download', fileName: file.fileName };
  },

  'check-code'({ code, productId, planId }) {
    return priceWithCode(code, productId, planId);
  },

  checkout({ productId, planId, code }) {
    findPlan(productId, planId);
    if (code) priceWithCode(code, productId, planId);
    fail('not-configured', 'Online checkout isn’t open yet.');
  },

  'delete-account'() {
    sessionStorage.removeItem(STORE_KEY);
    return {};
  },

  // Admin endpoints: enough for the admin panel's forms to be tried in preview.
  'admin-create-order'({ email, productId, planId, code, pricePaid }) {
    if (!String(email || '').includes('@')) fail('invalid', 'Enter the customer’s email address.');
    const { plan } = findPlan(productId, planId);
    const discount = code ? priceWithCode(code, productId, planId) : null;
    const price = pricePaid != null && pricePaid !== '' ? Number(pricePaid) : (discount ? discount.finalPrice : plan.price);
    const now = Date.now();
    const key = newKey();
    const order = {
      id: newOrderId(), productId, planId, planDays: plan.days, price, discountCode: discount ? discount.code : null,
      key, status: 'delivered', createdAt: iso(now)
    };
    const state = settle(load());
    state.orders.unshift(order);
    state.keys.unshift({
      key, productId, planDays: plan.days, source: 'purchase', linkedAt: iso(now),
      state: 'unused', expiresAt: null, hwidBound: false, nextResetAt: null,
      keyauthUser: '', resetCount: 0, staffChanges: [], log: []
    });
    save(state);
    return { order };
  },

  'admin-resend-delivery'({ orderId }) {
    if (!load().orders.some(o => o.id === orderId)) fail('not-found', 'That order doesn’t exist.');
    return {};
  },

  'admin-test-email'({ template }) {
    if (!['verify', 'reset', 'delivery'].includes(template)) fail('invalid', 'Pick an email to send.');
    return {};
  },

  // ---- Staff key tools (admin panel, Customers page) ----
  'admin-key-lookup'({ query }) {
    const q = String(query || '').trim();
    if (q.length < 2) fail('invalid', 'Enter an order number, email, key or username.');
    const state = settle(load());
    save(state);
    const lower = q.toLowerCase();
    if (lower.includes('nobody')) return { matches: [] };
    const onAccount = (k) => ({ customer: { ...PREVIEW_CUSTOMER }, key: staffKey(k, state, true) });

    if (/^EX-[A-Z0-9]{8}$/i.test(q)) {
      const order = state.orders.find(o => o.id.toLowerCase() === lower);
      const k = order && state.keys.find(x => x.key === order.key);
      return { matches: k ? [onAccount(k)] : [] };
    }
    const exact = (list) => list.find(k => k.key.toLowerCase() === lower);
    const linked = exact(state.keys);
    if (linked) return { matches: [onAccount(linked)] };
    const loose = exact(state.unlinked);
    if (loose) return { matches: [{ customer: null, key: staffKey(loose, state, false) }] };
    if (EMAIL_LIKE.test(q)) {
      return { matches: state.keys.map(k => ({ customer: { ...PREVIEW_CUSTOMER, email: q }, key: staffKey(k, state, true) })) };
    }
    if (/^[A-Za-z0-9_]{3,24}$/.test(q)) {
      return { matches: state.keys.map(k => ({ customer: { ...PREVIEW_CUSTOMER, name: q }, key: staffKey(k, state, true) })) };
    }
    return { matches: [] };
  },

  'admin-key-action'({ key, action, amount, unit, reason }) {
    const why = staffReason(reason);
    if (!STAFF_ACTIONS.includes(action)) fail('invalid', 'Pick what to do with the key.');
    const state = settle(load());
    const value = cleanKey(key).toLowerCase();
    const k = state.keys.find(x => x.key.toLowerCase() === value);
    const loose = k ? null : state.unlinked.find(x => x.key.toLowerCase() === value);
    const target = k || loose;
    if (!target) fail('not-found', 'KeyAuth has no key like that.');
    if (target.state === 'unknown') fail('upstream', 'KeyAuth didn’t answer for this key. Try again in a minute.');
    const now = Date.now();
    let n = null, u = null;

    if (action === 'reset-hwid') {
      if (!target.hwidBound) fail('invalid', 'This key isn’t locked to a PC, so there is nothing to reset.');
      target.hwidBound = false;   // a staff reset doesn't use up the customer's own 30-day reset
    } else if (action === 'add-time' || action === 'remove-time') {
      u = action === 'add-time' ? 'days' : unit;
      if (u !== 'days' && u !== 'hours') fail('invalid', 'Pick days or hours.');
      const max = u === 'days' ? 365 : 8760;
      n = Number(amount);
      if (!Number.isInteger(n) || n < 1 || n > max) fail('invalid', `Enter a whole number of ${u} from 1 to ${max}.`);
      if (target.state === 'unused') fail('invalid', 'This key hasn’t been started yet, so it has no end date to change.');
      const ms = n * (u === 'days' ? DAY : HOUR);
      const ends = target.expiresAt ? new Date(target.expiresAt).getTime() : now;
      if (action === 'add-time') {
        target.expiresAt = iso(Math.max(ends, now) + ms);
        if (target.state === 'expired') target.state = 'active';
        if (target.state === 'banned' && target.stateBeforeBan === 'expired') target.stateBeforeBan = 'active';
      } else {
        if (target.state === 'expired') fail('invalid', 'This key has already run out, so there is no time to remove.');
        target.expiresAt = iso(ends - ms);
      }
    } else if (action === 'ban') {
      if (target.state === 'banned') fail('invalid', 'This key is already banned.');
      if (target.state === 'unused') fail('invalid', 'This key hasn’t been started yet, so KeyAuth has no user to ban. Delete the key in KeyAuth instead.');
      target.stateBeforeBan = target.state;
      target.state = 'banned';
    } else {
      if (target.state !== 'banned') fail('invalid', 'This key isn’t banned.');
      target.state = target.stateBeforeBan || 'active';
      delete target.stateBeforeBan;
    }

    recordStaff(target, action, n, u, why, now);
    settle(state);
    save(state);
    return { key: staffKey(target, state, Boolean(k)) };
  },

  'admin-add-time-all'({ days, reason }) {
    const why = staffReason(reason);
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 30) fail('invalid', 'Enter a whole number of days from 1 to 30.');
    const state = settle(load());
    const now = Date.now();
    [...state.keys, ...state.unlinked].filter(k => k.state === 'active' && k.expiresAt).forEach(k => {
      k.expiresAt = iso(new Date(k.expiresAt).getTime() + n * DAY);
      recordStaff(k, 'add-time', n, 'days', why, now);
    });
    save(state);
    return {};
  }
};

const STAFF_ACTIONS = ['reset-hwid', 'add-time', 'remove-time', 'ban', 'unban'];
const STAFF_KINDS = { 'reset-hwid': 'hwid-reset', 'add-time': 'time-added', 'remove-time': 'time-removed', ban: 'banned', unban: 'unbanned' };
const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function staffReason(reason) {
  const why = String(reason || '').trim();
  if (why.length < 3 || why.length > 300) fail('invalid', 'Give a reason of 3 to 300 characters. Customers never see it.');
  return why;
}

function recordStaff(k, action, amount, unit, reason, now) {
  k.log = [{ at: iso(now), action, amount, unit, reason, by: 'admin (preview)' }, ...(k.log || [])].slice(0, 10);
  k.staffChanges = [{ at: iso(now), kind: STAFF_KINDS[action], amount, unit }, ...(k.staffChanges || [])].slice(0, 5);
}

// The key as staff see it: everything the customer sees, plus who it is in KeyAuth and what staff did.
function staffKey(k, state, linked) {
  const order = state.orders.find(o => o.key === k.key);
  return {
    ...customerKey(k),
    linked,
    keyauthUser: k.keyauthUser || '',
    resetCount: k.resetCount || 0,
    orderId: order ? order.id : null,
    log: (k.log || []).slice(0, 10)
  };
}

export async function previewApi(name, body = {}) {
  await pause();
  const handler = Object.hasOwn(handlers, name) ? handlers[name] : null;
  if (!handler) fail('not-found', 'That isn’t available.');
  // Hand back a copy, as a real answer would be: callers can't change the stored samples by accident.
  return JSON.parse(JSON.stringify(handler(body || {})));
}
