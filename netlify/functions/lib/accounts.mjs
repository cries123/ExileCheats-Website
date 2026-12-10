/* ============================================================
   Exile Cheats — whole-account actions, shared by the customer's own
   "Delete account" and the staff tools (search, account page, ban,
   unban, delete).

   account_bans/{uid}: { reason, by, at, keys: [key], forumBanAdded }
     Written by the server only. A banned account can't sign in (its
     Firebase sign-in is disabled and its sessions revoked) and every key
     on it is banned in KeyAuth.
   ============================================================ */
import { fail } from './http.mjs';
import { ADMIN_UID, env, toIso } from './config.mjs';
import { accountLimitIds } from './ratelimit.mjs';
import { readSettings, reviewStub } from './bot.mjs';
import { deleteMessage } from './discord.mjs';
import { createKeyAuth, keyauthConfigured } from './keyauth.mjs';
import { recordChange } from './staff.mjs';
import { ORDER_ID, toOrder } from './orders.mjs';
import { validKey, normaliseKey } from './keys.mjs';
import { EMAIL } from './http.mjs';
import { reviewsOf, discordForPage, readNote } from './profile.mjs';

/* A Firebase account id (28 letters and digits for real accounts). */
export const UID = /^[A-Za-z0-9_-]{1,128}$/;

const BATCH_SIZE = 400;

async function commitInBatches(db, operations) {
  for (let i = 0; i < operations.length; i += BATCH_SIZE) {
    const batch = db.batch();
    for (const apply of operations.slice(i, i + BATCH_SIZE)) apply(batch);
    await batch.commit();
  }
}

/* Deletes an account's personal data, then the sign-in. Forum posts and
   orders stay (orders without the account id and email); forum_bans and
   account_bans stay as a record. Safe to run twice. */
export async function eraseAccount(db, auth, uid) {
  const [profile, usernames, keys, orders, chatMessages, reviews, linkCodes] = await Promise.all([
    db.collection('forum_users').doc(uid).get(),
    db.collection('forum_usernames').where('uid', '==', uid).get(),
    db.collection('account_keys').where('uid', '==', uid).get(),
    db.collection('orders').where('uid', '==', uid).get(),
    db.collection('chat_messages').where('chatId', '==', uid).get(),
    db.collection('reviews').where('uid', '==', uid).get(),
    db.collection('discord_link_codes').where('uid', '==', uid).get()
  ]);

  const operations = [];
  // Profile extras: the Discord link, unused link codes and the staff note
  for (const doc of linkCodes.docs) operations.push(batch => batch.delete(doc.ref));
  operations.push(batch => batch.delete(db.collection('account_discord').doc(uid)));
  operations.push(batch => batch.delete(db.collection('staff_notes').doc(uid)));
  const usernameIds = new Set(usernames.docs.map(doc => doc.id));
  if (profile.exists) {
    const nameLower = profile.data().nameLower;
    if (typeof nameLower === 'string' && nameLower && !nameLower.includes('/') && !usernameIds.has(nameLower)) {
      // Not found by the query above; delete it only if it really is theirs.
      const claim = await db.collection('forum_usernames').doc(nameLower).get();
      if (claim.exists && claim.data().uid === uid) usernameIds.add(nameLower);
    }
  }
  for (const id of usernameIds) {
    const ref = db.collection('forum_usernames').doc(id);
    operations.push(batch => batch.delete(ref));
  }
  for (const doc of keys.docs) operations.push(batch => batch.delete(doc.ref));
  for (const doc of orders.docs) operations.push(batch => batch.update(doc.ref, { uid: null, email: 'deleted' }));
  for (const id of accountLimitIds(uid)) {
    const ref = db.collection('mail_log').doc(id);
    operations.push(batch => batch.delete(ref));
  }
  // Live chat: the transcript and the chat record go with the account
  for (const doc of chatMessages.docs) operations.push(batch => batch.delete(doc.ref));
  operations.push(batch => batch.delete(db.collection('chats').doc(uid)));
  if (profile.exists) operations.push(batch => batch.delete(profile.ref));
  // Reviews in Discord: keep only a stub, and take the cards down after.
  const cards = [];
  const now = new Date();
  for (const doc of reviews.docs) {
    const review = doc.data();
    if (review.messageId && review.guildId) cards.push({ guildId: review.guildId, messageId: review.messageId });
    operations.push(batch => batch.set(doc.ref, { ...reviewStub(review, 'account deleted', review.removedAt || now), uid: null }));
  }

  await commitInBatches(db, operations);

  for (const card of env('DISCORD_BOT_TOKEN') ? cards : []) {
    try {
      const { reviewChannelId } = await readSettings(db, card.guildId);
      if (reviewChannelId) await deleteMessage(reviewChannelId, card.messageId);
    } catch (e) {
      console.error('[delete-account] a review card could not be removed from Discord:', e && e.message ? e.message : e);
    }
  }


  try {
    await auth.deleteUser(uid);
  } catch (e) {
    if (!e || e.code !== 'auth/user-not-found') throw e;   // already gone: fine
  }
}

