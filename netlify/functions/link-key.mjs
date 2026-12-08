/* POST /api/link-key — verified, body { key, productId? }.
   → { key: Key }
   For a customer who bought a key somewhere other than this site's
   checkout (a reseller). The key must exist in KeyAuth and must not
   belong to another account. Ten attempts an hour per account, whether
   they work or not, so keys can't be guessed. */
import { handler, fail, PRODUCT_ID } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { normaliseKey, validKey, toKey } from './lib/keys.mjs';
import { createKeyAuth, keyauthConfigured, keyauthNotConfigured } from './lib/keyauth.mjs';
import { getProduct, findPlan } from './lib/catalog.mjs';
import { limits } from './lib/ratelimit.mjs';

const NOT_FOUND = "We couldn't find that key. Check it for typos and try again.";
const TAKEN = 'That key is already linked to another account.';

export default handler(async ({ body, user }) => {
  const db = getDb();
  await limits.linkKey(db, user.uid);

  const key = normaliseKey(body.key);
  if (!key) fail('invalid', 'Enter your license key.');
  if (!validKey(key)) fail('invalid', "That doesn't look like a license key. Keys are 10 to 80 characters with no spaces.");

  const requestedProduct = body.productId === undefined || body.productId === null || body.productId === ''
    ? 'exile-rr'
    : body.productId;
  if (typeof requestedProduct !== 'string' || !PRODUCT_ID.test(requestedProduct)) fail('invalid', "That product isn't valid.");

  const ref = db.collection('account_keys').doc(key);
  const keyauth = createKeyAuth();

  const existing = await ref.get();
  if (existing.exists) {
    if (existing.data().uid !== user.uid) fail('conflict', TAKEN);
    // Already theirs: answer with it as it stands.
    const info = keyauthConfigured() ? await keyauth.lookupKey(key).catch(() => null) : null;
    return { key: toKey(key, existing.data(), info) };
  }

  if (!keyauthConfigured()) throw keyauthNotConfigured();
  const info = await keyauth.lookupKey(key);   // throws `upstream` if KeyAuth can't be read
  if (!info.exists) fail('not-found', NOT_FOUND);
  if (info.state === 'banned') fail('forbidden', "That key has been banned, so it can't be linked.");

  // Which product is it for? A key that came from this site's stock says so itself.
  let productId = requestedProduct;
  let planId = null;
  let planDays = info.durationDays || null;

  const stockSnap = await db.collection('key_stock').where('key', '==', key).limit(1).get();
  if (!stockSnap.empty) {
    const stock = stockSnap.docs[0].data();
    // Still for sale: nobody has bought it, so nobody can claim it.
    if (stock.status === 'available') fail('not-found', NOT_FOUND);
    if (typeof stock.productId === 'string' && PRODUCT_ID.test(stock.productId)) productId = stock.productId;
    if (typeof stock.planId === 'string') planId = stock.planId;
  }

  const product = await getProduct(db, productId);
  if (!product) fail('invalid', "That product isn't valid.");
  const plan = planId ? findPlan(product, planId) : null;
  if (plan) planDays = plan.days;

  const record = {
    uid: user.uid,
    productId,
    planId: plan ? plan.id : null,
    planDays,
    source: 'linked',
    orderId: null,
    linkedAt: new Date(),
    lastResetAt: null,
    resetCount: 0
  };

  // Created inside a transaction so two accounts linking the same key at the
  // same moment can't both succeed.
  const stored = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      if (snap.data().uid !== user.uid) fail('conflict', TAKEN);
      return snap.data();
    }
    tx.set(ref, record);
    return record;
  });

  return { key: toKey(key, stored, info) };
}, { auth: 'verified' });

export const config = { path: '/api/link-key' };
