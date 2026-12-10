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

   Staff in preview (who is signed in decides what the staff
   endpoints allow, as the real server does):
     staff@…    the owner: everything, including the Staff page
     support@…, mod@…, manager@…  the Support, Moderator and
                Manager roles
     anyone added on the Staff page gets their role from there.
   Adding someone whose email contains "nobody" answers "no such
   account". The team is kept in sessionStorage too; to start again
   run sessionStorage.removeItem('exile:apiPreviewTeam:v1').
   ============================================================ */
import { ApiError } from './api.js';
import { previewSend, previewClose, listPreviewChats } from './chat-preview-store.js';
import { DEFAULT_CATALOG } from './catalog.js';
import { DEFAULT_ROLES, PERMISSIONS } from './staff-permissions.js';
import { salesSummary, SALES_WINDOWS } from './sales-summary.js';

const STORE_KEY = 'exile:apiPreview:v1';
const DAY = 86400000;
const RESET_GAP_DAYS = 30;

const HOUR = 3600000;
const NOTES_KEY = 'exile:apiPreviewNotes:v1';
const loadNotes = () => { try { return JSON.parse(sessionStorage.getItem(NOTES_KEY)) || {}; } catch { return {}; } };
const PREVIEW_REVIEWS = [
  { stars: 5, text: 'Setup took five minutes with the wizard. ESP is clean and the menu is easy to use.', product: 'Exile RR', createdAt: new Date(Date.now() - 2 * 86400000).toISOString() }
];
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
      { productId: 'exile-rr', kind: 'loader', version: '1.1.0', fileName: 'ExileRR.exe', size: 1201664, updatedAt: iso(now - 2 * DAY) },
      { productId: 'exile-rr', kind: 'zip', version: '1.4', fileName: 'ExileRR-1.4.zip', size: 18874368, updatedAt: iso(now - 5 * DAY) }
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
    const profile = {
      createdAt: new Date(Date.now() - 21 * DAY).toISOString(),
      discord: state.discord || null,
      reviews: PREVIEW_REVIEWS,
      reviewCount: PREVIEW_REVIEWS.length,
      reviewAverage: PREVIEW_REVIEWS.reduce((n, r) => n + r.stars, 0) / PREVIEW_REVIEWS.length
    };
    return { keys: state.keys.map(customerKey), orders: state.orders, downloads: downloadsFor(state), staff: previewStaff(), profile };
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

  // The Download page: a preview key that isn't expired or banned gets the loader.
  'update-download'({ key }) {
    const state = settle(load());
    const found = state.keys.find(k => k.key === cleanKey(key) && k.productId === 'exile-rr');
    if (!found || !usable(found)) fail('forbidden', 'That key can’t download updates. It may have expired or been banned. Check it at exilecheats.net/dashboard.');
    const loader = state.files.find(f => f.kind === 'loader');
    if (!loader) fail('not-found', 'No update has been published yet.');
    return { version: loader.version, url: '#preview-download', fileName: loader.fileName, hash: '0'.repeat(64), size: loader.size, changelog: 'Preview build.', expiresAt: new Date(Date.now() + 300000).toISOString() };
  },

  download({ productId, kind }) {
    const state = settle(load());
    const file = downloadsFor(state).find(f => f.productId === productId && (f.kind || 'zip') === (kind || 'zip'));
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
    need('orders.manage');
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
    need('orders.manage');
    if (!load().orders.some(o => o.id === orderId)) fail('not-found', 'That order doesn’t exist.');
    return {};
  },

  'admin-test-email'({ template }) {
    need('owner');
    if (!['verify', 'reset', 'delivery'].includes(template)) fail('invalid', 'Pick an email to send.');
    return {};
  },

  // ---- Staff key tools (admin panel, Customers page) ----
  'admin-key-lookup'({ query }) {
    need('customers.view');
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
    if (!STAFF_ACTIONS.includes(action)) fail('invalid', 'Pick what to do with the key.');
    need(ACTION_NEEDS[action]);
    const why = staffReason(reason);
    if (action === 'add-time' && mustAsk('add-time')) {
      const n = Number(amount);
      if (!Number.isInteger(n) || n < 1 || n > 365) fail('invalid', 'Enter a whole number of days from 1 to 365.');
      const state = load();
      const k = state.keys.find(x => x.key.toLowerCase() === cleanKey(key).toLowerCase()) || state.unlinked.find(x => x.key.toLowerCase() === cleanKey(key).toLowerCase());
      if (!k) fail('not-found', 'KeyAuth has no key like that.');
      const target = state.keys.includes(k) ? { ...accountTarget(PREVIEW_CUSTOMER.uid), key: k.key } : null;
      const request = askFor('add-time', { key: k.key, amount: n }, why, target, `Add ${n} ${n === 1 ? 'day' : 'days'} to ${k.key}`);
      return { requested: true, request, key: staffKey(k, state, Boolean(target)) };
    }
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
    need('keys.time-all');
    const why = staffReason(reason);
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 30) fail('invalid', 'Enter a whole number of days from 1 to 30.');
    if (mustAsk('add-time-all')) {
      return { requested: true, request: askFor('add-time-all', { days: n }, why, null, `Add ${n} ${n === 1 ? 'day' : 'days'} to every active key`) };
    }
    const state = settle(load());
    const now = Date.now();
    [...state.keys, ...state.unlinked].filter(k => k.state === 'active' && k.expiresAt).forEach(k => {
      k.expiresAt = iso(new Date(k.expiresAt).getTime() + n * DAY);
      recordStaff(k, 'add-time', n, 'days', why, now);
    });
    save(state);
    return {};
  },

  // ---- Live chat (js/chat.js; the pretend replies come from js/chat-preview-store.js) ----
  'chat-send'({ body }) {
    const text = String(body || '').trim();
    if (!text || text.length > 2000) fail('invalid', 'The message isn’t valid.');
    const email = previewEmail();
    if (!email) fail('unauthenticated', 'Sign in to continue.');
    const local = email.split('@')[0];
    previewSend(previewUid(email), text, { email, name: local.charAt(0).toUpperCase() + local.slice(1) });
    return { status: 'open', ticket: (listPreviewChats().find(c => c.uid === previewUid(email)) || {}).ticket || null };
  },

  'chat-close'() {
    const email = previewEmail();
    if (email) previewClose(previewUid(email));
    return {};
  },

  'chat-seen'() {
    return {};
  },

  // Linking Discord: a code is handed out; preview pretends it was typed in Discord at once,
  // so the next /api/me shows the account as linked (see 'me').
  'discord-link'({ action }) {
    const state = load();
    if (action === 'code') {
      const code = Array.from({ length: 8 }, () => '23456789ABCDEFGHJKMNPQRSTUVWXYZ'[Math.floor(Math.random() * 31)]).join('');
      state.discord = { name: 'preview_player', linkedAt: new Date().toISOString() };
      save(state);
      return { code, expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString() };
    }
    if (action === 'unlink') { state.discord = null; save(state); return { unlinked: true }; }
    fail('invalid', 'Unknown action.');
  },

  // Sales totals: the preview customer's orders plus a fixed spread of sample sales over 90 days.
  'staff-sales'({ days }) {
    need('sales.view');
    const window = SALES_WINDOWS.has(Number(days)) ? Number(days) : 30;
    return salesSummary([...load().orders, ...previewSampleSales()], DEFAULT_CATALOG, window);
  },

  'staff-accounts'() {
    need('customers.view');
    // The list's banned is the forum ban; a banned account shows as disabled.
    const accounts = previewAccounts().map(({ ban, forumBanned, ...a }) => ({ ...a, banned: forumBanned }));
    return { accounts, total: accounts.length, truncated: false };
  },

  // ---- Accounts, bans, generated keys and approvals ----
  'staff-search'({ query }) {
    need('customers.view');
    const q = String(query || '').trim().toLowerCase();
    if (q.length < 2) fail('invalid', 'Enter an email, username, key or order number.');
    const state = load();
    const accounts = previewAccounts();
    const hit = accounts.filter(a => a.email.toLowerCase() === q || (a.name && a.name.toLowerCase() === q) || a.uid.toLowerCase() === q);
    const ownsKey = state.keys.some(k => k.key.toLowerCase() === q) || state.orders.some(o => o.id.toLowerCase() === q);
    if (ownsKey) hit.push(accounts.find(a => a.uid === PREVIEW_CUSTOMER.uid));
    const loose = state.unlinked.filter(k => k.key.toLowerCase() === q).map(k => k.key);
    return { accounts: [...new Set(hit.filter(Boolean))], keys: loose };
  },

  'staff-account'({ uid }) {
    need('customers.view');
    const account = previewAccounts().find(a => a.uid === uid);
    if (!account) fail('not-found', 'That account no longer exists.');
    const state = load();
    // Every sample account with orders or keys shows that many of the preview customer's,
    // so the counts in the list and on the account page always agree.
    const mine = uid === PREVIEW_CUSTOMER.uid;
    const notes = loadNotes();
    return {
      account: {
        ...account,
        discord: mine ? (state.discord || null) : (account.orders ? { name: account.name.toLowerCase() + '#0420', linkedAt: new Date(Date.now() - 3 * DAY).toISOString() } : null),
        reviewCount: account.orders ? PREVIEW_REVIEWS.length : 0,
        reviewAverage: account.orders ? 5 : 0
      },
      orders: state.orders.slice(0, mine ? state.orders.length : account.orders).map(o => ({ ...o })),
      keys: state.keys.slice(0, mine ? state.keys.length : account.keys).map(k => k.key),
      reviews: account.orders ? PREVIEW_REVIEWS : [],
      note: notes[uid] || null
    };
  },

  'staff-note'({ uid, text }) {
    need('customers.view');
    const clean = String(text ?? '').trim();
    if (clean.length > 2000) fail('invalid', 'A note can be at most 2,000 characters.');
    const notes = loadNotes();
    const staff = previewStaff();
    notes[uid] = clean ? { text: clean, by: staff && staff.owner ? 'staff@example.com' : 'you', at: new Date().toISOString() } : null;
    sessionStorage.setItem(NOTES_KEY, JSON.stringify(notes));
    return { note: notes[uid] };
  },

  'staff-act'(body) {
    const action = String(body.action || '');
    const rule = NEEDS_APPROVAL[action];
    if (!rule || action.startsWith('add-time')) fail('invalid', 'Unknown action.');
    need(rule.act);
    const why = staffReason(body.reason);
    let params;
    let target = null;
    let summary;
    if (action === 'generate') {
      params = previewGenerateParams(body);
      const product = DEFAULT_CATALOG[params.productId];
      if (params.uid) target = accountTarget(params.uid);
      summary = `${params.amount} ${product ? product.name : params.productId} ${findPlan(params.productId, params.planId).plan.days}-day ${params.amount === 1 ? 'key' : 'keys'} ${params.destination === 'stock' ? 'into stock' : `for ${target ? target.email : 'a customer'}`}`;
    } else {
      const account = previewAccounts().find(a => a.uid === body.uid);
      if (!account) fail('not-found', 'That account no longer exists.');
      if (account.staff && action !== 'unban') fail('forbidden', `Staff can't be ${action === 'ban' ? 'banned' : 'deleted'}. Remove them from the Staff page first.`);
      params = { uid: account.uid };
      target = accountTarget(account.uid);
      summary = `${rule.label}: ${account.name ? `${account.name} (${account.email})` : account.email}`;
    }
    if (mustAsk(action)) return { requested: true, request: askFor(action, params, why, target, summary) };
    return { done: true, ...runPreviewAction(action, params, why, previewEmail() || 'preview') };
  },

  'staff-approvals'({ id, decision, note }) {
    const staff = previewStaff();
    if (!staff) fail('forbidden', 'You don’t have access to this.');
    const store = loadAccountsStore();
    const mayDecide = (r) => !mustAsk(r.action);
    const view = (r) => ({ ...r, label: NEEDS_APPROVAL[r.action].label });
    if (id) {
      const r = store.requests.find(x => x.id === id);
      if (!r) fail('not-found', 'That request no longer exists.');
      if (r.status !== 'pending') fail('invalid', 'Someone already decided that request.');
      if (!mayDecide(r)) fail('forbidden', 'Your role can’t approve this kind of request.');
      if (r.byUid === previewUid(previewEmail()) && !staff.owner) fail('forbidden', 'You can’t approve your own request.');
      if (decision !== 'approve' && decision !== 'reject') fail('invalid', 'Approve or reject.');
      Object.assign(r, { status: decision === 'approve' ? 'approved' : 'rejected', decidedAt: iso(Date.now()), decidedBy: previewEmail(), note: String(note || '').slice(0, 300) });
      if (decision === 'approve') {
        try {
          r.outcome = runPreviewAction(r.action, r.params, r.reason, `${r.by} (approved by ${previewEmail()})`).message;
        } catch (e) {
          r.status = 'failed';
          r.error = e.message;
        }
      }
      saveAccountsStore(loadAccountsStore(), r);
      return { request: view(r) };
    }
    const me = previewUid(previewEmail());
    const all = [...store.requests].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(view);
    return {
      pending: all.filter(r => r.status === 'pending' && mayDecide(r)),
      decided: all.filter(r => r.status !== 'pending' && mayDecide(r)).slice(0, 50),
      mine: all.filter(r => r.byUid === me).slice(0, 50),
      canApprove: Object.keys(NEEDS_APPROVAL).filter(a => !mustAsk(a))
    };
  },


  'staff-chats'({ uid }) {
    need('chat.answer');
    const chats = listPreviewChats();
    const last = (c) => c.messages[c.messages.length - 1];
    if (uid !== undefined) {
      const chat = chats.find(c => c.uid === uid);
      if (!chat) fail('not-found', 'That chat doesn’t exist.');
      return {
        chat: { uid: chat.uid, name: chat.name, email: chat.email, status: chat.status, ticket: chat.ticket },
        messages: chat.messages.map(m => ({ ticket: m.ticket || null, from: m.from, body: m.body, staffName: m.staffName || null, createdAt: iso(m.createdAt) }))
      };
    }
    return {
      chats: chats
        .map(c => ({ uid: c.uid, name: c.name, email: c.email, status: c.status, ticket: c.ticket, lastMessageAt: last(c) ? iso(last(c).createdAt) : null, lastMessage: last(c) ? { from: last(c).from, body: String(last(c).body).slice(0, 140) } : null }))
        .sort((a, b) => String(b.lastMessageAt).localeCompare(String(a.lastMessageAt)))
    };
  },

  // ---- The team (Staff page, owner only) ----
  'staff-list'() {
    need('owner');
    return teamView(loadTeam());
  },

  'staff-save-member'({ email, roleId, grant, revoke, discordId }) {
    need('owner');
    const team = loadTeam();
    const clean = String(email || '').trim().toLowerCase();
    if (!EMAIL_LIKE.test(clean)) fail('invalid', 'Enter the email of their account on the site.');
    if (clean.startsWith('staff@')) fail('invalid', 'That’s your own account. The owner can already do everything.');
    if (clean.includes('nobody')) fail('not-found', 'There’s no account on the site with that email. Ask them to make one first.');
    const role = team.roles.find(r => r.id === roleId);
    if (!role) fail('invalid', 'Choose a role.');
    const discord = discordId === undefined ? undefined : String(discordId || '').trim();
    if (discord && !/^\d{15,22}$/.test(discord)) fail('invalid', 'That isn’t a Discord user ID. It’s a long number: turn on Developer Mode in Discord, right-click the person and choose Copy User ID.');
    const pick = (list) => [...new Set(Array.isArray(list) ? list : [])].filter(p => PERMISSIONS.includes(p));
    const g = pick(grant);
    const r = pick(revoke).filter(p => !g.includes(p));
    let member = team.members.find(m => m.email === clean);
    if (member) Object.assign(member, { roleId: role.id, grant: g, revoke: r });
    else {
      const local = clean.split('@')[0].replace(/[^a-z0-9_]/g, '');
      member = { uid: 'preview-' + local, email: clean, name: local ? local.charAt(0).toUpperCase() + local.slice(1) : '', roleId: role.id, grant: g, revoke: r, addedAt: iso(Date.now()) };
      team.members.push(member);
    }
    if (discord !== undefined) member.discordId = discord;
    saveTeam(team);
    return { member: memberView(member, team) };
  },

  'staff-remove-member'({ uid }) {
    need('owner');
    const team = loadTeam();
    if (!team.members.some(m => m.uid === uid)) fail('not-found', 'That person isn’t on the team.');
    team.members = team.members.filter(m => m.uid !== uid);
    saveTeam(team);
    return {};
  },

  'staff-save-role'({ id, name, permissions }) {
    need('owner');
    const team = loadTeam();
    const clean = String(name || '').trim();
    if (clean.length < 2 || clean.length > 30) fail('invalid', 'Give the role a name of 2 to 30 characters.');
    if (team.roles.some(r => r.id !== id && r.name.toLowerCase() === clean.toLowerCase())) fail('conflict', 'There is already a role with that name.');
    const perms = [...new Set(Array.isArray(permissions) ? permissions : [])].filter(p => PERMISSIONS.includes(p));
    let role;
    if (id) {
      role = team.roles.find(r => r.id === id);
      if (!role) fail('not-found', 'That role doesn’t exist any more.');
      Object.assign(role, { name: clean, permissions: perms });
    } else {
      const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'role';
      role = { id: team.roles.some(r => r.id === slug) ? slug + '-' + Date.now().toString(36) : slug, name: clean, permissions: perms };
      team.roles.push(role);
    }
    saveTeam(team);
    return { role: roleView(role, team) };
  },

  'staff-delete-role'({ id }) {
    need('owner');
    const team = loadTeam();
    const role = team.roles.find(r => r.id === id);
    if (!role) fail('not-found', 'That role doesn’t exist any more.');
    const using = team.members.filter(m => m.roleId === id).length;
    if (using) fail('conflict', `${using === 1 ? '1 person still has' : using + ' people still have'} the ${role.name} role. Give them another role first.`);
    team.roles = team.roles.filter(r => r.id !== id);
    saveTeam(team);
    return {};
  }
};

