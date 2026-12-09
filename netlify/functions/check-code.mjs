/* POST /api/check-code — verified, body { code, productId, planId }.
   → { code, percent, price, finalPrice } */
import { handler, fail, requireString, PRODUCT_ID, PLAN_ID } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { quote, normaliseCode } from './lib/orders.mjs';
import { limits } from './lib/ratelimit.mjs';

export default handler(async ({ body, user }) => {
  const productId = requireString(body.productId, { name: 'The product', max: 40, pattern: PRODUCT_ID });
  const planId = requireString(body.planId, { name: 'The plan', max: 20, pattern: PLAN_ID });
  const code = normaliseCode(body.code);
  if (!code) fail('invalid', 'Enter a discount code.');

  const db = getDb();
  await limits.checkCode(db, user.uid);

  const result = await quote(db, { productId, planId, code });
  return { code: result.code, percent: result.percent, price: result.price, finalPrice: result.finalPrice };
}, { auth: 'verified' });

export const config = { path: '/api/check-code' };
