/* ============================================================
   Exile Cheats — linking a Discord account to a site account.
   The customer gets a short code on their profile and types
   /link code:XXXXXXXX in the Discord server; the bot hands it to
   /api/bot-link. Written by the server only (no browser access):
     discord_link_codes/{code}  { uid, expiresAt }       one live code per account
     account_discord/{uid}      { id, name, linkedAt }   one Discord account per site account
   ============================================================ */
import { randomInt } from 'node:crypto';
import { ORDER_ALPHABET } from './orders.mjs';
import { toIso } from './config.mjs';

export const LINK_CODE_MS = 10 * 60 * 1000;
export const LINK_CODE = /^[2-9A-HJKMNP-Z]{8}$/;

const codes = (db) => db.collection('discord_link_codes');
const links = (db) => db.collection('account_discord');

const makeCode = () => Array.from({ length: 8 }, () => ORDER_ALPHABET[randomInt(ORDER_ALPHABET.length)]).join('');

/* A new code for uid; any earlier code of uid stops working. */
export async function newLinkCode(db, uid, now = Date.now()) {
  const old = await codes(db).where('uid', '==', uid).get();
  for (const doc of old.docs) await doc.ref.delete();
  let code = makeCode();
  if ((await codes(db).doc(code).get()).exists) code = makeCode();
  const expiresAt = new Date(now + LINK_CODE_MS);
  await codes(db).doc(code).set({ uid, expiresAt });
  return { code, expiresAt: expiresAt.toISOString() };
}

/* → { linked: true, uid, name } or { refused: 'expired' } (unknown, used, replaced or too old). */
export async function redeemLinkCode(db, { code, discordUserId, discordName }, now = Date.now()) {
  const clean = String(code || '').trim().toUpperCase();
  if (!LINK_CODE.test(clean)) return { refused: 'expired' };
  const ref = codes(db).doc(clean);
  const snap = await ref.get();
  if (!snap.exists) return { refused: 'expired' };
  const { uid, expiresAt } = snap.data();
  await ref.delete();
  if (!(Date.parse(toIso(expiresAt) || '') > now)) return { refused: 'expired' };

  // One Discord account belongs to one site account: linking here moves it.
  const elsewhere = await links(db).where('id', '==', discordUserId).get();
  for (const doc of elsewhere.docs) if (doc.id !== uid) await doc.ref.delete();
  await links(db).doc(uid).set({ id: discordUserId, name: String(discordName || '').slice(0, 64) || 'Discord user', linkedAt: new Date(now) });

  const profile = await db.collection('forum_users').doc(uid).get();
  const name = profile.exists && typeof profile.data().name === 'string' && profile.data().name ? profile.data().name : 'your account';
  return { linked: true, uid, name };
}

/* → { id, name, linkedAt } or null. The id is for the server only: pages get name and linkedAt. */
export async function readDiscord(db, uid) {
  const snap = await links(db).doc(uid).get();
  if (!snap.exists) return null;
  const d = snap.data();
  return { id: d.id, name: d.name, linkedAt: toIso(d.linkedAt) };
}

export async function unlinkDiscord(db, uid) {
  await links(db).doc(uid).delete();
  const pending = await codes(db).where('uid', '==', uid).get();
  for (const doc of pending.docs) await doc.ref.delete();
}
