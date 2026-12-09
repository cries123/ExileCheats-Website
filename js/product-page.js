/* ============================================================
   Exile Cheats — everything on a public page that comes from the
   product catalog (js/catalog.js), so prices, plans, requirements
   and setup steps are written in one place only.

   Anywhere on a page:
     data-from-price="exile-rr"   the lowest key price.
                                  The nearest [data-price-wrap] is hidden
                                  while the product has nothing on sale.
     data-stage="exile-fn"        the stage of an unreleased product,
                                  e.g. "In development".

   Inside a container with data-product="exile-rr":
     data-plans                   one card per plan, with its price
     data-requirements            a <ul> of what the product needs
     data-setup                   an <ol> of the setup steps, in order

   The defaults are drawn straight away; the page is drawn again if
   the saved catalog turns out to be different.
   ============================================================ */
import { DEFAULT_CATALOG, loadCatalog, money, planLabel } from './catalog.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const plansOnSale = (product) =>
  product && product.released && Array.isArray(product.plans)
    ? product.plans.slice().sort((a, b) => a.days - b.days)
    : [];

function renderFromPrices(catalog) {
  document.querySelectorAll('[data-from-price]').forEach(node => {
    const plans = plansOnSale(catalog[node.dataset.fromPrice]);
    const wrap = node.closest('[data-price-wrap]') || node;
    if (plans.length) node.textContent = money(Math.min(...plans.map(p => p.price)));
    wrap.hidden = !plans.length;
  });
}

function renderStages(catalog) {
  document.querySelectorAll('[data-stage]').forEach(node => {
    const product = catalog[node.dataset.stage];
    if (product && !product.released && product.stage) node.textContent = product.stage;
  });
}

function planCard(product, plan) {
  const card = el('article', 'price-card glass-card');
  card.append(
    el('h3', 'duration', planLabel(plan.days)),
    el('p', 'price', money(plan.price)),
    el('p', 'period', plan.days > 1 ? money(plan.price / plan.days) + ' per day' : '24 hours from first use')
  );
  const choose = el('a', 'btn btn-ghost', 'Choose ' + planLabel(plan.days));
  choose.href = 'products.html?plan=' + encodeURIComponent(plan.id) + '#' + product.id;
  card.append(choose);
  return card;
}

function renderPlans(box, product) {
  const plans = plansOnSale(product);
  box.replaceChildren(...plans.map(plan => planCard(product, plan)));
  if (!plans.length) box.append(el('p', 'catalog-empty', product.name + ' isn’t on sale right now.'));
}

function renderRequirements(list, product) {
  list.replaceChildren(...product.requirements.map(text => el('li', '', text)));
  const wrap = list.closest('[data-requirements-wrap]') || list;
  wrap.hidden = !product.requirements.length;
}

function renderSetup(list, product) {
  list.replaceChildren(...product.setupSteps.map(step => {
    const item = el('li');
    item.append(el('h3', '', step.title));
    if (step.text) item.append(el('p', '', step.text));
    if (step.code) {
      const pre = el('pre');
      pre.append(el('code', '', step.code));
      item.append(pre);
    }
    return item;
  }));
  const wrap = list.closest('[data-setup-wrap]') || list;
  wrap.hidden = !product.setupSteps.length;
}

function renderProduct(catalog) {
  document.querySelectorAll('[data-product]').forEach(root => {
    const product = catalog[root.dataset.product];
    if (!product) return;
    root.querySelectorAll('[data-plans]').forEach(box => renderPlans(box, product));
    root.querySelectorAll('[data-requirements]').forEach(list => renderRequirements(list, product));
    root.querySelectorAll('[data-setup]').forEach(list => renderSetup(list, product));
  });
}

let drawn = '';
function render(catalog) {
  // Skip the second pass when the saved catalog matches what is already on the page.
  const snapshot = JSON.stringify(Object.keys(catalog).sort().map(id => {
    const p = catalog[id];
    return [id, p.name, p.released, p.stage || '', plansOnSale(p).map(x => [x.id, x.days, x.price]),
      p.requirements, p.setupSteps.map(s => [s.title, s.text || '', s.code || ''])];
  }));
  if (snapshot === drawn) return;
  drawn = snapshot;
  renderFromPrices(catalog);
  renderStages(catalog);
  renderProduct(catalog);
}

render(DEFAULT_CATALOG);
loadCatalog().then(render);