/* ---- Who an account is ---- */

const iso = (value) => {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

/* One account, as staff see it in lists and on its page. */
export async function accountSummary(db, auth, uid) {
  const [record, profile, keys, orders, ban, staff] = await Promise.all([
    auth.getUser(uid).catch(() => null),
    db.collection('forum_users').doc(uid).get(),
    db.collection('account_keys').where('uid', '==', uid).get(),
    db.collection('orders').where('uid', '==', uid).get(),
    db.collection('account_bans').doc(uid).get(),
    db.collection('staff_members').doc(uid).get()
  ]);
  if (!record) return null;
  const banData = ban.exists ? ban.data() : null;
  return {
    uid,
    email: record.email || '',
    name: profile.exists && typeof profile.data().name === 'string' ? profile.data().name : '',
    verified: Boolean(record.emailVerified),
    disabled: Boolean(record.disabled),
    createdAt: iso(record.metadata && record.metadata.creationTime),
    lastSignInAt: iso(record.metadata && (record.metadata.lastRefreshTime || record.metadata.lastSignInTime)),
    keys: keys.size,
    orders: orders.size,
    staff: uid === ADMIN_UID ? 'owner' : (staff.exists ? 'staff' : null),
    banned: Boolean(banData),
    ban: banData ? { reason: banData.reason || '', by: banData.by || '', at: toIso(banData.at), keys: Array.isArray(banData.keys) ? banData.keys.length : 0 } : null,
    _orders: orders.docs,
    _keys: keys.docs.map(d => d.id)
  };
}

const publicSummary = (a) => { const { _orders, _keys, ...rest } = a; return rest; };

/* The account page: the summary, its orders (newest first) and its keys. */
export async function accountPage(db, auth, uid) {
  const a = await accountSummary(db, auth, uid);
  if (!a) fail('not-found', 'That account no longer exists.');
  const orders = a._orders.map(doc => toOrder(doc.id, doc.data()))
    .sort((x, y) => (Date.parse(y.createdAt || 0) || 0) - (Date.parse(x.createdAt || 0) || 0));
  const [reviews, discord, note] = await Promise.all([reviewsOf(db, uid), discordForPage(db, uid), readNote(db, uid)]);
  const account = { ...publicSummary(a), discord, reviewCount: reviews.count, reviewAverage: reviews.average };
  return { account, orders, keys: a._keys, reviews: reviews.list, note };
}

/* The master search: an email, a username, a key or an order number.
   → { accounts: [summary], keys: [key] } where keys are keys no account
   has linked (the page shows them with the key tools). */
export async function searchAccounts(db, auth, query) {
  const q = String(query || '').trim();
  if (q.length < 2) fail('invalid', 'Enter an email, username, key or order number.');
  const uids = new Set();
  const loose = [];

  if (EMAIL.test(q.toLowerCase())) {
    try { uids.add((await auth.getUserByEmail(q.toLowerCase())).uid); } catch { /* nobody */ }
  }
  if (ORDER_ID.test(q.toUpperCase())) {
    const order = await db.collection('orders').doc(q.toUpperCase()).get();
    if (order.exists) {
      if (order.data().uid) uids.add(order.data().uid);
      else if (order.data().key) loose.push(order.data().key);
    }
  }
  if (/^[A-Za-z0-9_.-]{2,30}$/.test(q)) {
    const claim = await db.collection('forum_usernames').doc(q.toLowerCase()).get();
    if (claim.exists && claim.data().uid) uids.add(claim.data().uid);
  }
  const key = normaliseKey(q);
  if (validKey(key) && !q.includes('@') && !/\s/.test(q)) {
    const doc = await db.collection('account_keys').doc(key).get();
    if (doc.exists && doc.data().uid) uids.add(doc.data().uid);
    else if (!uids.size) loose.push(key);
  }
  if (/^[A-Za-z0-9]{28}$/.test(q)) uids.add(q);   // an account id pasted in

  const accounts = (await Promise.all([...uids].map(uid => accountSummary(db, auth, uid)))).filter(Boolean).map(publicSummary);
  return { accounts, keys: [...new Set(loose)] };
}

/* ---- Ban and unban ---- */

/* The owner and staff can't be banned or deleted: remove them from the
   staff first. */
export async function assertCustomer(db, uid, what) {
  if (uid === ADMIN_UID) fail('forbidden', `The owner account can't be ${what}.`);
  const staff = await db.collection('staff_members').doc(uid).get();
  if (staff.exists) fail('forbidden', `Staff can't be ${what}. Remove them from the Staff page first.`);
}

/* → { message, failedKeys: [key] } */
export async function banAccount(db, auth, { uid, reason, by }) {
  await assertCustomer(db, uid, 'banned');
  const banRef = db.collection('account_bans').doc(uid);
  if ((await banRef.get()).exists) fail('invalid', 'This account is already banned.');
  const record = await auth.getUser(uid).catch(() => null);
  if (!record) fail('not-found', 'That account no longer exists.');

  const keys = (await db.collection('account_keys').where('uid', '==', uid).get()).docs.map(d => d.id);
  const forumRef = db.collection('forum_bans').doc(uid);
  const forumBanAdded = !(await forumRef.get()).exists;
  const now = new Date();

  // The site first: from here on they can't sign in or post.
  await auth.updateUser(uid, { disabled: true });
  await auth.revokeRefreshTokens(uid).catch(e => console.error('[accounts] sessions not revoked:', e && e.code ? e.code : e));
  if (forumBanAdded) await forumRef.set({ reason, by, at: now, fromAccountBan: true });
  await banRef.set({ reason, by, at: now, keys, forumBanAdded });

  const failedKeys = await eachKey(keys, async (keyauth, key, info) => {
    if (info.exists && info.state !== 'banned') {
      await keyauth.banLicense(key, reason);
      if (info.username) await keyauth.ban(info.username, reason).catch(() => {});   // the user too, when there is one
    }
    await recordChange(db, { key, action: 'ban', reason, by, at: now });
  });
  const n = keys.length;
  return {
    message: n
      ? (failedKeys === null ? `Banned. KeyAuth isn't connected, so their ${n === 1 ? 'key was' : `${n} keys were`} not banned there.`
        : failedKeys.length ? `Banned. ${failedKeys.length} of ${n} keys couldn't be banned in KeyAuth; ban them on the key cards.`
        : `Banned, with ${n === 1 ? 'their key' : `all ${n} keys`} in KeyAuth.`)
      : 'Banned. They have no keys.',
    failedKeys: failedKeys || keys
  };
}

export async function unbanAccount(db, auth, { uid, reason, by }) {
  const banRef = db.collection('account_bans').doc(uid);
  const snap = await banRef.get();
  if (!snap.exists) fail('invalid', "This account isn't banned.");
  const ban = snap.data();
  await auth.updateUser(uid, { disabled: false }).catch(e => { if (!e || e.code !== 'auth/user-not-found') throw e; });
  if (ban.forumBanAdded) await db.collection('forum_bans').doc(uid).delete();
  await banRef.delete();
  const keys = Array.isArray(ban.keys) ? ban.keys : [];
  const now = new Date();
  const failedKeys = await eachKey(keys, async (keyauth, key, info) => {
    if (info.exists) {
      await keyauth.unbanLicense(key).catch(() => {});
      if (info.username) await keyauth.unban(info.username).catch(() => {});
    }
    await recordChange(db, { key, action: 'unban', reason, by, at: now });
  });
  const n = keys.length;
  return {
    message: n
      ? (failedKeys === null ? 'Unbanned. KeyAuth isn\'t connected, so unban their keys there by hand.'
        : failedKeys.length ? `Unbanned. ${failedKeys.length} of ${n} keys couldn't be unbanned in KeyAuth; check them on the key cards.`
        : `Unbanned, with ${n === 1 ? 'their key' : `all ${n} keys`} in KeyAuth.`)
      : 'Unbanned.',
    failedKeys: failedKeys || keys
  };
}

/* Runs fn for each key with KeyAuth's view of it. → the keys that failed,
   or null when KeyAuth isn't connected. */
async function eachKey(keys, fn) {
  if (!keys.length) return [];
  if (!keyauthConfigured()) return null;
  const keyauth = createKeyAuth();
  const failed = [];
  for (const key of keys) {
    try {
      const info = await keyauth.lookupKey(key);
      await fn(keyauth, key, info);
    } catch (e) {
      console.error('[accounts] a key was not changed in KeyAuth:', e && e.message ? e.message : e);
      failed.push(key);
    }
  }
  return failed;
}

export async function deleteAccountByStaff(db, auth, { uid }) {
  await assertCustomer(db, uid, 'deleted');
  const record = await auth.getUser(uid).catch(() => null);
  if (!record) fail('not-found', 'That account no longer exists.');
  await eraseAccount(db, auth, uid);
  return { message: `Deleted ${record.email || 'the account'}. Their orders are kept without personal details.` };
}
