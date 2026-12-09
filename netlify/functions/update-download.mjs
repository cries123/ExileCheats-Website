/* POST /api/update-download — public, for the ExileRR auto-updater.
     body { key }   the customer's license key (the one the program runs with)
     → { version, url, fileName, hash, size, changelog, expiresAt }
   Also used by the website's Download page (download.html).
   url: a link to the latest program update that works for five minutes.
   Only for a real Exile RR key that is active or not yet used:
     - a key on an Exile Cheats account (bought here, or linked on the
       dashboard), checked with KeyAuth; or
     - a key on no account that KeyAuth knows and calls active or unused.
   Expired, banned or unknown keys are refused (403). Limited per
   connection and per key, so the address can't be used to guess keys. */
import { handler, fail, ApiError } from './lib/http.mjs';
import { getDb, getBucket } from './lib/admin.mjs';
import { getProduct } from './lib/catalog.mjs';
import { normaliseKey, validKey, describeKeys, isUsable } from './lib/keys.mjs';
import { consume, hashId, HOUR } from './lib/ratelimit.mjs';
import { UPDATER_PRODUCT } from './version.mjs';

const LINK_LIFETIME_MS = 5 * 60 * 1000;
const REFUSED = 'That key can’t download updates. It may have expired or been banned. Check it at exilecheats.net/dashboard.';

export default handler(async ({ body, ip }) => {
  const db = getDb();
  await consume(db, `upd_ip_${hashId(ip)}`, {
    kind: 'update-ip', max: 60, windowMs: HOUR,
    message: (wait) => `Too many update requests from this connection. Try again in ${wait}.`
  });
  const key = normaliseKey(body.key);
  if (!validKey(key)) fail('invalid', 'Send the license key the program runs with.');
  await consume(db, `upd_key_${hashId(key)}`, {
    kind: 'update-key', max: 20, windowMs: HOUR,
    message: (wait) => `Too many update requests for this key. Try again in ${wait}.`
  });

  const product = await getProduct(db, UPDATER_PRODUCT);
  if (!product || !product.update) fail('not-found', 'No update has been published yet.');

  const snap = await db.collection('account_keys').doc(key).get();
  const data = snap.exists ? snap.data() : null;
  if (data && data.productId !== UPDATER_PRODUCT) fail('forbidden', REFUSED);
  const { keys, configured, failed } = await describeKeys([{ key, data: data || {} }]);
  const info = keys[0];
  // A key on no account is only trusted when KeyAuth itself vouches for it.
  const usable = data ? isUsable(info, { configured }) : (info.state === 'active' || info.state === 'unused');
  if (!usable) {
    if (failed && info.state === 'unknown') throw new ApiError('upstream', 'We couldn’t check the key just now. Try again in a minute.');
    fail('forbidden', REFUSED);
  }

  const update = product.update;
  if (!update.path.startsWith(`downloads/${UPDATER_PRODUCT}/`) || update.path.includes('..')) {
    console.error('[update-download] the update path is outside the product folder');
    fail('not-found', 'No update has been published yet.');
  }
  const fileName = update.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\/]/g, '_');
  const expires = Date.now() + LINK_LIFETIME_MS;
  let url;
  try {
    const file = getBucket().file(update.path);
    const [exists] = await file.exists();
    if (!exists) {
      console.error(`[update-download] ${update.path} is in the catalog but not in Storage`);
      fail('not-found', 'The update isn’t available right now. Try again later.');
    }
    [url] = await file.getSignedUrl({ version: 'v4', action: 'read', expires, responseDisposition: `attachment; filename="${fileName}"` });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    console.error('[update-download] could not sign a link:', e);
    throw new ApiError('upstream', 'The update isn’t available right now. Try again in a minute.');
  }
  return { version: update.version, url, fileName, hash: update.hash, size: update.size, changelog: update.changelog, expiresAt: new Date(expires).toISOString() };
}, { auth: 'none' });

export const config = { path: '/api/update-download' };
