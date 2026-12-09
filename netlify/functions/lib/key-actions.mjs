/* Changing one key in KeyAuth (the admin panel's key tools), shared by
   /api/admin-key-action and by approved requests. */
import { fail } from './http.mjs';
import { getDb } from './admin.mjs';
import { createKeyAuth, keyauthConfigured, keyauthNotConfigured } from './keyauth.mjs';
import { staffKey, recordChange } from './staff.mjs';

/* Throws ApiError when KeyAuth refuses or the key can't take the change.
   → the key as staff see it afterwards. */
export async function applyKeyAction({ key, action, amount = null, unit = null, reason, by }, db = getDb()) {
  if (!keyauthConfigured()) throw keyauthNotConfigured();
  const keyauth = createKeyAuth();
  const info = await keyauth.lookupKey(key);
  if (!info.exists) fail('not-found', "The license server doesn't know this key.");

  const needsUser = () => {
    if (info.state === 'unused' && action === 'ban') fail('invalid', "This key hasn't been used yet, so KeyAuth has no user to ban. Delete the key in KeyAuth instead.");
    if (info.state === 'unused') fail('invalid', "This key hasn't been used yet, so there's no subscription to change. Its time starts on first use.");
    if (!info.username) fail('invalid', "This key's user is gone from the license server, so it can't be changed.");
  };

  if (action === 'reset-hwid') {
    needsUser();
    if (!info.hwidBound) fail('invalid', "This key isn't locked to a PC right now, so there's nothing to reset.");
    await keyauth.resetHwid(info.username);
  } else if (action === 'add-time') {
    needsUser();
    await keyauth.addDays(info.username, amount);
  } else if (action === 'remove-time') {
    needsUser();
    if (info.state === 'expired') fail('invalid', 'This key has already run out, so there is no time to remove.');
    await keyauth.removeSeconds(info.username, unit === 'days' ? amount * 86400 : amount * 3600);
  } else if (action === 'ban') {
    needsUser();
    if (info.state === 'banned') fail('invalid', 'This key is already banned.');
    await keyauth.ban(info.username, reason);
  } else if (action === 'unban') {
    if (info.state !== 'banned') fail('invalid', "This key isn't banned.");
    needsUser();
    await keyauth.unban(info.username);
  }

  await recordChange(db, { key, action, amount, unit, reason, by });

  const doc = await db.collection('account_keys').doc(key).get();
  const fresh = await createKeyAuth().lookupKey(key).catch(() => null);
  return staffKey(db, key, doc.exists ? doc.data() : {}, fresh);
}
