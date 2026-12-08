/* ============================================================
   Exile Cheats — staff permissions, the server's copy (the one that
   counts). Keep in step with js/staff-permissions.js (labels for the
   dashboard) and with firestore.rules / storage.rules.

   staff_roles/{id}:   { name, permissions: [ids], createdAt }
   staff_members/{uid}: { email, name, roleId, grant: [ids], revoke: [ids],
                          permissions: [effective ids], addedAt, addedBy }
     `permissions` is worked out by the server from the role, grant and
     revoke, and rewritten whenever any of them changes, so the Firestore
     and Storage rules only have to read one list.
   The owner (ADMIN_UID) is never a member: they can do everything.
   ============================================================ */
export const PERMISSIONS = Object.freeze([
  'customers.view', 'keys.reset', 'keys.time', 'keys.ban', 'keys.time-all', 'chat.answer',
  'forum.moderate', 'forum.ban',
  'orders.view', 'orders.manage', 'stock.manage', 'codes.manage',
  'products.manage', 'status.manage'
]);
const KNOWN = new Set(PERMISSIONS);

export const DEFAULT_ROLES = Object.freeze([
  { id: 'support', name: 'Support', permissions: ['customers.view', 'keys.reset', 'keys.time', 'chat.answer', 'forum.moderate'] },
  { id: 'moderator', name: 'Moderator', permissions: ['forum.moderate', 'forum.ban'] },
  { id: 'manager', name: 'Manager', permissions: [...PERMISSIONS] }
]);

/* Known ids only, each once, in the list's order. */
export function cleanList(list) {
  if (!Array.isArray(list)) return [];
  const wanted = new Set(list.filter(p => typeof p === 'string'));
  return PERMISSIONS.filter(p => wanted.has(p));
}

export const isPermission = (p) => KNOWN.has(p);

/* Role, plus "always allow", minus "never allow" (never wins). */
export function effective(rolePermissions, grant, revoke) {
  const no = new Set(cleanList(revoke));
  const yes = new Set([...cleanList(rolePermissions), ...cleanList(grant)]);
  return PERMISSIONS.filter(p => yes.has(p) && !no.has(p));
}
