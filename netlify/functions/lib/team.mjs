/* ============================================================
   Exile Cheats — the staff team, for the owner's Staff page.
   See lib/permissions.mjs for what the stored records hold.
   ============================================================ */
import { ADMIN_UID, toIso } from './config.mjs';
import { DEFAULT_ROLES, cleanList, effective } from './permissions.mjs';

const roles = (db) => db.collection('staff_roles');
const members = (db) => db.collection('staff_members');

/* Changes to the starting roles, made once each on sites that already have
   roles (staff_meta/roles.version says how far it got):
   2  Support may ask for bans, deletions and new keys (asking changes
      nothing until someone approves); Manager gains them and the approvals;
      an Owner role with every permission is added.
   3  Manager becomes exactly Support's permissions plus approving bans,
      deletions and new keys (the owner's choice, 2026-12-08).
   4  Manager gains See sales (the owner's choice, 2026-12-10). */
const ROLES_VERSION = 4;
const MANAGER_EXTRAS = ['approve.bans', 'approve.accounts', 'approve.keys', 'sales.view'];
const ADDED_IN_2 = {
  manager: ['accounts.ban', 'accounts.delete', 'keys.generate', 'approve.bans', 'approve.accounts', 'approve.keys'],
  support: ['accounts.ban', 'accounts.delete', 'keys.generate']
};
export async function upgradeRoles(db) {
  const metaRef = db.collection('staff_meta').doc('roles');
  const meta = await metaRef.get();
  const version = meta.exists ? Number(meta.data().version) || 0 : 0;
  if (version >= ROLES_VERSION) return false;
  const existing = await roles(db).get();
  if (!existing.empty && version < 2) {
    const now = new Date();
    for (const [id, added] of Object.entries(ADDED_IN_2)) {
      const role = existing.docs.find(d => d.id === id);
      if (!role) continue;
      const permissions = cleanList([...cleanList(role.data().permissions), ...added]);
      await role.ref.update({ permissions });
      await refreshRoleMembers(db, { id, permissions });
    }
    if (!existing.docs.some(d => d.id === 'owner')) {
      const owner = DEFAULT_ROLES.find(r => r.id === 'owner');
      await roles(db).doc('owner').set({ name: owner.name, permissions: [...owner.permissions], createdAt: now });
    }
  }
  if (!existing.empty && version < 3) {
    const [support, manager] = await Promise.all([roles(db).doc('support').get(), roles(db).doc('manager').get()]);
    if (manager.exists) {
      const base = support.exists ? cleanList(support.data().permissions) : DEFAULT_ROLES.find(r => r.id === 'support').permissions;
      const permissions = cleanList([...base, ...MANAGER_EXTRAS]);
      await manager.ref.update({ permissions });
      await refreshRoleMembers(db, { id: 'manager', permissions });
    }
  }
  if (!existing.empty && version < 4) {
    // Manager gains See sales; the Owner role (saved with the list of its day) gets it too.
    for (const id of version < 3 ? ['owner'] : ['manager', 'owner']) {
      const role = await roles(db).doc(id).get();
      if (!role.exists) continue;
      const permissions = cleanList([...cleanList(role.data().permissions), 'sales.view']);
      await role.ref.update({ permissions });
      await refreshRoleMembers(db, { id, permissions });
    }
  }
  await metaRef.set({ version: ROLES_VERSION, upgradedAt: new Date() });
  return true;
}

/* The roles, creating the starting set the first time. */
export async function loadRoles(db) {
  let snap = await roles(db).get();
  if (snap.empty) {
    const now = new Date();
    await Promise.all(DEFAULT_ROLES.map(r =>
      roles(db).doc(r.id).set({ name: r.name, permissions: [...r.permissions], createdAt: now })));
    await db.collection('staff_meta').doc('roles').set({ version: ROLES_VERSION, upgradedAt: now });
    snap = await roles(db).get();
  } else if (await upgradeRoles(db)) {
    snap = await roles(db).get();
  }
  return snap.docs.map(doc => ({ id: doc.id, name: String(doc.data().name || doc.id), permissions: cleanList(doc.data().permissions) }));
}

export async function loadMembers(db) {
  const snap = await members(db).get();
  return snap.docs.map(doc => ({ uid: doc.id, ...doc.data() }));
}

export function toMember(m, roleList) {
  const role = roleList.find(r => r.id === m.roleId);
  return {
    uid: m.uid,
    email: m.email || '',
    name: m.name || '',
    roleId: m.roleId || '',
    roleName: role ? role.name : '',
    discordId: typeof m.discordId === 'string' ? m.discordId : '',
    grant: cleanList(m.grant),
    revoke: cleanList(m.revoke),
    permissions: cleanList(m.permissions),
    addedAt: toIso(m.addedAt)
  };
}

/* Writes a member's worked-out permissions and keeps their forum
   profile's Staff badge in step with forum.moderate. */
export async function writeMember(db, uid, fields, role) {
  const permissions = role ? effective(role.permissions, fields.grant, fields.revoke) : [];
  const record = { ...fields, grant: cleanList(fields.grant), revoke: cleanList(fields.revoke), permissions };
  await members(db).doc(uid).set(record, { merge: true });
  await syncForumBadge(db, uid, permissions.includes('forum.moderate'));
  return record;
}

export async function syncForumBadge(db, uid, staff) {
  if (uid === ADMIN_UID) return;
  try {
    const ref = db.collection('forum_users').doc(uid);
    const snap = await ref.get();
    if (snap.exists && Boolean(snap.data().staff) !== staff) await ref.update({ staff });
  } catch (e) {
    console.error('[team] forum badge not updated:', e);
  }
}

/* After a role changes: rework every member who has it. */
export async function refreshRoleMembers(db, role) {
  const snap = await members(db).where('roleId', '==', role.id).get();
  for (const doc of snap.docs) {
    const m = doc.data();
    await writeMember(db, doc.id, { grant: m.grant, revoke: m.revoke }, role);
  }
  return snap.size;
}