// ---- Who is signed in to preview, and what they may do ----
const TEAM_KEY = 'exile:apiPreviewTeam:v1';
const PREVIEW_SESSION_KEY = 'exile:forumPreviewUser';   // set by js/forum-data-local.js
const PREFIX_ROLES = { 'support@': 'support', 'mod@': 'moderator', 'manager@': 'manager' };
const ACTION_NEEDS = { 'reset-hwid': 'keys.reset', 'add-time': 'keys.time', 'remove-time': 'keys.time', ban: 'keys.ban', unban: 'keys.ban' };

function seedTeam() {
  return {
    roles: DEFAULT_ROLES.map(r => ({ id: r.id, name: r.name, permissions: [...r.permissions] })),
    members: [
      { uid: 'preview-sam', email: 'sam@example.com', name: 'Sam', roleId: 'moderator', grant: ['customers.view'], revoke: ['forum.ban'], addedAt: iso(Date.now() - 9 * DAY) }
    ]
  };
}
function loadTeam() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(TEAM_KEY));
    if (stored && Array.isArray(stored.roles) && Array.isArray(stored.members)) return stored;
  } catch (e) { /* start from the samples */ }
  const fresh = seedTeam();
  saveTeam(fresh);
  return fresh;
}
function saveTeam(team) { sessionStorage.setItem(TEAM_KEY, JSON.stringify(team)); }

