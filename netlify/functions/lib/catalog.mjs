/* ============================================================
   Exile Cheats — the product catalog as the server sees it.
   Prices and plan lengths come from the `catalog/{productId}` docs
   the admin panel saves. The defaults below (the same numbers as
   js/catalog.js) are used only when a product has no saved doc, or its
   doc has no `plans` list at all. A saved list is used exactly as it
   is: a plan the owner removed in the admin panel is not for sale.
   ============================================================ */
import { toIso } from './config.mjs';

export const DEFAULT_PRODUCTS = Object.freeze({
  'exile-rr': {
    name: 'Exile RR',
    game: 'ROB RUN',
    released: true,
    plans: [
      { id: '1d', days: 1, price: 5.99 },
      { id: '7d', days: 7, price: 14.99 },
      { id: '30d', days: 30, price: 29.99 }
    ]
  },
  'exile-fn': { name: 'Exile FN', game: 'Fortnite', released: false, stage: 'In development', plans: [] },
  'exile-apex': { name: 'Exile Apex', game: 'Apex Legends', released: false, stage: 'Planned', plans: [] }
});

function cleanPlans(plans) {
  if (!Array.isArray(plans)) return [];
  return plans
    .filter(p => p && typeof p === 'object')
    .map(p => ({ id: String(p.id || p.days + 'd'), days: Number(p.days), price: Number(p.price) }))
    .filter(p => Number.isFinite(p.days) && p.days > 0 && Number.isFinite(p.price) && p.price > 0);
}

function cleanDownload(download) {
  if (!download || typeof download !== 'object') return null;
  const path = typeof download.path === 'string' ? download.path.trim() : '';
  const fileName = typeof download.fileName === 'string' ? download.fileName.trim() : '';
  if (!path || !fileName) return null;
  const size = Number(download.size);
  return {
    path,
    fileName,
    version: download.version === undefined || download.version === null ? '' : String(download.version),
    size: Number.isFinite(size) && size >= 0 ? size : 0,
    updatedAt: toIso(download.updatedAt)
  };
}

/* The program update the dashboard published (catalog/{id}.update), for the
   auto-updater: { path, fileName, version, hash, size, changelog, updatedAt }. */
export const UPDATE_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,30}$/;
function cleanUpdate(update) {
  if (!update || typeof update !== 'object') return null;
  const path = typeof update.path === 'string' ? update.path.trim() : '';
  const fileName = typeof update.fileName === 'string' ? update.fileName.trim() : '';
  const version = typeof update.version === 'string' ? update.version.trim() : '';
  const hash = typeof update.hash === 'string' ? update.hash.trim().toLowerCase() : '';
  if (!path || !/.exe$/i.test(fileName) || !UPDATE_VERSION.test(version) || !/^[0-9a-f]{64}$/.test(hash)) return null;
  const size = Number(update.size);
  return {
    path, fileName, version, hash,
    size: Number.isFinite(size) && size >= 0 ? size : 0,
    changelog: typeof update.changelog === 'string' ? update.changelog.slice(0, 500) : '',
    updatedAt: toIso(update.updatedAt)
  };
}

/* Merges a saved catalog doc (or nothing) with the defaults for that id.
   Returns null for an id that is neither saved nor a default. */
export function buildProduct(productId, data) {
  const fallback = DEFAULT_PRODUCTS[productId] || null;
  if (!data && !fallback) return null;
  const saved = data && typeof data === 'object' ? data : {};

  const plans = Array.isArray(saved.plans)
    ? cleanPlans(saved.plans)
    : (fallback ? fallback.plans.map(plan => ({ ...plan })) : []);
  plans.sort((a, b) => a.days - b.days);

  return {
    id: productId,
    name: typeof saved.name === 'string' && saved.name.trim() ? saved.name.trim() : (fallback ? fallback.name : productId),
    released: typeof saved.released === 'boolean' ? saved.released : Boolean(fallback && fallback.released),
    game: typeof saved.game === 'string' && saved.game.trim() ? saved.game.trim() : (fallback && fallback.game) || '',
    stage: typeof saved.stage === 'string' && saved.stage.trim() ? saved.stage.trim() : (fallback && fallback.stage) || '',
    plans,
    download: cleanDownload(saved.download),
    update: cleanUpdate(saved.update)
  };
}

export async function getProduct(db, productId) {
  const snap = await db.collection('catalog').doc(productId).get();
  return buildProduct(productId, snap.exists ? snap.data() : null);
}

export async function getAllProducts(db) {
  const snap = await db.collection('catalog').get();
  const products = {};
  for (const id of Object.keys(DEFAULT_PRODUCTS)) products[id] = buildProduct(id, null);
  snap.forEach(doc => {
    const product = buildProduct(doc.id, doc.data());
    if (product) products[doc.id] = product;
  });
  return products;
}

export const findPlan = (product, planId) =>
  (product && product.plans.find(p => p.id === planId)) || null;
