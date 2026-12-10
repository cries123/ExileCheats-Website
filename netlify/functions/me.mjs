/* POST /api/me — verified, body {}.
   → { keys: [Key], orders: [Order], downloads: [Download],
       staff: null | { owner, roleName, permissions } }
   Keys are checked against KeyAuth at the same time, with a time limit.
   If KeyAuth isn't set up or doesn't answer, the keys come back with
   state 'unknown' instead of the whole call failing. */
import { handler } from './lib/http.mjs';
import { getDb, getAuth } from './lib/admin.mjs';
import { reviewsOf, discordForPage } from './lib/profile.mjs';
import { describeKeys, isUsable, byNewest } from './lib/keys.mjs';
import { toOrder } from './lib/orders.mjs';
import { getAllProducts } from './lib/catalog.mjs';
import { PERMISSIONS, cleanList } from './lib/permissions.mjs';
import { upgradeRoles } from './lib/team.mjs';

async function staffOf(db, user) {
  if (user.isAdmin) {
    // The owner's visit gives older roles the newer permissions, once.
    await upgradeRoles(db).catch(e => console.error('[me] roles not upgraded:', e && e.message ? e.message : e));
    return { owner: true, roleName: 'Owner', permissions: [...PERMISSIONS] };
  }
  const snap = await db.collection('staff_members').doc(user.uid).get();
  if (!snap.exists) return null;
  const data = snap.data();
  const role = data.roleId ? await db.collection('staff_roles').doc(data.roleId).get() : null;
  return { owner: false, roleName: role && role.exists ? String(role.data().name || '') : '', permissions: cleanList(data.permissions) };
}

export default handler(async ({ user }) => {
  const db = getDb();
  const [keySnap, orderSnap, products, staff, reviews, discord, record] = await Promise.all([
    db.collection('account_keys').where('uid', '==', user.uid).get(),
    db.collection('orders').where('uid', '==', user.uid).get(),   // sorted below: no composite index needed
    getAllProducts(db),
    staffOf(db, user),
    reviewsOf(db, user.uid),
    discordForPage(db, user.uid),
    getAuth().getUser(user.uid).catch(() => null)
  ]);

  const { keys, configured } = await describeKeys(
    keySnap.docs.map(doc => ({ key: doc.id, data: doc.data() }))
  );
  keys.sort(byNewest('linkedAt'));

  const orders = orderSnap.docs.map(doc => toOrder(doc.id, doc.data())).sort(byNewest('createdAt'));

  // The button is shown when a key looks usable or couldn't be checked;
  // /api/download makes the real decision when it is pressed.
  const mayDownload = (productId) => keys.some(k =>
    k.productId === productId && (isUsable(k, { configured }) || k.state === 'unknown'));

  // Per released product: the loader (the program update published on the
  // dashboard, the same file the auto-updater gets) and the zip, if any.
  const downloads = [];
  for (const p of Object.values(products)) {
    if (!p.released) continue;
    for (const [kind, file] of [['loader', p.update], ['zip', p.download]]) {
      if (!file) continue;
      downloads.push({
        productId: p.id,
        kind,
        version: file.version,
        fileName: file.fileName,
        size: file.size,
        updatedAt: file.updatedAt,
        allowed: mayDownload(p.id)
      });
    }
  }

  const created = record && record.metadata && record.metadata.creationTime ? Date.parse(record.metadata.creationTime) : NaN;
  const profile = {
    createdAt: Number.isFinite(created) ? new Date(created).toISOString() : null,
    discord,
    reviews: reviews.list,
    reviewCount: reviews.count,
    reviewAverage: reviews.average
  };
  return { keys, orders, downloads, staff, profile };
}, { auth: 'verified' });

export const config = { path: '/api/me' };
