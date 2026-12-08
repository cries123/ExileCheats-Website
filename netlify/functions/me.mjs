/* POST /api/me — verified, body {}.
   → { keys: [Key], orders: [Order], downloads: [Download],
       staff: null | { owner, roleName, permissions } }
   Keys are checked against KeyAuth at the same time, with a time limit.
   If KeyAuth isn't set up or doesn't answer, the keys come back with
   state 'unknown' instead of the whole call failing. */
import { handler } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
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
  const [keySnap, orderSnap, products, staff] = await Promise.all([
    db.collection('account_keys').where('uid', '==', user.uid).get(),
    db.collection('orders').where('uid', '==', user.uid).get(),   // sorted below: no composite index needed
    getAllProducts(db),
    staffOf(db, user)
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

  const downloads = Object.values(products)
    .filter(p => p.released && p.download)
    .map(p => ({
      productId: p.id,
      version: p.download.version,
      fileName: p.download.fileName,
      size: p.download.size,
      updatedAt: p.download.updatedAt,
      allowed: mayDownload(p.id)
    }));

  return { keys, orders, downloads, staff };
}, { auth: 'verified' });

export const config = { path: '/api/me' };
