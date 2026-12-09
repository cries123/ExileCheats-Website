/* POST /api/download — verified, body { productId, kind? }.
   kind: 'zip' (default, the product's download) or 'loader' (the program
   update published on the dashboard, the same file the auto-updater gets).
   → { url, fileName }
   A signed link to the product's zip in Firebase Storage that works for
   five minutes. Only for an account holding a key for that product that
   is active or not yet used. */
import { handler, fail, ApiError, requireString, PRODUCT_ID } from './lib/http.mjs';
import { getDb, getBucket } from './lib/admin.mjs';
import { getProduct } from './lib/catalog.mjs';
import { describeKeys, isUsable } from './lib/keys.mjs';

const LINK_LIFETIME_MS = 5 * 60 * 1000;

/* A file name safe to put inside a Content-Disposition header. */
function headerFileName(name) {
  const clean = String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\\/]/g, '_').trim();
  return clean || 'download.zip';
}

export default handler(async ({ body, user }) => {
  const productId = requireString(body.productId, { name: 'The product', max: 40, pattern: PRODUCT_ID });

  const kind = body.kind === 'loader' ? 'loader' : 'zip';

  const db = getDb();
  const product = await getProduct(db, productId);
  const chosen = product && product.released ? (kind === 'loader' ? product.update : product.download) : null;
  if (!chosen) fail('not-found', "There's no download for that product yet.");

  const path = chosen.path;
  // Only files under downloads/ are ever handed out, whatever the catalog says.
  if (!path.startsWith('downloads/') || path.includes('..') || path.includes('//')) {
    console.error(`[download] catalog/${productId} points outside downloads/`);
    fail('not-found', "There's no download for that product yet.");
  }

  const keySnap = await db.collection('account_keys').where('uid', '==', user.uid).get();
  const entries = keySnap.docs
    .map(doc => ({ key: doc.id, data: doc.data() }))
    .filter(entry => entry.data.productId === productId);
  if (entries.length === 0) fail('forbidden', `You need a ${product.name} key on your account to download it.`);

  const { keys, configured, failed } = await describeKeys(entries);
  if (!keys.some(k => isUsable(k, { configured }))) {
    if (failed && keys.some(k => k.state === 'unknown')) {
      throw new ApiError('upstream', "We couldn't check your key just now. Try again in a minute.");
    }
    fail('forbidden', `Your ${product.name} key has expired or been banned. You need an active key to download.`);
  }

  const fileName = headerFileName(chosen.fileName);
  let url;
  try {
    const file = getBucket().file(path);
    const [exists] = await file.exists();
    if (!exists) {
      console.error(`[download] ${path} is in the catalog but not in Storage`);
      fail('not-found', "The file isn't available right now. Open a thread in the forum's Support section.");
    }
    [url] = await file.getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + LINK_LIFETIME_MS,
      responseDisposition: `attachment; filename="${fileName}"`
    });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    console.error('[download] could not sign a link (is Firebase Storage enabled, and STORAGE_BUCKET right?):', e);
    throw new ApiError('upstream', "The download isn't available right now. Try again in a minute.");
  }

  return { url, fileName };
}, { auth: 'verified' });

export const config = { path: '/api/download' };