function effective(member, team) {
  const role = team.roles.find(r => r.id === member.roleId);
  const set = new Set(role ? role.permissions : []);
  (member.grant || []).forEach(p => set.add(p));
  (member.revoke || []).forEach(p => set.delete(p));
  return PERMISSIONS.filter(p => set.has(p));
}
const roleView = (role, team) => ({ ...role, members: team.members.filter(m => m.roleId === role.id).length });
function memberView(m, team) {
  const role = team.roles.find(r => r.id === m.roleId);
  return { ...m, roleName: role ? role.name : '', permissions: effective(m, team) };
}
const teamView = (team) => ({ roles: team.roles.map(r => roleView(r, team)), members: team.members.map(m => memberView(m, team)) });

// The same uid js/forum-data-local.js gives a preview account.
const previewUid = (email) => 'u_' + email.toLowerCase().replace(/[^a-z0-9]/g, '_');

function previewEmail() {
  try { return String(sessionStorage.getItem(PREVIEW_SESSION_KEY) || '').toLowerCase(); } catch (e) { return ''; }
}

/* null for a customer, or { owner, roleName, permissions }: the same shape the real /api/me gives. */
function previewStaff() {
  const email = previewEmail();
  if (!email) return null;
  if (email.startsWith('staff@')) return { owner: true, roleName: 'Owner', permissions: [...PERMISSIONS] };
  const team = loadTeam();
  const member = team.members.find(m => m.email === email);
  if (member) {
    const view = memberView(member, team);
    return { owner: false, roleName: view.roleName, permissions: view.permissions };
  }
  const prefix = Object.keys(PREFIX_ROLES).find(p => email.startsWith(p));
  const role = prefix && team.roles.find(r => r.id === PREFIX_ROLES[prefix]);
  return role ? { owner: false, roleName: role.name, permissions: [...role.permissions] } : null;
}

