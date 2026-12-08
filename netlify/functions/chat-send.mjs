/* POST /api/chat-send — verified, body { body }.
   → { status: 'open', ticket }
   Saves the customer's message in their chat (starting or reopening it)
   and posts it to the staff channel (not-configured until that is set up). The customer's page shows the chat
   live from Firestore, so nothing else comes back. */
import { handler, fail, requireString } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { siteUrl } from './lib/config.mjs';
import { chatRef, messages, introFor, relay, nextTicket, MAX_LENGTH, SEND_GAP_MS, BURST } from './lib/chat.mjs';
import { discordConfigured } from './lib/discord.mjs';
import { notConfigured } from './lib/errors.mjs';

export default handler(async ({ body, user }) => {
  const text = requireString(body.body, { name: 'The message', max: MAX_LENGTH });
  // Until the staff channel is connected nobody would see the message: say so instead.
  if (!discordConfigured()) throw notConfigured("Live chat isn't open yet. Post in the forum's Support section or email support@exilecheats.net.");
  const db = getDb();
  const profile = await db.collection('forum_users').doc(user.uid).get();
  const name = profile.exists && typeof profile.data().name === 'string' ? profile.data().name : '';
  if (!name) fail('invalid', 'Choose a username on your account page first.');

  const now = Date.now();
  const ref = chatRef(db, user.uid);
  const snap = await ref.get();
  const before = snap.exists ? snap.data() : null;

  const recent = (before && Array.isArray(before.recent) ? before.recent : []).filter(ms => now - ms < BURST.windowMs);
  if (recent.length && now - recent[recent.length - 1] < SEND_GAP_MS) fail('rate-limited', 'You’re sending too fast. Wait a second and try again.');
  if (recent.length >= BURST.count) fail('rate-limited', 'That’s a lot of messages at once. Wait a few minutes, and the team will catch up.');

  // A new chat (or one after the last was closed) is a new ticket, in a new staff thread.
  const newTicket = !before || before.status !== 'open' || !before.ticket;
  const ticket = newTicket ? await nextTicket(db) : before.ticket;
  const chat = {
    uid: user.uid,
    email: user.email,
    name,
    status: 'open',
    ticket,
    threadId: newTicket ? null : before.threadId || null,
    lastMessageAt: new Date(now),
    customerSeenAt: new Date(now),
    recent: [...recent, now]
  };
  if (!before) chat.createdAt = new Date(now);
  if (newTicket) chat.ticketStartedAt = new Date(now);
  await ref.set(chat, { merge: true });
  await messages(db).add({ chatId: user.uid, ticket, from: 'customer', body: text, staffName: null, createdAt: new Date(now) });

  const intro = await introFor(db, { uid: user.uid, email: user.email, name, ticket }, siteUrl());
  await relay(db, { ...before, ...chat }, user.uid, `**${name}:** ${text}`, { intro });
  return { status: 'open', ticket };
}, { auth: 'verified' });

export const config = { path: '/api/chat-send' };
