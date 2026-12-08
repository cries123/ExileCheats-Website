/* POST /api/checkout — verified, body { productId, planId, code? }.
   No payment provider has been chosen yet, so this always answers
   `not-configured`. When one is, its webhook calls fulfilOrder() in
   lib/orders.mjs with source 'checkout'. */
import { handler, ApiError } from './lib/http.mjs';

export default handler(async () => {
  throw new ApiError('not-configured', "Online checkout isn't open yet.");
}, { auth: 'verified' });

export const config = { path: '/api/checkout' };
