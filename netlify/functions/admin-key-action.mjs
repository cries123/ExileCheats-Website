/* POST /api/admin-key-action — staff with keys.reset / keys.time / keys.ban,
   body { key, action, amount?, unit?, reason }.
   → { key: StaffKey }
   action: 'reset-hwid' | 'add-time' | 'remove-time' | 'ban' | 'unban'
     add-time     amount 1–365, unit 'days'
     remove-time  amount 1–365 'days' or 1–8760 'hours'
   KeyAuth is changed first; the change is logged (with the reason, for
   staff) and shown on the customer's dashboard (without it). A staff HWID
   reset does not use up the customer's own reset. */
import { handler, fail, requireString } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { normaliseKey, validKey } from './lib/keys.mjs';
import { createKeyAuth, keyauthConfigured, keyauthNotConfigured } from './lib/keyauth.mjs';
import { staffKey, recordChange } from './lib/staff.mjs';

const ACTIONS = new Set(['reset-hwid', 'add-time', 'remove-time', 'ban', 'unban']);
/* The staff permission each action needs (the owner has them all). */
const NEEDS = Object.freeze({
  'reset-hwid': 'keys.reset', 'add-time': 'keys.time', 'remove-time': 'keys.time', ban: 'keys.ban', unban: 'keys.ban'
});

function wholeNumber(value, min, max, what) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) fail('invalid', `${what} must be a whole number from ${min} to ${max}.`);
  return n;
}

export default handler(async ({ body, user }) => {
  const key = normaliseKey(body.key);
  if (!key || !validKey(key)) fail('invalid', 'Choose a key.');
  const action = typeof body.action === 'string' ? body.action : '';
  if (!ACTIONS.has(action)) fail('invalid', 'Choose what to do with the key.');
  const reason = requireString(body.reason, { name: 'The reason', min: 3, max: 300 });

  let amount = null;
  let unit = null;
  if (action === 'add-time') {
    unit = 'days';
    if (body.unit !== undefined && body.unit !== 'days') fail('invalid', 'Time can only be added in whole days.');
    amount = wholeNumber(body.amount, 1, 365, 'The number of days');
  }
  if (action === 'remove-time') {
    unit = body.unit === 'hours' ? 'hours' : body.unit === 'days' ? 'days' : '';
    if (!unit) fail('invalid', 'Choose days or hours.');
    amount = unit === 'days'
      ? wholeNumber(body.amount, 1, 365, 'The number of days')
      : wholeNumber(body.amount, 1, 8760, 'The number of hours');
  }

  if (!keyauthConfigured()) throw keyauthNotConfigured();
  const db = getDb();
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

  await recordChange(db, { key, action, amount, unit, reason, by: user.email || user.uid });

  const doc = await db.collection('account_keys').doc(key).get();
  const fresh = await createKeyAuth().lookupKey(key).catch(() => null);
  return { key: await staffKey(db, key, doc.exists ? doc.data() : {}, fresh) };
}, { auth: 'staff', permission: (body) => NEEDS[body && body.action] });

export const config = { path: '/api/admin-key-action' };
