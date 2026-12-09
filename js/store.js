/* ============================================================
   Exile Cheats — Buy now page.
   Plans and prices come from the catalog (js/catalog.js), the same
   one every other page reads. Buying needs a signed-in account with
   a confirmed email; the purchase itself is handed to the site's own
   server through js/api.js.

   The account layer, the server calls and the live status are loaded
   after the plans are on the page, so prices never wait on them.
   ============================================================ */
import { DEFAULT_CATALOG, loadCatalog, money, planLabel } from './catalog.js';

const PRODUCT_ID = 'exile-rr';
const SIGN_IN_URL = 'account.html?next=products.html';
const CONFIRM_URL = 'account.html';
const AFTER_PAYING = 'Your key is emailed to you and shows in your dashboard under Order history.';

const $ = (id) => document.getElementById(id);
const form = $('rrForm');
const select = $('rrPlan');
const priceEl = $('rrPrice');
const wasEl = $('rrWas');
const perEl = $('rrPer');
const notice = $('rrNotice');
const terms = $('acceptTerms');
const termsBox = $('buyTerms');
const authLink = $('rrAuthLink');
const buyBtn = $('rrBuy');
const codeWrap = $('rrCode');
const codeToggle = $('rrCodeToggle');
const codeBox = $('rrCodeBox');
const codeInput = $('rrCodeInput');
const codeApply = $('rrCodeApply');
const codeRemove = $('rrCodeRemove');
const codeMsg = $('rrCodeMsg');

let product = DEFAULT_CATALOG[PRODUCT_ID];
let session = null;        // null while signed out (or until the account layer answers)
let discount = null;       // { code, percent, price, finalPrice, planId } once a code is accepted
let codeCheck = 0;         // drops the answer to a code check that a newer one has replaced
let planChosen = false;    // true once the buyer has picked a plan themselves
// A standing message about the product's status; shown whenever nothing more specific is.
let statusNotice = { text: '', isError: false };

const plansOnSale = () => (product.released ? product.plans : []);
const currentPlan = () => plansOnSale().find(p => p.id === select.value) || null;
const isVerified = () => Boolean(session && session.verified);

// ---- Server calls ----
const apiModule = import('./api.js');
async function callApi(name, body) {
  let api;
  try {
    ({ api } = await apiModule);
  } catch (e) {
    throw { code: 'network', message: 'No connection. Check your internet and try again.' };
  }
  return api(name, body);
}

function errorText(err) {
  if (err && err.code === 'not-configured') return 'Online checkout isn’t open yet. Check back soon.';
  if (err && err.code && err.message) return err.message;
  return 'That didn’t go through. Try again in a moment.';
}

// ---- Plans and total ----
function renderPlans(preferred) {
  const plans = plansOnSale();
  select.replaceChildren(...plans.map(p => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = planLabel(p.days) + ' — ' + money(p.price);
    return opt;
  }));
  select.disabled = !plans.length;

  if (plans.length) {
    // ?plan= accepts a plan id (7d) or a number of days (7).
    const wanted = plans.find(p => p.id === preferred || String(p.days) === String(preferred))
      || plans.find(p => p.featured)
      || plans[0];
    select.value = wanted.id;
  }
  renderTotal();
  renderAccess();
}

function renderTotal() {
  const plan = currentPlan();
  if (!plan) {
    priceEl.textContent = '';
    wasEl.hidden = true;
    perEl.textContent = product.name + ' isn’t on sale right now.';
    return;
  }
  const applied = discount && discount.planId === plan.id ? discount : null;
  const total = applied ? applied.finalPrice : plan.price;
  priceEl.textContent = money(total);
  wasEl.textContent = applied ? money(applied.price) : '';
  wasEl.hidden = !applied;
  perEl.textContent = plan.days > 1 ? money(total / plan.days) + ' per day' : '24 hours from first use';
}

function showNotice(text, isError) {
  const shown = text ? { text, isError } : statusNotice;
  notice.textContent = shown.text;
  notice.hidden = !shown.text;
  notice.classList.toggle('is-error', Boolean(shown.isError));
}

// ---- Who may buy: signed in, with a confirmed email ----
function renderAccess() {
  const onSale = plansOnSale().length > 0;
  const verified = isVerified();

  authLink.hidden = !onSale || verified;
  buyBtn.hidden = !onSale || !verified;
  codeWrap.hidden = !onSale || !verified;

  if (!session) {
    authLink.textContent = 'Sign in to buy';
    authLink.href = SIGN_IN_URL;
  } else if (!verified) {
    authLink.textContent = 'Confirm your email to buy';
    authLink.href = CONFIRM_URL;
  }
  if (!verified && discount) clearCode();
}

// ---- Discount code ----
function showCodeMessage(text, isError) {
  codeMsg.textContent = text;
  codeMsg.hidden = !text;
  codeMsg.classList.toggle('is-error', Boolean(isError));
}

function clearCode() {
  codeCheck++;
  discount = null;
  codeInput.value = '';
  codeApply.disabled = false;
  codeRemove.hidden = true;
  showCodeMessage('');
  showNotice('');
  renderTotal();
}

