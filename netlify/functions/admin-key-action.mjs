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
import { staffKey } from './lib/staff.mjs';
import { applyKeyAction } from './lib/key-actions.mjs';
import { approvalFor } from './lib/permissions.mjs';
import { createRequest, targetOfKey } from './lib/requests.mjs';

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

  const db = getDb();
  const by = user.email || user.uid;
  if (action === 'add-time' && approvalFor(user, 'add-time') === 'ask') {
    const request = await createRequest(db, user, { action: 'add-time', params: { key, amount }, reason, target: await targetOfKey(db, key), summary: `Add ${amount} ${amount === 1 ? 'day' : 'days'} to ${key}` });
    const doc = await db.collection('account_keys').doc(key).get();
    const info = keyauthConfigured() ? await createKeyAuth().lookupKey(key).catch(() => null) : null;
    return { requested: true, request, key: await staffKey(db, key, doc.exists ? doc.data() : {}, info) };
  }
  return { key: await applyKeyAction({ key, action, amount, unit, reason, by }, db) };
}, { auth: 'staff', permission: (body) => NEEDS[body && body.action] });

export const config = { path: '/api/admin-key-action' };
