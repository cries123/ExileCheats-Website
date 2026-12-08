/* POST /api/delete-account — signed in, body {}.
   → {}
   Removes the forum profile and frees the username, unlinks the
   account's keys, takes the account id and email off its orders, then
   deletes the live chat transcript, wipes its Discord reviews (a stub
   stays so the order can't earn a second reward; the cards are deleted
   from Discord), then deletes the sign-in itself. Forum posts stay; with the profile gone
   the forum shows them as from a deleted member. Safe to run twice.

   forum_bans/{uid} is deliberately left alone. A ban is on the account
   id, and the id is gone for good once the account is deleted, but the
   record shows the admin that a banned member deleted their account
   rather than served the ban, and it keeps the ban in place should the
   deletion stop half-way and the account survive. */
import { handler, fail } from './lib/http.mjs';
import { getAuth, getDb } from './lib/admin.mjs';
import { ADMIN_UID, env } from './lib/config.mjs';
import { accountLimitIds } from './lib/ratelimit.mjs';
import { readSettings, reviewStub } from './lib/bot.mjs';
import { deleteMessage } from './lib/discord.mjs';

const RECENT_SIGN_IN_MS = 15 * 60 * 1000;
const BATCH_SIZE = 400;

async function commitInBatches(db, operations) {
  for (let i = 0; i < operations.length; i += BATCH_SIZE) {
    const batch = db.batch();
    for (const apply of operations.slice(i, i + BATCH_SIZE)) apply(batch);
    await batch.commit();
  }
}

export default handler(async ({ user }) => {
  // Deleting this account would lock the admin panel for good: the admin is
  // recognised by this exact id and it can never be created again.
  if (user.uid === ADMIN_UID) fail('forbidden', "The admin account can't be deleted from the site.");

  // The browser asks for the password again right before calling this, which
  // gives a fresh sign-in time. A token from an old session is not enough.
  if (user.authTime === null || Date.now() - user.authTime > RECENT_SIGN_IN_MS) {
    fail('unauthenticated', 'Enter your password again to delete your account.');
  }

  const db = getDb();
  const uid = user.uid;

  const [profile, usernames, keys, orders, chatMessages, reviews] = await Promise.all([
    db.collection('forum_users').doc(uid).get(),
    db.collection('forum_usernames').where('uid', '==', uid).get(),
    db.collection('account_keys').where('uid', '==', uid).get(),
    db.collection('orders').where('uid', '==', uid).get(),
    db.collection('chat_messages').where('chatId', '==', uid).get(),
    db.collection('reviews').where('uid', '==', uid).get()
  ]);

  const operations = [];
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
    await getAuth().deleteUser(uid);
  } catch (e) {
    if (!e || e.code !== 'auth/user-not-found') throw e;   // already gone: fine
  }
  return {};
}, { auth: 'user' });

export const config = { path: '/api/delete-account' };
