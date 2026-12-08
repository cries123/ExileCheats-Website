/* POST /api/hwid-reset — verified, body { key }.
   → { key: Key }
   The owner of the key only, once per key every 30 days. KeyAuth is
   called first; the reset is recorded only after KeyAuth accepts it. */
import { handler, fail } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { RESET_WINDOW_DAYS, DAY_MS, toMillis } from './lib/config.mjs';
import { normaliseKey, validKey, toKey } from './lib/keys.mjs';
import { createKeyAuth, keyauthConfigured, keyauthNotConfigured } from './lib/keyauth.mjs';

const NOT_YOURS = "That key isn't linked to your account.";

const dateText = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export default handler(async ({ body, user }) => {
  const key = normaliseKey(body.key);
  if (!key || !validKey(key)) fail('invalid', 'Choose the key to reset.');

  const db = getDb();
  const ref = db.collection('account_keys').doc(key);
  const snap = await ref.get();
  // The same answer for "no such key" and "someone else's key".
  if (!snap.exists || snap.data().uid !== user.uid) fail('not-found', NOT_YOURS);
  const data = snap.data();

  const now = Date.now();
  const last = toMillis(data.lastResetAt);
  if (last !== null && last + RESET_WINDOW_DAYS * DAY_MS > now) {
    fail('rate-limited', `This key was reset recently. You can reset it again on ${dateText(last + RESET_WINDOW_DAYS * DAY_MS)}.`);
  }

  if (!keyauthConfigured()) throw keyauthNotConfigured();
  const keyauth = createKeyAuth();
  const info = await keyauth.lookupKey(key);

  if (!info.exists) fail('not-found', "The license server doesn't know this key any more. Open a thread in the forum's Support section.");
  if (info.state === 'banned') fail('forbidden', "This key has been banned, so it can't be reset.");
  if (info.state === 'unused') fail('invalid', "This key hasn't been used yet, so it isn't locked to a PC. There's nothing to reset.");
  if (!info.username) fail('invalid', "This key has expired and isn't locked to a PC any more.");
  if (!info.hwidBound) fail('invalid', "This key isn't locked to a PC right now, so there's nothing to reset.");

  await keyauth.resetHwid(info.username);   // throws `upstream` if KeyAuth refuses

  const when = new Date(now);
  const updated = { ...data, lastResetAt: when, resetCount: (Number(data.resetCount) || 0) + 1 };
  try {
    await ref.update({ lastResetAt: when, resetCount: updated.resetCount });
  } catch (e) {
    // The reset itself went through; don't tell the customer it failed.
    console.error('[hwid-reset] reset done in KeyAuth but not recorded:', e);
  }

  return { key: toKey(key, updated, { ...info, hwidBound: false }, now) };
}, { auth: 'verified' });

export const config = { path: '/api/hwid-reset' };