/* The same sample sales on every visit: a small pseudo-random sequence from a fixed seed. */
function previewSampleSales() {
  const plans = [['1d', 1, 5.99], ['7d', 7, 14.99], ['7d', 7, 14.99], ['30d', 30, 29.99]];
  let seed = 7;
  const next = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const out = [];
  for (let day = 0; day < 90; day++) {
    const count = Math.floor(next() * 5);
    for (let i = 0; i < count; i++) {
      const [planId, planDays, price] = plans[Math.floor(next() * plans.length)];
      out.push({ productId: 'exile-rr', planId, planDays, price, status: 'delivered', createdAt: new Date(Date.now() - day * DAY - next() * DAY).toISOString() });
    }
  }
  return out;
}

function need(permission) {
  const staff = previewStaff();
  const ok = staff && (staff.owner || (permission !== 'owner' && staff.permissions.includes(permission)));
  if (!ok) fail('forbidden', permission === 'owner' ? 'Only the owner can do that.' : 'You don’t have access to this.');
}

const STAFF_ACTIONS = ['reset-hwid', 'add-time', 'remove-time', 'ban', 'unban'];
const STAFF_KINDS = { 'reset-hwid': 'hwid-reset', 'add-time': 'time-added', 'remove-time': 'time-removed', ban: 'banned', unban: 'unbanned' };
const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function staffReason(reason) {
  const why = String(reason || '').trim();
  if (why.length < 3 || why.length > 300) fail('invalid', 'Give a reason of 3 to 300 characters. Customers never see it.');
  return why;
}

