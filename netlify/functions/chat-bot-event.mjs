/* POST /api/chat-bot-event — for the Discord bot only (bot/).
   Header x-chat-bot-secret: CHAT_BOT_SECRET. Body:
     { type: 'message', threadId, messageId, discordUserId, body }
     { type: 'close', threadId, discordUserId }
   → { accepted: true } | { accepted: false, reason: 'not-staff' | 'no-chat' }
   The bot reacts in Discord with what comes back. Only someone linked to
   staff with chat.answer (or DISCORD_OWNER_ID) can answer or close. */
import { timingSafeEqual } from 'node:crypto';
import { handler, fail, requireString } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { env } from './lib/config.mjs';
import { notConfigured } from './lib/errors.mjs';
import { chatRef, messages, staffForDiscord, MAX_LENGTH, AWAY_AFTER_MS, EMAIL_GAP_MS } from './lib/chat.mjs';
import { chatReplyEmail } from './lib/emails.mjs';
import { sendMail, mailConfigured } from './lib/mail.mjs';
import { toMillis } from './lib/config.mjs';

function sameSecret(given, expected) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

export default handler(async ({ body, request }) => {
  const secret = env('CHAT_BOT_SECRET');
  if (!secret) throw notConfigured("Live chat isn't connected yet.");
  if (!sameSecret(request.headers.get('x-chat-bot-secret'), secret)) fail('unauthenticated', 'Wrong or missing bot secret.');

  const type = body.type === 'close' ? 'close' : body.type === 'message' ? 'message' : '';
  if (!type) fail('invalid', 'Unknown event.');
  const threadId = String(body.threadId || '');
  if (!/^\d{15,22}$/.test(threadId)) fail('invalid', 'Missing thread.');

  const db = getDb();
  const staff = await staffForDiscord(db, String(body.discordUserId || ''), env('DISCORD_OWNER_ID'));
  if (!staff) return { accepted: false, reason: 'not-staff' };

  const found = await db.collection('chats').where('threadId', '==', threadId).get();
  if (found.empty) return { accepted: false, reason: 'no-chat' };
  const doc = found.docs[0];
  const chat = doc.data();
  const uid = doc.id;
  const now = new Date();

  if (type === 'close') {
    if (chat.status === 'open') {
      await chatRef(db, uid).update({ status: 'closed' });
      await messages(db).add({ chatId: uid, ticket: chat.ticket || null, from: 'system', body: 'The team closed this chat. Send a message any time to start a new one.', staffName: null, createdAt: now });
    }
    return { accepted: true };
  }

  const text = requireString(body.body, { name: 'The reply', max: MAX_LENGTH });
  const messageId = String(body.messageId || '');
  if (!/^\d{15,22}$/.test(messageId)) fail('invalid', 'Missing message id.');
  // The bot may retry: one Discord message is saved once.
  const ref = messages(db).doc('d-' + messageId);
  if ((await ref.get()).exists) return { accepted: true };
  await ref.set({ chatId: uid, ticket: chat.ticket || null, from: 'staff', body: text, staffName: staff.name, createdAt: now, discordMessageId: messageId });
  await chatRef(db, uid).update({ lastMessageAt: now, status: 'open' });

  // Emailed too when the customer isn't looking at the chat, at most every 15 minutes.
  const away = now.getTime() - (toMillis(chat.customerSeenAt) || 0) > AWAY_AFTER_MS;
  const mailedRecently = now.getTime() - (toMillis(chat.lastEmailAt) || 0) < EMAIL_GAP_MS;
  if (away && !mailedRecently && chat.email && mailConfigured()) {
    try {
      const email = chatReplyEmail({ staffName: staff.name, body: text });
      await sendMail({ to: chat.email, ...email, idempotencyKey: 'chat-' + messageId });
      await chatRef(db, uid).update({ lastEmailAt: now });
    } catch (e) {
      console.error('[chat] reply saved but not emailed:', e && e.message ? e.message : e);
    }
  }
  return { accepted: true };
}, { auth: 'none' });

export const config = { path: '/api/chat-bot-event' };
