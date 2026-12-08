/* ============================================================
   Exile Cheats — live chat.

   chats/{uid}: one record per customer; ticket is the chat open now (or last)
     { uid, email, name, status: 'open' | 'closed', ticket, ticketStartedAt,
       threadId, createdAt, lastMessageAt, customerSeenAt, lastEmailAt, recent: [ms] }
   chat_messages/{id}: { chatId (= uid), ticket, from: 'customer' | 'staff' | 'system',
       body, staffName, createdAt, discordMessageId }
   chat_meta/tickets: { last } — ticket numbers count up across all customers.
   Every new chat is a new ticket with its own staff thread; the customer
   keeps seeing all their earlier tickets.
   The customer reads their own chat live (Firestore rules: chatId == their
   uid); staff with chat.answer read every chat. Only the server writes.
   ============================================================ */
import { ADMIN_UID } from './config.mjs';
import { discordConfigured, startThread, postToThread } from './discord.mjs';

export const MAX_LENGTH = 2000;
export const SEND_GAP_MS = 1000;
export const BURST = { count: 20, windowMs: 5 * 60000 };
export const AWAY_AFTER_MS = 5 * 60000;     // not seen for this long: email staff replies
export const EMAIL_GAP_MS = 15 * 60000;     // at most one reply email per this long

export const chatRef = (db, uid) => db.collection('chats').doc(uid);

/* The next ticket number, 1, 2, 3… across all customers. */
export async function nextTicket(db) {
  const ref = db.collection('chat_meta').doc('tickets');
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const last = snap.exists && Number.isInteger(snap.data().last) ? snap.data().last : 0;
    tx.set(ref, { last: last + 1 }, { merge: true });
    return last + 1;
  });
}
export const messages = (db) => db.collection('chat_messages');

/* "Write this in the thread" for a key, without the full key in Discord. */
const maskedKey = (key) => (key.length > 10 ? `${key.slice(0, 6)}…${key.slice(-4)}` : key);

/* The first message of a new thread: who this is, so staff needn't ask. */
export async function introFor(db, { uid, email, name, ticket }, siteUrl) {
  const keys = await db.collection('account_keys').where('uid', '==', uid).get();
  const lines = keys.docs.slice(0, 5).map(doc => {
    const k = doc.data();
    return `• ${k.productId || 'product'} · ${k.planDays ? k.planDays + ' days' : 'plan unknown'} · ${maskedKey(doc.id)}`;
  });
  return [
    `**New live chat${ticket ? ' · ticket #' + ticket : ''}** from **${name || 'a customer'}** (${email || 'no email'})`,
    lines.length ? `Keys:\n${lines.join('\n')}` : 'No keys on this account.',
    `Look them up: ${siteUrl}/dashboard.html#customers`,
    'Reply in this thread to answer. Type `!close` to end the chat.'
  ].join('\n');
}

/* Sends to Discord when it's set up. A failure is logged and remembered
   on the chat, never shown as a failed send: the message is saved. */
export async function relay(db, chat, uid, content, { intro } = {}) {
  if (!discordConfigured()) return chat.threadId || null;
  try {
    let threadId = chat.threadId || null;
    if (!threadId) {
      threadId = await startThread(chat.ticket ? `#${chat.ticket} · ${chat.name || 'customer'}` : `${chat.name || 'customer'} · ${uid.slice(0, 6)}`);
      await chatRef(db, uid).update({ threadId });
      if (intro) await postToThread(threadId, intro);
    }
    await postToThread(threadId, content);
    if (chat.relayFailed) await chatRef(db, uid).update({ relayFailed: false });
    return threadId;
  } catch (e) {
    console.error('[chat] not relayed to the staff channel:', e && e.message ? e.message : e);
    await chatRef(db, uid).update({ relayFailed: true }).catch(() => {});
    return chat.threadId || null;
  }
}

/* Which staff member wrote in Discord? → { name } or null. The owner is
   DISCORD_OWNER_ID; staff link their Discord ID on the Staff page. */
export async function staffForDiscord(db, discordUserId, ownerDiscordId) {
  if (!/^\d{15,22}$/.test(String(discordUserId || ''))) return null;
  if (ownerDiscordId && discordUserId === ownerDiscordId) {
    const profile = await db.collection('forum_users').doc(ADMIN_UID).get();
    return { name: profile.exists && profile.data().name ? profile.data().name : 'Exile team' };
  }
  const snap = await db.collection('staff_members').where('discordId', '==', discordUserId).get();
  const member = snap.docs.map(doc => doc.data()).find(m => Array.isArray(m.permissions) && m.permissions.includes('chat.answer'));
  return member ? { name: member.name || 'Exile team' } : null;
}
