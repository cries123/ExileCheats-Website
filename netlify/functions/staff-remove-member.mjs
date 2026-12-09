/* POST /api/staff-remove-member — owner only, body { uid }.
   → {}  Their staff access ends at once (the rules read the record). */
import { handler, fail } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { syncForumBadge } from './lib/team.mjs';

export default handler(async ({ body }) => {
  if (typeof body.uid !== 'string' || !/^[^/]{1,128}$/.test(body.uid)) fail('invalid', 'Choose a staff member.');
  const db = getDb();
  const ref = db.collection('staff_members').doc(body.uid);
  if (!(await ref.get()).exists) fail('not-found', "That person isn't on the team.");
  await ref.delete();
  await syncForumBadge(db, body.uid, false);
  return {};
}, { auth: 'admin' });

export const config = { path: '/api/staff-remove-member' };
