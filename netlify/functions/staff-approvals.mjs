/* POST /api/staff-approvals — any staff.
     {}                                  → { pending, decided, mine, canApprove }
     { id, decision: 'approve' | 'reject', note? } → { request }
   pending/decided: requests this person may approve; mine: their own. */
import { handler } from './lib/http.mjs';
import { getDb, getAuth } from './lib/admin.mjs';
import { NEEDS_APPROVAL, approvalFor } from './lib/permissions.mjs';
import { listRequests, decide } from './lib/requests.mjs';

export default handler(async ({ body, user }) => {
  const db = getDb();
  if (body.id) return decide(db, getAuth(), user, body);
  const canApprove = Object.keys(NEEDS_APPROVAL).filter(a => approvalFor(user, a) === 'do');
  return { ...(await listRequests(db, user)), canApprove };
}, { auth: 'staff' });

export const config = { path: '/api/staff-approvals' };