function recordStaff(k, action, amount, unit, reason, now) {
  k.log = [{ at: iso(now), action, amount, unit, reason, by: previewEmail() || 'preview' }, ...(k.log || [])].slice(0, 10);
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

// ---- Preview accounts, bans and approval requests (sessionStorage) ----
const ACCOUNTS_KEY = 'exile:apiPreviewAccounts:v1';
const NEEDS_APPROVAL = {
  ban: { act: 'accounts.ban', approve: 'approve.bans', label: 'Ban account' },
  unban: { act: 'accounts.ban', approve: 'approve.bans', label: 'Unban account' },
  delete: { act: 'accounts.delete', approve: 'approve.accounts', label: 'Delete account' },
  generate: { act: 'keys.generate', approve: 'approve.keys', label: 'Generate keys' },
  'add-time': { act: 'keys.time', approve: 'approve.time', label: 'Add time' },
  'add-time-all': { act: 'keys.time-all', approve: 'approve.time', label: 'Add time to every active key' }
};

function loadAccountsStore() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(ACCOUNTS_KEY));
    if (stored && Array.isArray(stored.requests)) return stored;
  } catch (e) { /* start empty */ }
  return { bans: {}, deleted: [], requests: [] };
}
function saveAccountsStore(store, changed) {
  if (changed) store.requests = store.requests.map(r => (r.id === changed.id ? changed : r));
  sessionStorage.setItem(ACCOUNTS_KEY, JSON.stringify(store));
}

