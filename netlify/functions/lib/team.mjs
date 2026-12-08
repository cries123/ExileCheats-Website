/* ============================================================
   Exile Cheats — the staff team, for the owner's Staff page.
   See lib/permissions.mjs for what the stored records hold.
   ============================================================ */
import { ADMIN_UID, toIso } from './config.mjs';
import { DEFAULT_ROLES, cleanList, effective } from './permissions.mjs';

const roles = (db) => db.collection('staff_roles');
const members = (db) => db.collection('staff_members');

/* Roles made before account bans and approvals existed get them once:
   the Manager role gains everything new except approving added time; the
   Support role may ask for bans, deletions and new keys (asking changes
   nothing until someone approves); an Owner role with every permission is
   added. Version 2 = done. */
const ROLES_VERSION = 2;
const ADDED_IN_2 = {
  manager: ['accounts.ban', 'accounts.delete', 'keys.generate', 'approve.bans', 'approve.accounts', 'approve.keys'],
  support: ['accounts.ban', 'accounts.delete', 'keys.generate']
};
export async function upgradeRoles(db) {
  const metaRef = db.collection('staff_meta').doc('roles');
  const meta = await metaRef.get();
  if (meta.exists && Number(meta.data().version) >= ROLES_VERSION) return false;
  const existing = await roles(db).get();
  if (!existing.empty) {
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
