/* POST /api/admin-key-lookup — staff with customers.view, body { query }.
   → { matches: [ { customer: { uid, email, name } | null, key: StaffKey } ] }
   query is an order number, an email, a key or a forum username. A key
   nobody has linked comes back with customer null, if KeyAuth knows it.
   Without the KeyAuth seller key the keys still come back, with state
   'unknown', so the page can say KeyAuth isn't connected. */
import { handler, requireString } from './lib/http.mjs';
import { getDb, getAuth } from './lib/admin.mjs';
import { createKeyAuth, keyauthConfigured } from './lib/keyauth.mjs';
import { findKeys, staffKey, customerFor } from './lib/staff.mjs';

const MAX_MATCHES = 20;

export default handler(async ({ body }) => {
  const query = requireString(body.query, { name: 'The search', max: 120 });
  const db = getDb();
  const auth = getAuth();

  const found = (await findKeys(db, auth, query)).slice(0, MAX_MATCHES);
  const configured = keyauthConfigured();
  const keyauth = configured ? createKeyAuth() : null;
  const now = Date.now();

  const matches = [];
  for (const { key, data } of found) {
    let info = null;
    if (keyauth) {
      try { info = await keyauth.lookupKey(key); } catch { info = null; }
    }
    // An unlinked key only counts if KeyAuth knows it.
    if (!data && !(info && info.exists)) continue;
    matches.push({
      customer: data && data.uid ? await customerFor(db, auth, data.uid) : null,
      key: await staffKey(db, key, data || {}, info, now)
    });
  }
  return { matches, keyauthConfigured: configured };
}, { auth: 'staff', permission: 'customers.view' });

export const config = { path: '/api/admin-key-lookup' };
