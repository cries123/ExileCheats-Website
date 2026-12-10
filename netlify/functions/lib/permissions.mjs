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
  'accounts.ban', 'accounts.delete', 'keys.generate',
  'approve.bans', 'approve.accounts', 'approve.keys', 'approve.time',
  'forum.moderate', 'forum.ban',
  'orders.view', 'sales.view', 'orders.manage', 'stock.manage', 'codes.manage',
  'products.manage', 'status.manage'
]);
const KNOWN = new Set(PERMISSIONS);

const SUPPORT = ['customers.view', 'keys.reset', 'keys.time', 'chat.answer', 'forum.moderate', 'accounts.ban', 'accounts.delete', 'keys.generate'];
export const DEFAULT_ROLES = Object.freeze([
  { id: 'support', name: 'Support', permissions: [...SUPPORT] },
  { id: 'moderator', name: 'Moderator', permissions: ['forum.moderate', 'forum.ban'] },
  // Support's work, plus approving (and doing directly) bans, deletions and new keys,
  // and the sales figures (totals only, no orders).
  { id: 'manager', name: 'Manager', permissions: [...SUPPORT, 'approve.bans', 'approve.accounts', 'approve.keys', 'sales.view'] },
  { id: 'owner', name: 'Owner', permissions: [...PERMISSIONS] }
]);

/* Actions that staff must have approved, unless they hold the approval
   permission themselves (the owner account never needs approval).
     act      the permission to do or ask for it
     approve  the permission to approve it (and to do it without asking) */
export const NEEDS_APPROVAL = Object.freeze({
  ban: { act: 'accounts.ban', approve: 'approve.bans', label: 'Ban account' },
  unban: { act: 'accounts.ban', approve: 'approve.bans', label: 'Unban account' },
  delete: { act: 'accounts.delete', approve: 'approve.accounts', label: 'Delete account' },
  generate: { act: 'keys.generate', approve: 'approve.keys', label: 'Generate keys' },
  'add-time': { act: 'keys.time', approve: 'approve.time', label: 'Add time' },
  'add-time-all': { act: 'keys.time-all', approve: 'approve.time', label: 'Add time to every active key' }
});

/* For a signed-in staff user ({ isAdmin, permissions }) and an action:
   'do' (go ahead), 'ask' (make a request) or null (not allowed at all). */
export function approvalFor(user, action) {
  const rule = NEEDS_APPROVAL[action];
  if (!rule) return null;
  if (user.isAdmin || user.permissions.includes(rule.approve)) return 'do';
  return user.permissions.includes(rule.act) ? 'ask' : null;
}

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
