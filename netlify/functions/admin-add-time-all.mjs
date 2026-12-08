/* POST /api/admin-add-time-all — staff with keys.time-all, body { days, reason }.
   → { ok: true }
   Adds days to every KeyAuth user whose subscription is still running:
   the make-good for time lost while a product was Detected or Updating
   (see the Refund Policy). Logged once, under the key '*'. */
import { handler, fail, requireString } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { createKeyAuth, keyauthConfigured, keyauthNotConfigured } from './lib/keyauth.mjs';
import { recordChange } from './lib/staff.mjs';

export default handler(async ({ body, user }) => {
  const days = Number(body.days);
  if (!Number.isInteger(days) || days < 1 || days > 30) fail('invalid', 'The number of days must be a whole number from 1 to 30.');
  const reason = requireString(body.reason, { name: 'The reason', min: 3, max: 300 });

  if (!keyauthConfigured()) throw keyauthNotConfigured();
  await createKeyAuth().addDaysToAllActive(days);
  await recordChange(getDb(), { key: '*', action: 'add-time-all', amount: days, unit: 'days', reason, by: user.email || user.uid });
  return { ok: true };
}, { auth: 'staff', permission: 'keys.time-all' });

export const config = { path: '/api/admin-add-time-all' };
