/* ============================================================
   Exile Cheats — product catalog.
   One place for product names, plans, prices and setup steps.
   The admin panel saves each product to the `catalog` collection;
   whatever is saved there replaces the defaults below, so a price
   or a setup step changed in the admin panel shows on every page.

   Firebase is loaded only when loadCatalog() runs, so a page can
   show DEFAULT_CATALOG straight away and still renders if the
   saved catalog can't be reached.
   ============================================================ */

export const DEFAULT_CATALOG = {
  'exile-rr': {
    id: 'exile-rr',
    name: 'Exile RR',
    game: 'ROB RUN',
    released: true,
    page: 'exile-rr.html',
    plans: [
      { id: '1d', days: 1, price: 5.99 },
      { id: '7d', days: 7, price: 14.99, featured: true },
      { id: '30d', days: 30, price: 29.99 }
    ],
    requirements: [
      'Windows 10 or 11, 64-bit',
      'Memory integrity (HVCI) and virtualization-based security turned off',
      'Microsoft Vulnerable Driver Blocklist turned off',
      'Microsoft Edge WebView2 Runtime installed',
      'An administrator account'
    ],
    setupSteps: [
      { title: 'Prepare Windows', text: 'Turn off Memory integrity and the Vulnerable Driver Blocklist in Windows Security, then restart your PC.' },
      { title: 'Load the driver', text: 'Open a command prompt as administrator in the folder you unzipped and run the command below.', code: 'kdmapper.exe --indPages read.sys' },
      { title: 'Start the loader', text: 'Run ExileRR.exe as administrator and enter your key the first time it asks. The time on your key starts from this first use.' },
      { title: 'Play', text: 'Check the status page, then start ROB RUN. Press INSERT to open or close the menu.' }
    ],
    download: null
  },
  'exile-fn': {
    id: 'exile-fn', name: 'Exile FN', game: 'Fortnite', released: false, stage: 'In development',
    page: 'exile-fn.html', plans: [], requirements: [], setupSteps: [], download: null
  },
  'exile-apex': {
    id: 'exile-apex', name: 'Exile Apex', game: 'Apex Legends', released: false, stage: 'Planned',
    page: 'exile-apex.html', plans: [], requirements: [], setupSteps: [], download: null
  }
};

export const money = (n) => '$' + Number(n).toFixed(2);
export const planLabel = (days) => days + (Number(days) === 1 ? ' day' : ' days');

function clean(product, fallback) {
  const out = { ...fallback, ...product, id: fallback.id };
  const plans = Array.isArray(product.plans) ? product.plans : fallback.plans;
  out.plans = plans
    .map(p => ({ id: String(p.id || p.days + 'd'), days: Number(p.days), price: Number(p.price), featured: Boolean(p.featured) }))
    .filter(p => p.days > 0 && p.price > 0)
    .sort((a, b) => a.days - b.days);
  out.setupSteps = (Array.isArray(product.setupSteps) ? product.setupSteps : fallback.setupSteps)
    .filter(s => s && s.title)
    .map(s => ({ title: String(s.title), text: String(s.text || ''), code: s.code ? String(s.code) : '' }));
  out.requirements = (Array.isArray(product.requirements) ? product.requirements : fallback.requirements).map(String);
  return out;
}

let loading = null;
/* Resolves to { 'exile-rr': product, ... }. Never rejects: if the saved catalog
   can't be read, the defaults are returned. */
export function loadCatalog() {
  if (!loading) {
    loading = import('./firebase.js').then(({ db, collection, getDocs }) => getDocs(collection(db, 'catalog'))).then(snap => {
      const out = {};
      for (const id of Object.keys(DEFAULT_CATALOG)) out[id] = clean({}, DEFAULT_CATALOG[id]);
      snap.forEach(d => {
        const fallback = DEFAULT_CATALOG[d.id] || { id: d.id, name: d.id, game: '', released: false, page: '', plans: [], requirements: [], setupSteps: [], download: null };
        out[d.id] = clean(d.data(), fallback);
      });
      return out;
    }).catch(() => {
      const out = {};
      for (const id of Object.keys(DEFAULT_CATALOG)) out[id] = clean({}, DEFAULT_CATALOG[id]);
      return out;
    });
  }
  return loading;
}
