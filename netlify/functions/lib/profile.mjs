/* ============================================================
   Exile Cheats — what a profile shows besides the account itself:
   the linked Discord name, the account's reviews, and (staff only)
   the staff note.
     staff_notes/{uid}  { text, by, at }   server only; never sent to the customer
   ============================================================ */
import { toIso } from './config.mjs';
import { readDiscord } from './discord-link.mjs';

export const NOTE_MAX = 2000;

/* The account's reviews that are still up, newest first, with the count and average. */
export async function reviewsOf(db, uid) {
  // Reviews of their own orders, plus any left by their linked Discord account (an order bought
  // before they had an account here, say), each once.
  const discord = await readDiscord(db, uid);
  const [byAccount, byDiscord] = await Promise.all([
    db.collection('reviews').where('uid', '==', uid).get(),
    discord ? db.collection('reviews').where('discordUserId', '==', discord.id).get() : null
  ]);
  const docs = new Map();
  for (const d of [...byAccount.docs, ...(byDiscord ? byDiscord.docs : [])]) docs.set(d.id, d);
  const list = [...docs.values()].map(d => d.data())
    .filter(r => !r.removedAt && Number.isInteger(Number(r.stars)))
    .map(r => ({ stars: Number(r.stars), text: String(r.text || ''), product: String(r.productName || 'Exile'), createdAt: toIso(r.createdAt) }))
    .sort((a, b) => (Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0));
  const count = list.length;
  const average = count ? Math.round((list.reduce((n, r) => n + r.stars, 0) / count) * 100) / 100 : 0;
  return { list, count, average };
}

/* For pages: the Discord name and when it was linked (never the Discord id), or null. */
export async function discordForPage(db, uid) {
  const d = await readDiscord(db, uid);
  return d ? { name: d.name, linkedAt: d.linkedAt } : null;
}

export async function readNote(db, uid) {
  const snap = await db.collection('staff_notes').doc(uid).get();
  if (!snap.exists) return null;
  const n = snap.data();
  return { text: String(n.text || ''), by: String(n.by || ''), at: toIso(n.at) };
}

/* Saves (or, for empty text, deletes) the note. → the note, or null. */
export async function saveNote(db, uid, text, by, now = new Date()) {
  const ref = db.collection('staff_notes').doc(uid);
  const clean = String(text ?? '').trim();
  if (!clean) { await ref.delete(); return null; }
  await ref.set({ text: clean, by, at: now });
  return { text: clean, by, at: now.toISOString() };
}
