/* POST /api/admin-resend-delivery — staff with orders.manage, body { orderId }.
   → {}
   Sends the "your key" email for an existing order again. */
import { handler, fail, requireString } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { getProduct } from './lib/catalog.mjs';
import { sendDeliveryEmail } from './lib/orders.mjs';
import { EMAIL } from './lib/http.mjs';

export default handler(async ({ body }) => {
  const orderId = requireString(body.orderId, { name: 'The order number', max: 20, pattern: /^EX-[A-Z0-9]{8}$/ });

  const db = getDb();
  const ref = db.collection('orders').doc(orderId);
  const snap = await ref.get();
  if (!snap.exists) fail('not-found', 'There is no order with that number.');
  const order = snap.data();

  if (!order.uid || typeof order.email !== 'string' || !EMAIL.test(order.email)) {
    fail('invalid', "That order's account has been deleted, so there is no address to send to.");
  }
  if (typeof order.key !== 'string' || !order.key) fail('invalid', 'That order has no key to send yet.');

  const product = await getProduct(db, order.productId);
  await sendDeliveryEmail({
    to: order.email,
    productName: product ? product.name : order.productId,
    planDays: order.planDays,
    key: order.key,
    orderId
  });

  if (order.emailError) {
    try { await ref.update({ emailError: false }); } catch (e) { console.error('[admin-resend-delivery] could not clear the flag', e); }
  }
  return {};
}, { auth: 'staff', permission: 'orders.manage' });

export const config = { path: '/api/admin-resend-delivery' };
