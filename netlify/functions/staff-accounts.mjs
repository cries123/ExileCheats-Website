/* POST /api/staff-accounts — staff with customers.view, body {}.
   → { accounts: [ { uid, email, name, verified, createdAt, lastSignInAt,
                     keys, orders, banned, staff } ], total, truncated }
   Everyone with an account on the site, newest first: the sign-ins from
   Firebase Authentication, with their forum username and how many keys and
   orders each has. Read-only; the key tools work from the search. */
import { handler } from './lib/http.mjs';
import { getDb, getAuth } from './lib/admin.mjs';
import { ADMIN_UID } from './lib/config.mjs';

const MAX_ACCOUNTS = 5000;   // plenty for now; past this the list says it was cut short
const iso = (value) => {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const countBy = (docs, field) => {
  const counts = new Map();
  for (const doc of docs) {
    const id = doc.data()[field];
    if (typeof id === 'string' && id) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
};

export default handler(async () => {
  const db = getDb();
  const auth = getAuth();

  const users = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken && users.length < MAX_ACCOUNTS);
  const truncated = Boolean(pageToken);

  // Small collections: read them whole rather than one lookup per person.
  const [profiles, keys, orders, bans, staff] = await Promise.all([
    db.collection('forum_users').get(),
    db.collection('account_keys').get(),
    db.collection('orders').get(),
    db.collection('forum_bans').get(),
    db.collection('staff_members').get()
  ]);
  const nameOf = new Map(profiles.docs.map(doc => [doc.id, doc.data().name]));
  const keyCount = countBy(keys.docs, 'uid');
  const orderCount = countBy(orders.docs, 'uid');
  const banned = new Set(bans.docs.map(doc => doc.id));
  const staffIds = new Set(staff.docs.map(doc => doc.id));

  const accounts = users.slice(0, MAX_ACCOUNTS).map(u => ({
    uid: u.uid,
    email: u.email || '',
    name: typeof nameOf.get(u.uid) === 'string' ? nameOf.get(u.uid) : '',
    verified: Boolean(u.emailVerified),
    disabled: Boolean(u.disabled),
    createdAt: iso(u.metadata && u.metadata.creationTime),
    lastSignInAt: iso(u.metadata && (u.metadata.lastRefreshTime || u.metadata.lastSignInTime)),
    keys: keyCount.get(u.uid) || 0,
    orders: orderCount.get(u.uid) || 0,
    banned: banned.has(u.uid),
    staff: u.uid === ADMIN_UID ? 'owner' : (staffIds.has(u.uid) ? 'staff' : null)
  })).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  return { accounts, total: accounts.length, truncated };
}, { auth: 'staff', permission: 'customers.view' });

export const config = { path: '/api/staff-accounts' };
