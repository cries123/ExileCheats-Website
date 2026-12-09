/* GET /api/version.json — public, for the ExileRR auto-updater.
     → { version, url, hash, changelog, size, updatedAt }
   The latest program update the dashboard published (Products → Exile RR →
   Program updates). The file itself is private: the program downloads it
   from `url` (POST /api/update-download) with the customer's license key.
   hash: SHA-256 of the file, lowercase hex; the program checks it after
   downloading. Never cached, so a release reaches every program on its
   next launch. */
import { json } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { getProduct } from './lib/catalog.mjs';

export const UPDATER_PRODUCT = 'exile-rr';
const DOWNLOAD_URL = 'https://exilecheats.net/api/update-download';
const NO_CACHE = { 'cache-control': 'no-cache, no-store, must-revalidate', 'access-control-allow-origin': '*' };

export function versionOut(update) {
  return {
    version: update.version,
    url: DOWNLOAD_URL,
    hash: update.hash,
    changelog: update.changelog,
    size: update.size,
    updatedAt: update.updatedAt
  };
}

export default async (request) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json(405, { ok: false, code: 'invalid', message: 'This address only accepts GET requests.' }, { allow: 'GET', ...NO_CACHE });
  }
  try {
    const product = await getProduct(getDb(), UPDATER_PRODUCT);
    if (!product || !product.update) {
      return json(404, { ok: false, code: 'not-found', message: 'No update has been published yet.' }, NO_CACHE);
    }
    return new Response(JSON.stringify(versionOut(product.update), null, 2), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', ...NO_CACHE }
    });
  } catch (e) {
    console.error('[version] could not read the update:', e);
    return json(503, { ok: false, code: 'upstream', message: 'The update check is not available right now. Try again later.' }, NO_CACHE);
  }
};

export const config = { path: '/api/version.json' };