async function applyCode() {
  const plan = currentPlan();
  const code = codeInput.value.trim().toUpperCase();
  if (!plan) return;
  if (!code) {
    discount = null;
    codeRemove.hidden = true;
    renderTotal();
    showCodeMessage('Type your code first.', true);
    codeInput.focus();
    return;
  }

  const check = ++codeCheck;
  codeApply.disabled = true;
  showCodeMessage('Checking the code…');
  try {
    const answer = await callApi('check-code', { code, productId: PRODUCT_ID, planId: plan.id });
    if (check !== codeCheck) return;
    discount = {
      code: answer.code || code,
      percent: Number(answer.percent),
      price: Number(answer.price),
      finalPrice: Number(answer.finalPrice),
      planId: plan.id
    };
    codeInput.value = discount.code;
    codeRemove.hidden = false;
    showCodeMessage('Code ' + discount.code + ' applied: ' + discount.percent + '% off.');
    showNotice('');
  } catch (err) {
    if (check !== codeCheck) return;
    discount = null;
    codeRemove.hidden = true;
    showCodeMessage(errorText(err), true);
  } finally {
    if (check === codeCheck) {
      codeApply.disabled = false;
      renderTotal();
    }
  }
}

codeToggle.addEventListener('click', () => {
  const open = codeBox.hidden;
  codeBox.hidden = !open;
  codeToggle.setAttribute('aria-expanded', String(open));
  if (open) codeInput.focus();
});
codeApply.addEventListener('click', applyCode);
codeRemove.addEventListener('click', () => { clearCode(); codeInput.focus(); });
codeInput.addEventListener('keydown', (e) => {
  // Enter in the code field applies the code; it must not submit the purchase.
  if (e.key === 'Enter') { e.preventDefault(); applyCode(); }
});

select.addEventListener('change', () => {
  planChosen = true;
  showNotice('');
  renderTotal();
  // A code is priced per plan, so check it again for the plan just chosen.
  if (discount) applyCode();
});

terms.addEventListener('change', () => {
  termsBox.classList.remove('needs-attention');
  if (terms.checked && notice.classList.contains('is-error')) showNotice('');
});

// ---- Purchase ----
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const plan = currentPlan();
  if (!plan) return;
  if (!isVerified()) { window.location.href = authLink.href; return; }

  if (!terms.checked) {
    termsBox.classList.add('needs-attention');
    termsBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    terms.focus({ preventScroll: true });
    showNotice('Tick the box at the top of the page to accept the terms, then buy.', true);
    return;
  }

  if (codeApply.disabled) {
    showNotice('Your code is still being checked. Press Buy now again in a moment.', true);
    return;
  }
  const typed = codeInput.value.trim().toUpperCase();
  const applied = discount && discount.planId === plan.id ? discount : null;
  if (typed && (!applied || applied.code !== typed)) {
    codeBox.hidden = false;
    codeToggle.setAttribute('aria-expanded', 'true');
    showNotice('Press Apply to use your code, or clear the code field, then buy.', true);
    return;
  }

  buyBtn.disabled = true;
  showNotice('');
  try {
    const body = { productId: PRODUCT_ID, planId: plan.id };
    if (applied) body.code = applied.code;
    const answer = await callApi('checkout', body);
    // The server answers with the payment page to continue on, once a payment provider is connected.
    if (answer && typeof answer.url === 'string' && /^https:\/\//i.test(answer.url)) {
      window.location.href = answer.url;
      return;
    }
    showNotice('Order received. ' + AFTER_PAYING);
  } catch (err) {
    showNotice(errorText(err), err && err.code !== 'not-configured');
  } finally {
    buyBtn.disabled = false;
  }
});

// ---- First paint from the defaults, then the saved catalog ----
const requested = new URLSearchParams(window.location.search).get('plan');
renderPlans(requested);

loadCatalog().then(catalog => {
  const saved = catalog[PRODUCT_ID];
  if (!saved) return;
  const before = JSON.stringify([product.released, product.plans.map(p => [p.id, p.days, p.price])]);
  const after = JSON.stringify([saved.released, saved.plans.map(p => [p.id, p.days, p.price])]);
  const chosen = select.value;
  product = saved;
  if (before === after) return;
  // Keep a plan the buyer picked; otherwise fall back to the link's ?plan=, then the default.
  renderPlans(planChosen ? chosen : requested);
  if (discount) applyCode();
});

// ---- Account: the forum account is the site account ----
import('./forum-data.js').then(({ watchSession }) => {
  watchSession((current) => {
    session = current;
    showNotice('');
    renderAccess();
  });
}).catch(() => { /* the "Sign in to buy" link still leads to the account page */ });

// ---- Live status: warn the buyer when the product shouldn't be used right now ----
const badge = $('rrStatus');
const badgeText = $('rrStatusText');

import('./status.js').then(({ watchStatus }) => {
  watchStatus((status, meta) => {
    if (!meta) return;
    badge.className = 'status-badge ' + meta.cls;
    badgeText.textContent = meta.label;
    badge.hidden = false;

    if (status.cheatStatus === 'detected') {
      statusNotice = { text: product.name + ' is marked Detected right now. Don’t play until the status page shows Undetected again.', isError: true };
    } else if (status.cheatStatus === 'updating') {
      statusNotice = { text: product.name + ' is updating right now. Wait for Undetected on the status page before you play.', isError: false };
    } else {
      statusNotice = { text: '', isError: false };
    }
    showNotice('');
  });
}).catch(() => { /* the status page link in the menu still works */ });
