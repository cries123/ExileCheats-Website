/* POST /api/me — verified, body {}.
   → { keys: [Key], orders: [Order], downloads: [Download] }
   Keys are checked against KeyAuth at the same time, with a time limit.
   If KeyAuth isn't set up or doesn't answer, the keys come back with
   state 'unknown' instead of the whole call failing. */
import { handler } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { describeKeys, isUsable, byNewest } from './lib/keys.mjs';
import { toOrder } from './lib/orders.mjs';
import { getAllProducts } from './lib/catalog.mjs';

export default handler(async ({ user }) => {
  const db = getDb();
  const [keySnap, orderSnap, products] = await Promise.all([
    db.collection('account_keys').where('uid', '==', user.uid).get(),
    db.collection('orders').where('uid', '==', user.uid).get(),   // sorted below: no composite index needed
    getAllProducts(db)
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

  return { keys, orders, downloads };
}, { auth: 'verified' });

export const config = { path: '/api/me' };
