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
   ============================================================ */
import { ApiError } from './api.js';
import { DEFAULT_CATALOG } from './catalog.js';

const STORE_KEY = 'exile:apiPreview:v1';
const DAY = 86400000;
const RESET_GAP_DAYS = 30;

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
        hwidBound: true, nextResetAt: null
      },
      {
        key: 'EXILE-PRVW2-FRESH-3H8TN-W6RLC', productId: 'exile-rr', planDays: 7, source: 'purchase',
        linkedAt: iso(now - 2 * DAY), state: 'unused', expiresAt: null,
        hwidBound: false, nextResetAt: null
      },
      {
        key: 'EXILE-PRVW3-ENDED-9D5VB-J2YPA', productId: 'exile-rr', planDays: 1, source: 'linked',
        linkedAt: iso(now - 21 * DAY), state: 'expired', expiresAt: iso(now - 20 * DAY),
        hwidBound: true, nextResetAt: iso(now + 9 * DAY)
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
    if (stored && Array.isArray(stored.keys)) return stored;
  } catch (e) { /* unreadable: start from the samples */ }
  const fresh = seed();
  save(fresh);
  return fresh;
}
function save(state) { sessionStorage.setItem(STORE_KEY, JSON.stringify(state)); }

// A running key runs out on its own, exactly as the real server would report it.
function settle(state) {
  const now = Date.now();
  state.keys.forEach(k => {
    if (k.state === 'active' && k.expiresAt && new Date(k.expiresAt).getTime() <= now) k.state = 'expired';
    if (k.nextResetAt && new Date(k.nextResetAt).getTime() <= now) k.nextResetAt = null;
  });
  return state;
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
    return { keys: state.keys, orders: state.orders, downloads: downloadsFor(state) };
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
      state: 'active', expiresAt: iso(now + 7 * DAY), hwidBound: true, nextResetAt: null
    };
    if (upper.includes('BANNED')) Object.assign(linked, { state: 'banned', expiresAt: null });
    if (upper.includes('UNKNOWN')) Object.assign(linked, { state: 'unknown', planDays: null, expiresAt: null, hwidBound: false });
    state.keys.unshift(linked);
    save(state);
    return { key: linked };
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
    save(state);
    return { key: found };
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
      state: 'unused', expiresAt: null, hwidBound: false, nextResetAt: null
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
  }
};

export async function previewApi(name, body = {}) {
  await pause();
  const handler = Object.hasOwn(handlers, name) ? handlers[name] : null;
  if (!handler) fail('not-found', 'That isn’t available.');
  // Hand back a copy, as a real answer would be: callers can't change the stored samples by accident.
  return JSON.parse(JSON.stringify(handler(body || {})));
}