function mustAsk(action) {
  const staff = previewStaff();
  return !(staff && (staff.owner || staff.permissions.includes(NEEDS_APPROVAL[action].approve)));
}

function sampleAccounts() {
  const team = loadTeam();
  const ago = (days) => iso(Date.now() - days * DAY);
  const sample = [
    { uid: 'u_player', email: 'player@example.com', name: 'Player', verified: true, createdAt: ago(2), lastSignInAt: ago(0), keys: 3, orders: 2 },
    { uid: 'u_raven', email: 'raven@example.com', name: 'Raven', verified: true, createdAt: ago(5), lastSignInAt: ago(1), keys: 1, orders: 1 },
    { uid: 'u_new', email: 'newbie@example.com', name: '', verified: false, createdAt: ago(0.2), lastSignInAt: ago(0.2), keys: 0, orders: 0 },
    { uid: 'u_spam', email: 'spam@example.com', name: 'Spammer', verified: true, createdAt: ago(12), lastSignInAt: ago(11), keys: 0, orders: 0, banned: true },
    { uid: 'u_owner', email: 'staff@example.com', name: 'Owner', verified: true, createdAt: ago(60), lastSignInAt: ago(0), keys: 0, orders: 0, staff: 'owner' },
    ...team.members.map(m => ({ uid: m.uid, email: m.email, name: m.name, verified: true, createdAt: m.addedAt, lastSignInAt: ago(1), keys: 0, orders: 0, staff: 'staff' }))
  ];
  return sample;
}

