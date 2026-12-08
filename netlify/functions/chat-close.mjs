/* POST /api/chat-close — verified, body {}.
   → {}  The customer ends their chat. Sending again starts a new one. */
import { handler } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { chatRef, messages, relay } from './lib/chat.mjs';

export default handler(async ({ user }) => {
  const db = getDb();
  const ref = chatRef(db, user.uid);
  const snap = await ref.get();
  if (!snap.exists || snap.data().status !== 'open') return {};
  const chat = snap.data();
  await ref.update({ status: 'closed' });
  await messages(db).add({ chatId: user.uid, ticket: chat.ticket || null, from: 'system', body: 'You ended this chat.', staffName: null, createdAt: new Date() });
  await relay(db, chat, user.uid, `_${chat.name || 'The customer'} ended the chat._`);
  return {};
}, { auth: 'verified' });

export const config = { path: '/api/chat-close' };
