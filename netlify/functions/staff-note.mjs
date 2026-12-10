/* POST /api/staff-note — staff with customers.view, body { uid, text }.
   → { note: { text, by, at } } or { note: null } when the text is empty (the note is deleted).
   One note per customer, at most 2,000 characters. Only staff ever see it. */
import { handler, fail } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { UID } from './lib/accounts.mjs';
import { NOTE_MAX, saveNote } from './lib/profile.mjs';

export default handler(async ({ body, user }) => {
  const uid = String(body.uid ?? '');
  if (!UID.test(uid)) fail('invalid', 'Choose an account.');
  const text = String(body.text ?? '');
  if (text.trim().length > NOTE_MAX) fail('invalid', `A note can be at most ${NOTE_MAX.toLocaleString('en-US')} characters.`);
  return { note: await saveNote(getDb(), uid, text, user.email || 'staff') };
}, { auth: 'staff', permission: 'customers.view' });

export const config = { path: '/api/staff-note' };