/* Everyone in the preview. banned = an account ban (as /api/staff-search and
   /api/staff-account say); forumBanned = a forum ban only. */
function previewAccounts() {
  const team = loadTeam();
  const store = loadAccountsStore();
  const ago = (days) => iso(Date.now() - days * DAY);
  const me = previewEmail();
  const state = load();
  const sample = [
    { uid: PREVIEW_CUSTOMER.uid, email: PREVIEW_CUSTOMER.email, name: PREVIEW_CUSTOMER.name, verified: true, createdAt: ago(21), lastSignInAt: ago(0), keys: state.keys.length, orders: state.orders.length },
    ...sampleAccounts()
  ];
  if (me && !sample.some(a => a.email === me)) sample.push({ uid: previewUid(me), email: me, name: '', verified: true, createdAt: ago(0), lastSignInAt: ago(0), keys: 0, orders: 0 });
  return sample
    .filter(a => !store.deleted.includes(a.uid))
    .map(a => {
      const ban = store.bans[a.uid] || null;
      return { staff: null, ...a, forumBanned: Boolean(a.banned), banned: Boolean(ban), disabled: Boolean(ban), ban: ban ? { ...ban, keys: a.keys } : null };
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function accountTarget(uid) {
  const a = previewAccounts().find(x => x.uid === uid);
  return a ? { uid, email: a.email, name: a.name } : { uid, email: '', name: '' };
}

function askFor(action, params, reason, target, summary) {
  const store = loadAccountsStore();
  const me = previewEmail();
  const same = store.requests.find(r => r.status === 'pending' && r.byUid === previewUid(me) && r.action === action && r.summary === summary);
  if (same) return { ...same, label: NEEDS_APPROVAL[action].label };
  const request = {
    id: 'req' + Date.now().toString(36), action, params, reason, summary, target,
    by: me || 'preview', byUid: previewUid(me), status: 'pending', createdAt: iso(Date.now()),
    decidedAt: null, decidedBy: '', note: '', outcome: '', error: ''
  };
  store.requests.push(request);
  saveAccountsStore(store);
  return { ...request, label: NEEDS_APPROVAL[action].label };
}

function previewGenerateParams(body) {
  const destination = body.destination === 'customer' ? 'customer' : body.destination === 'stock' ? 'stock' : '';
  if (!destination) fail('invalid', 'Choose where the keys go: stock or a customer.');
  const max = destination === 'customer' ? 10 : 100;
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > max) fail('invalid', `How many keys must be a whole number from 1 to ${max}.`);
  const mask = String(body.mask || '').trim();
  if (!/^[A-Za-z0-9*_-]{10,60}$/.test(mask) || (mask.match(/\*/g) || []).length < 8) fail('invalid', 'Check the key mask.');
  if (!findPlan(body.productId, body.planId)) fail('invalid', 'Choose a product and plan.');
  let uid = null;
  if (destination === 'customer') {
    const a = body.uid ? previewAccounts().find(x => x.uid === body.uid)
      : previewAccounts().find(x => x.email.toLowerCase() === String(body.email || '').trim().toLowerCase());
    if (!a) fail('not-found', 'No account uses that email. The customer has to sign up first.');
    uid = a.uid;
  }
  return { destination, amount, mask, character: Number(body.character) || 2, productId: body.productId, planId: body.planId, uid };
}

function runPreviewAction(action, params, reason, by) {
  const store = loadAccountsStore();
  const name = (uid) => accountTarget(uid).email || 'the account';
  if (action === 'ban') {
    if (store.bans[params.uid]) fail('invalid', 'This account is already banned.');
    store.bans[params.uid] = { reason, by, at: iso(Date.now()) };
    saveAccountsStore(store);
    return { message: `Banned ${name(params.uid)}, with their keys in KeyAuth (preview: nothing really changed).` };
  }
  if (action === 'unban') {
    if (!store.bans[params.uid]) fail('invalid', 'This account isn’t banned.');
    delete store.bans[params.uid];
    saveAccountsStore(store);
    return { message: `Unbanned ${name(params.uid)}.` };
  }
  if (action === 'delete') {
    const who = name(params.uid);
    store.deleted.push(params.uid);
    saveAccountsStore(store);
    return { message: `Deleted ${who}. Their orders are kept without personal details.` };
  }
  if (action === 'generate') {
    const { plan } = findPlan(params.productId, params.planId);
    const caseOf = (c) => (params.character === 3 ? c.toLowerCase() : params.character === 1 && Math.random() < 0.5 ? c.toLowerCase() : c);
    const keys = Array.from({ length: params.amount }, () => params.mask.replace(/\*/g, () => caseOf('ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)])));
    return {
      message: params.destination === 'stock'
        ? `Made ${keys.length} ${keys.length === 1 ? 'key' : 'keys'} for ${plan.days}-day stock (preview: not saved).`
        : `Made ${keys.length} ${keys.length === 1 ? 'key' : 'keys'} and gave them to ${name(params.uid)} (preview: no orders made).`,
      keys
    };
  }
  if (action === 'add-time' || action === 'add-time-all') {
    const days = action === 'add-time' ? params.amount : params.days;
    const state = settle(load());
    const list = action === 'add-time'
      ? [...state.keys, ...state.unlinked].filter(k => k.key === params.key)
      : [...state.keys, ...state.unlinked].filter(k => k.state === 'active' && k.expiresAt);
    list.forEach(k => {
      if (k.expiresAt) k.expiresAt = iso(Math.max(new Date(k.expiresAt).getTime(), Date.now()) + days * DAY);
      recordStaff(k, 'add-time', days, 'days', reason, Date.now());
    });
    save(state);
    return { message: action === 'add-time' ? `Added ${days} ${days === 1 ? 'day' : 'days'} to ${params.key}.` : `Added ${days} ${days === 1 ? 'day' : 'days'} to every active key.` };
  }
  fail('invalid', 'Unknown action.');
}

export async function previewApi(name, body = {}) {
  await pause();
  const handler = Object.hasOwn(handlers, name) ? handlers[name] : null;
  if (!handler) fail('not-found', 'That isn’t available.');
  // Hand back a copy, as a real answer would be: callers can't change the stored samples by accident.
  return JSON.parse(JSON.stringify(handler(body || {})));
}
