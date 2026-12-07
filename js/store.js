/* ============================================================
   Exile Cheats — Buy now page.
   Plans and prices come from the `products` collection the admin
   panel manages, so a price change there shows up here.
   ============================================================ */
import { db, collection, getDocs } from './firebase.js';
import { watchStatus } from './status.js';

/* Payment link for each plan, keyed by access length in days.
   Paste the checkout URL from your payment provider between the quotes.
   While a link is empty, the Purchase button tells the buyer checkout isn't open yet.
   (A `checkoutUrl` field on a plan in Firestore overrides the link here.) */
const CHECKOUT_LINKS = {
  1: '',
  7: '',
  30: ''
};

// Shown until the live prices load, and if they can't be loaded.
const FALLBACK_PLANS = [
  { duration: 1, price: 5.99 },
  { duration: 7, price: 14.99, featured: true },
  { duration: 30, price: 29.99 }
];

const form = document.getElementById('rrForm');
const select = document.getElementById('rrPlan');
const priceEl = document.getElementById('rrPrice');
const perEl = document.getElementById('rrPer');
const notice = document.getElementById('rrNotice');
const terms = document.getElementById('acceptTerms');
const termsBox = document.getElementById('buyTerms');

let plans = FALLBACK_PLANS;
// A standing message about the product's status; shown whenever nothing more specific is.
let statusNotice = { text: '', isError: false };

const money = (n) => '$' + Number(n).toFixed(2);
const lengthLabel = (days) => days + (days === 1 ? ' day' : ' days');
const currentPlan = () => plans.find(p => String(p.duration) === select.value) || plans[0];

function renderPlans(preferred) {
  select.innerHTML = '';
  plans.forEach(p => {
    const opt = document.createElement('option');
    opt.value = String(p.duration);
    opt.textContent = lengthLabel(p.duration) + ' — ' + money(p.price);
    select.appendChild(opt);
  });
  const wanted = plans.find(p => String(p.duration) === String(preferred))
    || plans.find(p => p.featured)
    || plans[0];
  select.value = String(wanted.duration);
  renderTotal();
}

function renderTotal() {
  const plan = currentPlan();
  priceEl.textContent = money(plan.price);
  perEl.textContent = plan.duration > 1 ? money(plan.price / plan.duration) + ' per day' : '24 hours of access';
  showNotice('');
}

function showNotice(text, isError) {
  const shown = text ? { text, isError } : statusNotice;
  notice.textContent = shown.text;
  notice.hidden = !shown.text;
  notice.classList.toggle('is-error', Boolean(shown.isError));
}

function checkoutUrl(plan) {
  const url = plan.checkoutUrl || CHECKOUT_LINKS[plan.duration] || '';
  return /^https:\/\//i.test(url) ? url : '';
}

select.addEventListener('change', renderTotal);

terms.addEventListener('change', () => {
  termsBox.classList.remove('needs-attention');
  if (terms.checked && notice.classList.contains('is-error')) showNotice('');
});

form.addEventListener('submit', (e) => {
  e.preventDefault();

  if (!terms.checked) {
    termsBox.classList.add('needs-attention');
    termsBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    terms.focus({ preventScroll: true });
    showNotice('Tick the box at the top of the page to accept the terms, then purchase.', true);
    return;
  }

  const url = checkoutUrl(currentPlan());
  if (url) {
    window.location.href = url;
  } else {
    showNotice('Online checkout for this plan isn’t open yet. Check back soon.');
  }
});

// ---- Live prices ----
const params = new URLSearchParams(window.location.search);
const requested = params.get('plan');
renderPlans(requested);

getDocs(collection(db, 'products')).then(snap => {
  const live = snap.docs
    .map(d => d.data())
    .filter(p => Number(p.duration) > 0 && Number(p.price) > 0)
    .map(p => ({ duration: Number(p.duration), price: Number(p.price), featured: Boolean(p.featured), checkoutUrl: p.checkoutUrl }))
    .sort((a, b) => a.duration - b.duration);
  if (live.length) {
    const keep = select.value;
    plans = live;
    renderPlans(requested || keep);
  }
}).catch(() => { /* keep the fallback prices */ });

// ---- Live status: warn the buyer when the product isn't safe to use right now ----
const badge = document.getElementById('rrStatus');
const badgeText = document.getElementById('rrStatusText');

watchStatus((status, meta) => {
  if (!meta) return;
  badge.className = 'status-badge ' + meta.cls;
  badgeText.textContent = meta.label;
  badge.hidden = false;

  if (status.cheatStatus === 'detected') {
    statusNotice = { text: 'Exile RR is marked Detected right now. Don’t play until the status page shows Undetected again.', isError: true };
  } else if (status.cheatStatus === 'updating') {
    statusNotice = { text: 'Exile RR is updating right now. Wait for Undetected on the status page before you play.', isError: false };
  } else {
    statusNotice = { text: '', isError: false };
  }
  showNotice('');
});
