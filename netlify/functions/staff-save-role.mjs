/* POST /api/staff-save-role — owner only,
   body { id?, name, permissions: [ids] }.  No id = a new role.
   → { role }  Everyone with the role gets the change at once. */
import { handler, fail, requireString } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { cleanList } from './lib/permissions.mjs';
import { loadRoles, refreshRoleMembers } from './lib/team.mjs';

export default handler(async ({ body }) => {
  const name = requireString(body.name, { name: 'The role name', min: 2, max: 30 });
  const permissions = cleanList(body.permissions);
  const db = getDb();
  const roleList = await loadRoles(db);
  const id = typeof body.id === 'string' && body.id ? body.id : null;
  if (id && !roleList.some(r => r.id === id)) fail('not-found', "That role doesn't exist any more. Reload the page.");
  if (roleList.some(r => r.id !== id && r.name.toLowerCase() === name.toLowerCase())) fail('conflict', 'Another role already has that name.');

  const ref = id ? db.collection('staff_roles').doc(id) : db.collection('staff_roles').doc();
  await ref.set(id ? { name, permissions } : { name, permissions, createdAt: new Date() }, { merge: true });
  const role = { id: ref.id, name, permissions };
  const members = id ? await refreshRoleMembers(db, role) : 0;
  return { role: { ...role, members } };
}, { auth: 'admin' });

export const config = { path: '/api/staff-save-role' };
