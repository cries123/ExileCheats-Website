/* ============================================================
   Exile Cheats — home page: Exile RR with its keys and prices.
   Plans come from the catalog (js/catalog.js); the page already
   holds the default plans, so this only redraws when the saved
   catalog differs. The live status badge comes from js/status.js.
   ============================================================ */
import { DEFAULT_CATALOG, loadCatalog, money, planLabel } from './catalog.js';

const PRODUCT_ID = 'exile-rr';
const list = document.getElementById('hpPlans');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

// Same wording and maths as the Buy now page (js/store.js).
const perText = (plan) => plan.days > 1 ? money(plan.price / plan.days) + ' per day' : '24 hours from first use';

function planItem(product, plan, featured) {
  const item = el('li', 'hp-plan' + (featured ? ' is-featured' : ''));
  const buy = el('a', 'btn btn-sm ' + (featured ? 'btn-primary' : 'btn-ghost'), 'Buy ' + planLabel(plan.days));
  buy.href = 'products.html?plan=' + encodeURIComponent(plan.id) + '#' + product.id;
  item.append(
    el('span', 'hp-len', planLabel(plan.days)),
    el('span', 'hp-price', money(plan.price)),
    el('span', 'hp-per', perText(plan)),
    buy
  );
  return item;
}

let drawn = '';
function render(catalog) {
  const product = catalog[PRODUCT_ID];
  if (!product || !list) return;
  const plans = product.released && Array.isArray(product.plans)
    ? product.plans.slice().sort((a, b) => a.days - b.days)
    : [];
  const snapshot = JSON.stringify([plans.map(p => [p.id, p.days, p.price, !!p.featured]),
    ['exile-fn', 'exile-apex'].map(id => catalog[id] && catalog[id].stage)]);
  if (snapshot === drawn) return;
  drawn = snapshot;

  if (plans.length) {
    // The highlighted plan is the one the Buy now page picks first: the featured one.
    const featured = plans.find(p => p.featured) || null;
    list.replaceChildren(...plans.map(p => planItem(product, p, p === featured)));
    list.dataset.count = String(plans.length);
  } else {
    const empty = el('li', 'hp-empty', product.name + ' isn’t on sale right now.');
    list.replaceChildren(empty);
    list.dataset.count = '0';
  }

  document.querySelectorAll('[data-hp-stage]').forEach(node => {
    const p = catalog[node.dataset.hpStage];
    if (p && !p.released && p.stage) node.textContent = p.stage;
  });
}

// The defaults are already in the page; draw them again so the markup and the catalog never drift.
render(DEFAULT_CATALOG);
loadCatalog().then(render);

// ---- Live status on the artwork ----
const badge = document.getElementById('hpStatus');
const badgeText = document.getElementById('hpStatusText');
if (badge) {
  import('./status.js').then(({ watchStatus }) => {
    watchStatus((status, meta) => {
      if (!meta) { badge.hidden = true; return; }
      badge.className = 'status-badge hp-status ' + meta.cls;
      badgeText.textContent = meta.label;
      badge.hidden = false;
    }, () => { badge.hidden = true; });
  }).catch(() => { badge.hidden = true; });
}
