/* Shared by the endpoints only the Discord bot (bot/) calls:
   /api/bot-review and /api/bot-settings. They are guarded by the same
   x-chat-bot-secret header as /api/chat-bot-event.

   Firestore (written only here; browsers can't read or write them):
     reviews/{orderId}        one review per order, ever
     bot_settings/{guildId}   the server's /setup choices
     bot_locks/{guild_chan}   channels locked with /lock */
import { timingSafeEqual } from 'node:crypto';
import { fail } from './http.mjs';
import { env } from './config.mjs';
import { notConfigured } from './errors.mjs';

export const DISCORD_ID = /^\d{15,22}$/;
export const DEFAULT_SETTINGS = Object.freeze({
  reviewChannelId: null,
  panelMessageId: null,
  discountPercent: 10,
  autoRoleId: null,
  logChannelId: null,
  defaultLockMinutes: 60,
  statusChannelId: null,        // where the live status board is
  statusMessageId: null,        // the board itself (edited, never reposted)
  statusWatchChannelId: null,   // where the tool and deploy webhooks post
  deployWebhookId: null,        // only this webhook may say "Update Live"
  toolWebhookId: null           // if set, only it (or the deploy one) may say "Game Updated"
});
export const MAX_LOCK_MINUTES = 28 * 24 * 60;

function sameSecret(given, expected) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

/* Throws unless the request carries the bot's secret. */
export function requireBot(request) {
  const secret = env('CHAT_BOT_SECRET');
  if (!secret) throw notConfigured("The bot isn't connected yet.");
  if (!sameSecret(request.headers.get('x-chat-bot-secret'), secret)) fail('unauthenticated', 'Wrong or missing bot secret.');
}

export function discordId(value, name) {
  const id = String(value ?? '');
  if (!DISCORD_ID.test(id)) fail('invalid', `${name} is missing or not a Discord ID.`);
  return id;
}

export const settingsRef = (db, guildId) => db.collection('bot_settings').doc(guildId);
export const lockRef = (db, guildId, channelId) => db.collection('bot_locks').doc(`${guildId}_${channelId}`);

export async function readSettings(db, guildId) {
  const snap = await settingsRef(db, guildId).get();
  const saved = snap.exists ? snap.data() : {};
  const out = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (saved[key] !== undefined && saved[key] !== null) out[key] = saved[key];
  }
  return out;
}

/* Average, count and how many reviews gave each star (index 0 = 1 star). */
export async function reviewStats(db, guildId) {
  const snap = await db.collection('reviews').where('guildId', '==', guildId).get();
  const perStar = [0, 0, 0, 0, 0];
  let sum = 0;
  let count = 0;
  for (const doc of snap.docs) {
    const r = doc.data();
    if (r.removedAt) continue;
    const stars = Number(r.stars);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) continue;
    perStar[stars - 1] += 1;
    sum += stars;
    count += 1;
  }
  return { count, average: count ? Math.round((sum / count) * 100) / 100 : 0, perStar };
}

/* What's left of a removed review: enough to keep the order "reviewed". */
export const reviewStub = (r, by, now) => ({
  orderId: r.orderId, guildId: r.guildId, uid: r.uid ?? null, code: r.code ?? null,
  stars: null, text: null, discordUserId: null, discordName: null, productId: null, productName: null,
  messageId: null, createdAt: r.createdAt ?? null, removedAt: now, removedBy: by || null
});
