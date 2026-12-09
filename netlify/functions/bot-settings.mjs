/* POST /api/bot-settings — for the Discord bot only (header x-chat-bot-secret).
     { action: 'get', guildId }                → { settings, locks }
     { action: 'save', guildId, changes }      → { settings }
     { action: 'lock', guildId, channelId, until, reason, by, previous } → { locked: true }
     { action: 'unlock', guildId, channelId }  → { unlocked: true }
   settings: reviewChannelId, panelMessageId, discountPercent (1–90),
   autoRoleId, logChannelId, defaultLockMinutes (1–40320), statusChannelId,
   statusMessageId, statusWatchChannelId, deployWebhookId, toolWebhookId. An ID set to
   null clears it. `previous` is what /lock changed, so /unlock can put
   it back: { [roleId]: { send, threads, publicThreads, privateThreads } }
   with each value 'allow', 'deny' or 'neutral'. until is an ISO time or
   null (locked until /unlock). */
import { handler, fail } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { toIso } from './lib/config.mjs';
import { requireBot, discordId, DISCORD_ID, settingsRef, lockRef, readSettings, MAX_LOCK_MINUTES } from './lib/bot.mjs';

const ID_FIELDS = ['reviewChannelId', 'panelMessageId', 'autoRoleId', 'logChannelId',
  'statusChannelId', 'statusMessageId', 'statusWatchChannelId', 'deployWebhookId', 'toolWebhookId'];
const STATES = new Set(['allow', 'deny', 'neutral']);
const STATE_KEYS = ['send', 'threads', 'publicThreads', 'privateThreads'];
const MAX_ROLES = 50;

function cleanChanges(changes) {
  if (!changes || typeof changes !== 'object') fail('invalid', 'Nothing to save.');
  const out = {};
  for (const field of ID_FIELDS) {
    if (!(field in changes)) continue;
    const value = changes[field];
    if (value === null) out[field] = null;
    else if (DISCORD_ID.test(String(value))) out[field] = String(value);
    else fail('invalid', `${field} is not a Discord ID.`);
  }
  if ('discountPercent' in changes) {
    const n = Number(changes.discountPercent);
    if (!Number.isInteger(n) || n < 1 || n > 90) fail('invalid', 'The discount must be a whole number from 1 to 90.');
    out.discountPercent = n;
  }
  if ('defaultLockMinutes' in changes) {
    const n = Number(changes.defaultLockMinutes);
    if (!Number.isInteger(n) || n < 1 || n > MAX_LOCK_MINUTES) fail('invalid', 'The lock time must be from 1 minute to 28 days.');
    out.defaultLockMinutes = n;
  }
  if (!Object.keys(out).length) fail('invalid', 'Nothing to save.');
  return out;
}

function cleanPrevious(previous) {
  const out = {};
  const entries = previous && typeof previous === 'object' ? Object.entries(previous) : [];
  if (entries.length > MAX_ROLES) fail('invalid', 'Too many roles in one lock.');
  for (const [roleId, state] of entries) {
    if (!DISCORD_ID.test(roleId) || !state || typeof state !== 'object') fail('invalid', 'A saved permission is not valid.');
    out[roleId] = {};
    for (const key of STATE_KEYS) out[roleId][key] = STATES.has(state[key]) ? state[key] : 'neutral';
  }
  return out;
}

const lockOut = (data) => ({
  channelId: data.channelId, until: data.until ? toIso(data.until) : null,
  reason: data.reason || '', by: data.by || '', previous: data.previous || {}
});

export default handler(async ({ body, request }) => {
  requireBot(request);
  const db = getDb();
  const guildId = discordId(body.guildId, 'The server');

  switch (body.action) {
    case 'get': {
      const [settings, locks] = await Promise.all([
        readSettings(db, guildId),
        db.collection('bot_locks').where('guildId', '==', guildId).get()
      ]);
      return { settings, locks: locks.docs.map(doc => lockOut(doc.data())) };
    }
    case 'save': {
      const changes = cleanChanges(body.changes);
      await settingsRef(db, guildId).set({ ...changes, updatedAt: new Date() }, { merge: true });
      return { settings: await readSettings(db, guildId) };
    }
    case 'lock': {
      const channelId = discordId(body.channelId, 'The channel');
      let until = null;
      if (body.until !== null && body.until !== undefined) {
        const ms = Date.parse(body.until);
        if (!Number.isFinite(ms)) fail('invalid', 'The unlock time is not valid.');
        until = new Date(ms);
      }
      await lockRef(db, guildId, channelId).set({
        guildId, channelId, until,
        reason: String(body.reason ?? '').slice(0, 300),
        by: String(body.by ?? '').slice(0, 64),
        previous: cleanPrevious(body.previous),
        lockedAt: new Date()
      });
      return { locked: true };
    }
    case 'unlock': {
      await lockRef(db, guildId, discordId(body.channelId, 'The channel')).delete();
      return { unlocked: true };
    }
    default: fail('invalid', 'Unknown action.');
  }
}, { auth: 'none' });

export const config = { path: '/api/bot-settings' };
