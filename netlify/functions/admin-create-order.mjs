/* POST /api/admin-create-order — staff with orders.manage,
   body { email, productId, planId, code?, pricePaid?, note? }.
   → { order: Order, emailSent, message }
   Fulfils an order by hand: the customer's account must already exist;
   a key is taken from stock, linked to the account and emailed. */
import { handler, fail, requireString, PRODUCT_ID, PLAN_ID, EMAIL } from './lib/http.mjs';
import { getAuth } from './lib/admin.mjs';
import { fulfilOrder } from './lib/orders.mjs';

export default handler(async ({ body }) => {
  if (typeof body.email !== 'string') fail('invalid', "Enter the customer's email address.");
  const address = body.email.trim().toLowerCase();
  if (address.length > 254 || !EMAIL.test(address)) fail('invalid', "That doesn't look like an email address.");
  const productId = requireString(body.productId, { name: 'The product', max: 40, pattern: PRODUCT_ID });
  const planId = requireString(body.planId, { name: 'The plan', max: 20, pattern: PLAN_ID });
  if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') fail('invalid', "The note isn't valid.");
  if (body.code !== undefined && body.code !== null && typeof body.code !== 'string') fail('invalid', "The discount code isn't valid.");

  let customer;
  try {
    customer = await getAuth().getUserByEmail(address);
  } catch (e) {
    if (e && e.code === 'auth/user-not-found') {
      fail('not-found', 'No account uses that email address. The customer has to sign up on the site first.');
    }
    throw e;
  }

  const result = await fulfilOrder({
    uid: customer.uid,
    email: customer.email || address,
    productId,
    planId,
    code: body.code,
    pricePaid: body.pricePaid,
    note: body.note,
    source: 'admin'
  });
  return { order: result.order, emailSent: result.emailSent, message: result.message };
}, { auth: 'staff', permission: 'orders.manage' });

export const config = { path: '/api/admin-create-order' };
