/* POST /api/staff-list — owner only, body {}.
   → { roles: [{ id, name, permissions, members }], members: [Member] } */
import { handler } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { loadRoles, loadMembers, toMember } from './lib/team.mjs';

export default handler(async () => {
  const db = getDb();
  const roleList = await loadRoles(db);
  const memberList = (await loadMembers(db)).map(m => toMember(m, roleList))
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
  return {
    roles: roleList.map(r => ({ ...r, members: memberList.filter(m => m.roleId === r.id).length })),
    members: memberList
  };
}, { auth: 'admin' });

export const config = { path: '/api/staff-list' };
