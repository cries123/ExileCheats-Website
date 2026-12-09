/* POST /api/staff-search — staff with customers.view, body { query }.
   → { accounts: [AccountSummary], keys: [key] }
   The Customers page's master search: an email, a username, a key or an
   order number finds the account, even one that never bought anything.
   keys are keys that no account has linked (shown with the key tools). */
import { handler } from './lib/http.mjs';
import { getDb, getAuth } from './lib/admin.mjs';
import { searchAccounts } from './lib/accounts.mjs';

export default handler(async ({ body }) => searchAccounts(getDb(), getAuth(), String(body.query ?? '').slice(0, 120)),
  { auth: 'staff', permission: 'customers.view' });

export const config = { path: '/api/staff-search' };
