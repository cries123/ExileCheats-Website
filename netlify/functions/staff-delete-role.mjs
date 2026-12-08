/* POST /api/staff-delete-role — owner only, body { id }.
   → {}  Refused while anyone still has the role. */
import { handler, fail } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';

export default handler(async ({ body }) => {
  if (typeof body.id !== 'string' || !body.id) fail('invalid', 'Choose a role.');
  const db = getDb();
  const ref = db.collection('staff_roles').doc(body.id);
  if (!(await ref.get()).exists) fail('not-found', "That role doesn't exist any more.");
  const using = await db.collection('staff_members').where('roleId', '==', body.id).get();
  if (!using.empty) fail('conflict', `${using.size} staff member${using.size === 1 ? ' has' : 's have'} this role. Give them another role first.`);
  await ref.delete();
  return {};
}, { auth: 'admin' });

export const config = { path: '/api/staff-delete-role' };
