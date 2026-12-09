/* POST /api/staff-account — staff with customers.view, body { uid }.
   → { account: AccountSummary (with ban), orders: [Order], keys: [key] } */
import { handler, fail } from './lib/http.mjs';
import { getDb, getAuth } from './lib/admin.mjs';
import { accountPage, UID } from './lib/accounts.mjs';

export default handler(async ({ body }) => {
  const uid = String(body.uid ?? '');
  if (!UID.test(uid)) fail('invalid', 'Choose an account.');
  return accountPage(getDb(), getAuth(), uid);
}, { auth: 'staff', permission: 'customers.view' });

export const config = { path: '/api/staff-account' };
