/* POST /api/staff-chats — staff with chat.answer.
   body {}         → { chats: [{ uid, name, email, status, lastMessageAt, lastMessage }] }
                     newest first, at most 100
   body { uid }    → { chat: { uid, name, email, status }, messages: [{ from, body, staffName, createdAt }] }
   Read-only: staff answer from the staff channel in Discord. */
import { handler, fail } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { toIso, toMillis } from './lib/config.mjs';
import { chatRef, messages } from './lib/chat.mjs';

const LIST_LIMIT = 100;
const byTime = (field) => (a, b) => (toMillis(b[field]) || 0) - (toMillis(a[field]) || 0);

const messageView = (m) => ({ ticket: m.ticket || null, from: m.from, body: m.body, staffName: m.staffName || null, createdAt: toIso(m.createdAt) });

export default handler(async ({ body }) => {
  const db = getDb();

  if (body.uid !== undefined) {
    if (typeof body.uid !== 'string' || !/^[^/]{1,128}$/.test(body.uid)) fail('invalid', 'Choose a chat.');
    const snap = await chatRef(db, body.uid).get();
    if (!snap.exists) fail('not-found', 'That chat doesn’t exist.');
    const chat = snap.data();
    const list = (await messages(db).where('chatId', '==', body.uid).get()).docs.map(doc => doc.data());
    list.sort(byTime('createdAt')).reverse();
    return {
      chat: { uid: body.uid, name: chat.name || '', email: chat.email || '', status: chat.status || 'closed', ticket: chat.ticket || null },
      messages: list.map(messageView)
    };
  }

  // Small numbers of chats: read them all and sort here (no index to set up).
  const chats = (await db.collection('chats').get()).docs
    .map(doc => ({ uid: doc.id, ...doc.data() }))
    .sort(byTime('lastMessageAt'))
    .slice(0, LIST_LIMIT);
  const lastOf = async (uid) => {
    const list = (await messages(db).where('chatId', '==', uid).get()).docs.map(doc => doc.data()).sort(byTime('createdAt'));
    return list[0] ? { from: list[0].from, body: String(list[0].body || '').slice(0, 140) } : null;
  };
  return {
    chats: await Promise.all(chats.map(async c => ({
      uid: c.uid,
      name: c.name || '',
      email: c.email || '',
      status: c.status || 'closed',
      ticket: c.ticket || null,
      lastMessageAt: toIso(c.lastMessageAt),
      lastMessage: await lastOf(c.uid)
    })))
  };
}, { auth: 'staff', permission: 'chat.answer' });

export const config = { path: '/api/staff-chats' };
