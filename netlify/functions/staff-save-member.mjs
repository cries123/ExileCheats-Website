/* POST /api/staff-save-member — owner only,
   body { email, roleId, grant: [ids], revoke: [ids], discordId? }.
   discordId: their Discord user ID (17–20 digits) so they can answer live
   chat from Discord; '' unlinks it, left out keeps it.
   → { member }
   Adds the account with that email to the team, or updates them if they
   are on it already. They need a site account first. */
import { handler, fail, requireString, EMAIL } from './lib/http.mjs';
import { getDb, getAuth } from './lib/admin.mjs';
import { ADMIN_UID } from './lib/config.mjs';
import { loadRoles, writeMember, toMember } from './lib/team.mjs';

export default handler(async ({ body, user }) => {
  const email = requireString(body.email, { name: 'The email address', max: 254, pattern: EMAIL });
  if (typeof body.roleId !== 'string' || !body.roleId) fail('invalid', 'Choose a role.');
  const discordId = body.discordId === undefined ? undefined : String(body.discordId || '').trim();
  if (discordId && !/^\d{15,22}$/.test(discordId)) fail('invalid', "That isn't a Discord user ID. It's a long number: turn on Developer Mode in Discord, right-click the person and choose Copy User ID.");
  const db = getDb();
  const roleList = await loadRoles(db);
  const role = roleList.find(r => r.id === body.roleId);
  if (!role) fail('invalid', "That role doesn't exist any more. Reload the page.");

  const account = await getAuth().getUserByEmail(email).catch(() => null);
  if (!account) fail('not-found', 'No account uses that email. They need to create an account on the site first.');
  if (account.uid === ADMIN_UID) fail('invalid', "That's your own account. The owner can already do everything.");

  const ref = db.collection('staff_members').doc(account.uid);
  const existing = await ref.get();
  const profile = await db.collection('forum_users').doc(account.uid).get();
  const fields = {
    email: account.email || email,
    name: profile.exists && typeof profile.data().name === 'string' ? profile.data().name : '',
    roleId: role.id,
    grant: body.grant,
    revoke: body.revoke
  };
  if (discordId !== undefined) {
    if (discordId) {
      const taken = await db.collection('staff_members').where('discordId', '==', discordId).get();
      if (taken.docs.some(doc => doc.id !== account.uid)) fail('conflict', 'Another staff member already has that Discord ID.');
    }
    fields.discordId = discordId;
  }
  if (!existing.exists) { fields.addedAt = new Date(); fields.addedBy = user.email || user.uid; }
  await writeMember(db, account.uid, fields, role);
  const saved = (await ref.get()).data();
  return { member: toMember({ uid: account.uid, ...saved }, roleList) };
}, { auth: 'admin' });

export const config = { path: '/api/staff-save-member' };
