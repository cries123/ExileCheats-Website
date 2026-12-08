/* ============================================================
   Exile Cheats — what the admin panel's Customers page needs:
   finding keys by order number, email, key or forum username, the
   staff view of a key, and the log of every staff change.

   staff_actions/{auto id}: { key, action, amount, unit, reason, by, at }
     Written by the server only (the Firestore rules let no browser read
     or write it); read back through /api/admin-key-lookup.
   account_keys/{key}.staffChanges: [{ kind, amount, unit, at }]
     The customer-facing record, shown on the dashboard without reasons.
   ============================================================ */
import { toIso } from './config.mjs';
import { toKey, validKey, normaliseKey } from './keys.mjs';
import { EMAIL } from './http.mjs';

export const ORDER_ID = /^EX-[A-Z0-9]{8}$/;
const LOG_LIMIT = 10;
const CHANGES_KEPT = 20;

/* action → the kind the customer sees */
export const CUSTOMER_KIND = Object.freeze({
  'reset-hwid': 'hwid-reset',
  'add-time': 'time-added',
  'remove-time': 'time-removed',
  ban: 'banned',
  unban: 'unbanned'
});

async function customerFor(db, auth, uid) {
  if (!uid) return null;
  const [record, profile] = await Promise.all([
    auth.getUser(uid).catch(() => null),
    db.collection('forum_users').doc(uid).get().catch(() => null)
  ]);
  const name = profile && profile.exists && typeof profile.data().name === 'string' ? profile.data().name : '';
  return { uid, email: record && record.email ? record.email : '', name };
}

async function logFor(db, key) {
  const snap = await db.collection('staff_actions').where('key', '==', key).get();
  return snap.docs
    .map(doc => doc.data())
    .map(a => ({
      at: toIso(a.at),
      action: a.action,
      amount: a.amount ?? null,
      unit: a.unit ?? null,
      reason: a.reason || '',
      by: a.by || ''
    }))
    .sort((a, b) => (Date.parse(b.at || 0) || 0) - (Date.parse(a.at || 0) || 0))
    .slice(0, LOG_LIMIT);
}

/* The admin's view of one key. `data` is its account_keys doc (or {} when
   the key isn't linked to any account), `info` what KeyAuth says. */
export async function staffKey(db, key, data, info, now = Date.now()) {
  const linked = Boolean(data && data.uid);
  return {
    ...toKey(key, data || {}, info, now),
    linked,
    keyauthUser: info && info.exists ? info.username || '' : '',
    resetCount: Number(data && data.resetCount) || 0,
    orderId: data && typeof data.orderId === 'string' ? data.orderId : null,
    log: await logFor(db, key)
  };
}

/* Which keys does a search mean? → [{ key, data }] (data null = not linked). */
export async function findKeys(db, auth, query) {
  const q = query.trim();

  if (ORDER_ID.test(q.toUpperCase())) {
    const order = await db.collection('orders').doc(q.toUpperCase()).get();
    if (!order.exists || typeof order.data().key !== 'string' || !order.data().key) return [];
    const key = order.data().key;
    const doc = await db.collection('account_keys').doc(key).get();
    return [{ key, data: doc.exists ? doc.data() : { orderId: order.id } }];
  }

  if (EMAIL.test(q)) {
    const user = await auth.getUserByEmail(q).catch(() => null);
    if (!user) return [];
    return keysOf(db, user.uid);
  }

  const key = normaliseKey(q);
  if (validKey(key)) {
    const doc = await db.collection('account_keys').doc(key).get();
    if (doc.exists) return [{ key, data: doc.data() }];
  }

  // A forum username.
  const nameLower = q.toLowerCase();
  if (nameLower && !nameLower.includes('/')) {
    const claim = await db.collection('forum_usernames').doc(nameLower).get();
    if (claim.exists && claim.data().uid) return keysOf(db, claim.data().uid);
  }

  // A key nobody has linked yet (sold by a reseller, or still in stock):
  // the caller checks it against KeyAuth.
  return validKey(key) ? [{ key, data: null }] : [];
}

async function keysOf(db, uid) {
  const snap = await db.collection('account_keys').where('uid', '==', uid).get();
  return snap.docs.map(doc => ({ key: doc.id, data: doc.data() }));
}

export { customerFor };

/* Records a staff change in the log and, when the key belongs to an
   account, on the key itself for the customer's dashboard. A failure to
   record never undoes the change already made in KeyAuth. */
export async function recordChange(db, { key, action, amount = null, unit = null, reason, by, at = new Date() }) {
  try {
    await db.collection('staff_actions').add({ key, action, amount, unit, reason, by, at });
  } catch (e) {
    console.error('[staff] change made but not logged:', e);
  }
  const kind = CUSTOMER_KIND[action];
  if (!kind || !key || key === '*') return;
  try {
    const ref = db.collection('account_keys').doc(key);
    const snap = await ref.get();
    if (!snap.exists) return;
    const list = Array.isArray(snap.data().staffChanges) ? snap.data().staffChanges : [];
    await ref.update({ staffChanges: [{ kind, amount, unit, at }, ...list].slice(0, CHANGES_KEPT) });
  } catch (e) {
    console.error('[staff] change made but not shown to the customer:', e);
  }
}
