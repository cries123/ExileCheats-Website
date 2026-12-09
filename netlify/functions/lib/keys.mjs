/* ============================================================
   Exile Cheats — turning an `account_keys` doc plus what KeyAuth
   says about the key into the contract's Key shape:
     { key, productId, planDays, source, linkedAt, state,
       expiresAt, hwidBound, nextResetAt, staffChanges }
   ============================================================ */
import { toIso, toMillis, RESET_WINDOW_DAYS, DAY_MS } from './config.mjs';
import { createKeyAuth, keyauthConfigured } from './keyauth.mjs';

/* 10–80 printable ASCII characters, no spaces and no "/" (the key is used
   as a Firestore document id). Case is kept. */
export const KEY_SHAPE = /^[\x21-\x2e\x30-\x7e]{10,80}$/;

export const normaliseKey = (value) => (typeof value === 'string' ? value.trim() : '');

export const validKey = (value) => KEY_SHAPE.test(value) && !/^__.*__$/.test(value);

export function nextResetAt(lastResetAt, now = Date.now()) {
  const last = toMillis(lastResetAt);
  if (last === null) return null;
  const next = last + RESET_WINDOW_DAYS * DAY_MS;
  return next > now ? new Date(next).toISOString() : null;
}

/* `info` is the result of keyauth.lookupKey, or null when it could not be read. */
export function toKey(key, data, info, now = Date.now()) {
  const days = Number(data.planDays);
  const known = info && info.exists === true;
  return {
    key,
    productId: typeof data.productId === 'string' ? data.productId : '',
    planDays: Number.isFinite(days) && days > 0 ? days : null,
    source: data.source === 'purchase' ? 'purchase' : 'linked',
    linkedAt: toIso(data.linkedAt),
    state: known ? info.state : 'unknown',
    expiresAt: known ? info.expiresAt || null : null,
    hwidBound: known ? Boolean(info.hwidBound) : false,
    nextResetAt: nextResetAt(data.lastResetAt, now),
    staffChanges: staffChanges(data.staffChanges)
  };
}

const STAFF_KINDS = new Set(['time-added', 'time-removed', 'hwid-reset', 'banned', 'unbanned']);

/* What the Exile team changed on a key, for the customer: newest first, at
   most 5, without the internal reason or who did it. */
export function staffChanges(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(c => c && STAFF_KINDS.has(c.kind))
    .map(c => ({
      at: toIso(c.at),
      kind: c.kind,
      amount: Number.isFinite(Number(c.amount)) && c.amount !== null ? Number(c.amount) : null,
      unit: c.unit === 'days' || c.unit === 'hours' ? c.unit : null
    }))
    .sort((a, b) => (Date.parse(b.at || 0) || 0) - (Date.parse(a.at || 0) || 0))
    .slice(0, 5);
}

const timeout = (ms) => new Promise(resolve => {
  const timer = setTimeout(() => resolve(null), ms);
  if (typeof timer.unref === 'function') timer.unref();
});

/* Looks every key up in KeyAuth at the same time. A key that cannot be
   read (no seller key, KeyAuth down, too slow) comes back as 'unknown'
   instead of failing the whole call.
   entries: [{ key, data }] → { keys: [Key], configured, failed } */
export async function describeKeys(entries, { timeoutMs = 7000, now = Date.now(), keyauth } = {}) {
  const configured = keyauthConfigured();
  if (!configured || entries.length === 0) {
    return { keys: entries.map(e => toKey(e.key, e.data, null, now)), configured, failed: false };
  }

  const client = keyauth || createKeyAuth({ now: () => now });
  const infos = await Promise.all(entries.map(entry =>
    Promise.race([
      client.lookupKey(entry.key).catch(() => null),
      timeout(timeoutMs)
    ])
  ));
  const failed = infos.some(info => info === null);
  return { keys: entries.map((e, i) => toKey(e.key, e.data, infos[i], now)), configured, failed };
}

/* Can this key be used to get the download?
   Active or not yet used: yes. Expired or banned: no. Unknown: only when the
   seller key is not set up at all, so the site still works before KeyAuth is
   connected; if KeyAuth is set up but could not be read, the answer is no. */
export function isUsable(key, { configured }) {
  if (key.state === 'active' || key.state === 'unused') return true;
  if (key.state === 'unknown') return !configured;
  return false;
}

export const byNewest = (field) => (a, b) => (Date.parse(b[field] || 0) || 0) - (Date.parse(a[field] || 0) || 0);
