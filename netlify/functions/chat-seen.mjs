/* POST /api/chat-seen — verified, body {}.
   → {}  The chat box is open on the customer's screen: staff replies
   in the next few minutes aren't emailed as well. */
import { handler } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { chatRef } from './lib/chat.mjs';

export default handler(async ({ user }) => {
  const ref = chatRef(getDb(), user.uid);
  if ((await ref.get()).exists) await ref.update({ customerSeenAt: new Date() });
  return {};
}, { auth: 'verified' });

export const config = { path: '/api/chat-seen' };
