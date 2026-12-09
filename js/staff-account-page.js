/* ============================================================
   Exile Cheats — the account tools on the dashboard's Customers page:
   the accounts the search finds, one account's page (details, orders,
   ban, unban, delete, generate keys), and the Generate keys window
   (also opened from Key stock).

   Staff whose role can't approve an action send a request instead; it
   waits on the Approvals page. The same rule is on the server
   (netlify/functions/lib/permissions.mjs NEEDS_APPROVAL), which decides.
   Loaded by js/admin.js, which lends its helpers (startAccountTools).
   ============================================================ */
const $ = (id) => document.getElementById(id);

const APPROVER = { ban: 'approve.bans', unban: 'approve.bans', delete: 'approve.accounts', generate: 'approve.keys' };
const ACTS = { ban: 'accounts.ban', unban: 'accounts.ban', delete: 'accounts.delete', generate: 'keys.generate' };
const REASON_MIN = 3;
const REASON_MAX = 300;
const MAX_STOCK = 100;
const MAX_CUSTOMER = 10;

let ui = null;            // helpers from js/admin.js
let found = [];           // accounts from the last search
let current = null;       // { account, orders, keys } on the account page
let acting = null;        // 'ban' | 'unban' | 'delete' while that window is open
let genFor = null;        // { uid, email } when generating for one account

const mayAct = (action) => ui.can(ACTS[action]);
const direct = (action) => ui.can(APPROVER[action]);   // the owner can do everything

export function startAccountTools(helpers) {
  if (ui) return;
  ui = helpers;
  $('custAccounts').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-account]');
    if (btn) openAccount(btn.dataset.openAccount);
  });
  $('acctPanel').addEventListener('click', onPanelClick);
  $('acctActForm').addEventListener('submit', (e) => { e.preventDefault(); ui.busy($('acctActBtn'), runAction); });
  $('genForm').addEventListener('submit', (e) => { e.preventDefault(); ui.busy($('genSubmitBtn'), generate); });
  $('genForm').addEventListener('change', onGenChange);
  $('genCopyBtn').addEventListener('click', () => ui.copyKey($('genKeys').value));
}

// ---- What the search found ----
function badges(a) {
  const out = [];
  if (a.staff === 'owner') out.push('<span class="delivery-badge available">Owner</span>');
  else if (a.staff) out.push('<span class="delivery-badge available">Staff</span>');
  if (a.banned) out.push('<span class="delivery-badge off">Banned</span>');
  else if (a.disabled) out.push('<span class="delivery-badge off">Sign-in disabled</span>');
  if (!a.verified) out.push('<span class="delivery-badge pending">Email not confirmed</span>');
  return out.join(' ');
}

export function showAccounts(accounts, query) {
  found = Array.isArray(accounts) ? accounts : [];
  if (current || !$('acctPanel').hidden) closePanel();
  const box = $('custAccounts');
  box.hidden = !found.length;
  if (!found.length) { box.innerHTML = ''; return; }
  box.innerHTML = `
    <section class="glass-card admin-card" aria-label="Accounts matching ${ui.esc(query)}">
      <h2>${found.length === 1 ? 'Account' : 'Accounts'}</h2>
      <div class="admin-table-wrap">
        <table class="admin-table acct-table">
          <thead><tr><th>Account</th><th>Joined</th><th>Last signed in</th><th>Keys</th><th>Orders</th><th></th></tr></thead>
          <tbody>${found.map(a => `
            <tr>
              <td data-label="Account" class="cell-strong">${ui.esc(a.name || 'No username yet')}<span class="cell-sub acct-email">${ui.esc(a.email)}</span>${badges(a) ? `<span class="acct-tags">${badges(a)}</span>` : ''}</td>
              <td data-label="Joined" class="cell-num">${ui.esc(ui.fmtDate(a.createdAt))}</td>
              <td data-label="Last signed in" class="cell-num">${ui.esc(ui.fmtDate(a.lastSignInAt))}</td>
              <td data-label="Keys" class="cell-num">${Number(a.keys) || 0}</td>
              <td data-label="Orders" class="cell-num">${Number(a.orders) || 0}</td>
              <td class="cell-actions"><button type="button" class="btn btn-primary btn-sm" data-open-account="${ui.esc(a.uid)}">Open</button></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </section>`;
}

// ---- One account ----
export async function openAccount(uid) {
  const panel = $('acctPanel');
  showProfile(true);
  panel.innerHTML = `${backBar()}<div class="glass-card admin-card"><p class="admin-help">Loading the account…</p></div>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  ui.clearKeys();
  const res = await ui.api('staff-account', { uid });
  if (!res.ok) {
    panel.innerHTML = `${backBar()}<div class="admin-note admin-note--error" role="alert">${ui.esc(res.message)}</div>`;
    return;
  }
  current = { account: res.account, orders: res.orders || [], keys: res.keys || [] };
  renderPanel();
  // Their keys, with the key tools, are the usual key cards, under the profile.
  if (current.account.email) await ui.showKeysFor(current.account.email);
}

/* The profile takes over the Customers page; Back returns to the search and the list. */
function showProfile(on) {
  $('page-customers').classList.toggle('is-profile', on);
  $('acctPanel').hidden = !on;
}

const backBar = () => `
  <div class="profile-back">
    <button type="button" class="btn btn-ghost btn-sm" data-panel="close">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
      Back to customers
    </button>
  </div>`;

function actionButton(action, label) {
  if (!mayAct(action)) return '';
  const ask = !direct(action);
  const danger = action === 'delete' || action === 'ban';
  return `<button type="button" class="btn btn-sm ${danger ? 'btn-danger' : 'btn-ghost'}" data-panel="${action}">${ui.esc(ask ? `Ask to ${label.toLowerCase()}` : label)}</button>`;
}

function initials(a) {
  const source = (a.name || a.email || '?').replace(/[^A-Za-z0-9 ._-]/g, '');
  const parts = source.split(/[ ._@-]+/).filter(Boolean);
  return ((parts[0] || '?')[0] + (parts[1] ? parts[1][0] : (parts[0] || '').slice(1, 2))).toUpperCase();
}

function renderPanel() {
  const a = current.account;
  const staffAccount = Boolean(a.staff);
  const buttons = staffAccount ? '' : [
    actionButton('generate', 'Generate keys'),
    a.banned ? actionButton('unban', 'Unban account') : actionButton('ban', 'Ban account'),
    actionButton('delete', 'Delete account')
  ].join('');
  const orders = current.orders;
  const stats = [
    ['Keys', String(a.keys)],
    ['Orders', String(a.orders)],
    ['Joined', ui.fmtDate(a.createdAt)],
    ['Last signed in', ui.fmtDate(a.lastSignInAt)]
  ];
  $('acctPanel').innerHTML = `
    ${backBar()}
    <section class="glass-card admin-card profile-card${a.banned ? ' is-banned' : ''}" aria-labelledby="acctPanelName">
      <div class="profile-top">
        <div class="profile-avatar" aria-hidden="true">${ui.esc(initials(a))}</div>
        <div class="profile-id">
          <h2 id="acctPanelName">${ui.esc(a.name || 'No username yet')}</h2>
          <p class="profile-email">${ui.esc(a.email || 'No email')}</p>
          <div class="acct-tags">${badges(a)}</div>
        </div>
        <div class="profile-actions" role="group" aria-label="Account actions">${buttons}</div>
      </div>
      ${a.ban ? `<div class="admin-note admin-note--warn profile-ban" role="note"><strong>Banned</strong> ${ui.esc(ui.fmtDateTime(a.ban.at))} by ${ui.esc(a.ban.by || 'staff')}. Reason: ${ui.esc(a.ban.reason)}. They can’t sign in, and ${a.ban.keys === 1 ? 'their key was' : `their ${a.ban.keys} keys were`} banned in KeyAuth.</div>` : ''}
      ${staffAccount ? '<p class="admin-help profile-note">This is a staff account, so it can’t be banned or deleted here. Remove them from the staff first.</p>' : ''}
      <p class="admin-msg" id="acctPanelMsg" role="status"></p>
      <dl class="profile-stats">${stats.map(([t, d]) => `<div><dt>${t}</dt><dd>${ui.esc(d)}</dd></div>`).join('')}</dl>
    </section>

    <div class="profile-grid">
      <section class="glass-card admin-card profile-about" aria-labelledby="acctAboutTitle">
        <h3 id="acctAboutTitle">Account</h3>
        <dl class="profile-list">
          <div><dt>Email</dt><dd>${ui.esc(a.email || '—')}</dd></div>
          <div><dt>Email confirmed</dt><dd>${a.verified ? 'Yes' : 'Not yet'}</dd></div>
          <div><dt>Joined</dt><dd>${ui.esc(ui.fmtDateTime(a.createdAt))}</dd></div>
          <div><dt>Last signed in</dt><dd>${ui.esc(ui.fmtDateTime(a.lastSignInAt))}</dd></div>
          <div><dt>Account ID</dt><dd class="profile-uid"><code>${ui.esc(a.uid)}</code><button type="button" class="btn btn-ghost btn-sm" data-panel="copy-uid">Copy</button></dd></div>
        </dl>
      </section>
      <section class="glass-card admin-card profile-orders" aria-labelledby="acctOrdersTitle">
        <h3 id="acctOrdersTitle">Orders</h3>
        ${orders.length ? `
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Order</th><th>Date</th><th>Product</th><th>Paid</th></tr></thead>
            <tbody>${orders.map(o => `
              <tr>
                <td data-label="Order" class="cell-strong">${ui.esc(o.id)}</td>
                <td data-label="Date" class="cell-num">${ui.esc(ui.fmtDate(o.createdAt))}</td>
                <td data-label="Product">${ui.esc(ui.productName(o.productId))}, ${ui.esc(ui.planText(o.planId, o.planDays))}</td>
                <td data-label="Paid" class="cell-num">${ui.esc(ui.fmtMoney(o.price))}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>` : '<p class="admin-help">No orders yet.</p>'}
      </section>
    </div>

    <h3 class="profile-keys-title">${a.keys ? `Keys (${a.keys})` : 'Keys'}</h3>
    ${a.keys ? '' : '<p class="admin-help">No keys on this account.</p>'}`;
}

function closePanel() {
  current = null;
  showProfile(false);
  $('acctPanel').innerHTML = '';
  $('custAccounts').hidden = !found.length;
}

function onPanelClick(e) {
  const btn = e.target.closest('[data-panel]');
  if (!btn || btn.disabled) return;
  const what = btn.dataset.panel;
  if (what === 'close') { closePanel(); ui.clearKeys(); return; }
  if (!current) return;
  if (what === 'copy-uid') { ui.copyKey(current.account.uid); return; }
  if (what === 'generate') { openGenerate({ uid: current.account.uid, email: current.account.email }); return; }
  openAction(what);
}

const ACTION_TEXT = {
  ban: {
    title: 'Ban account',
    text: (who) => `${who} won’t be able to sign in, and every key on the account is banned in KeyAuth, so the loader stops working for them. They’re also banned from the forum. You can unban them later.`
  },
  unban: {
    title: 'Unban account',
    text: (who) => `${who} can sign in again and their keys are unbanned in KeyAuth.`
  },
  delete: {
    title: 'Delete account',
    text: (who) => `${who}’s account, forum profile, keys on the site, live chat and reviews are deleted, and they’re signed out. Orders stay, without their details. This can’t be undone. Their keys keep working in KeyAuth unless you ban them first.`
  }
};

function openAction(action) {
  const a = current.account;
  const who = a.name ? `${a.name} (${a.email})` : a.email;
  const ask = !direct(action);
  acting = action;
  $('acctActTitle').textContent = ask ? `Ask to ${ACTION_TEXT[action].title.toLowerCase()}` : ACTION_TEXT[action].title;
  $('acctActText').textContent = ACTION_TEXT[action].text(who)
    + (ask ? ' This goes to the Approvals page first: nothing changes until someone who can approve it says yes.' : '');
  $('acctActBtn').textContent = ask ? 'Send for approval' : ACTION_TEXT[action].title;
  $('acctActBtn').classList.toggle('btn-danger', !ask && action !== 'unban');
  $('acctActReason').value = '';
  $('acctActError').textContent = '';
  ui.openModal('acctActModal');
  $('acctActReason').focus();
}

async function runAction() {
  if (!current || !acting) return;
  const reason = $('acctActReason').value.trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    $('acctActError').textContent = `Give a reason of ${REASON_MIN} to ${REASON_MAX} characters.`;
    return;
  }
  const action = acting;
  const uid = current.account.uid;
  $('acctActError').textContent = '';
  const res = await ui.api('staff-act', { action, uid, reason });
  if (!res.ok) { $('acctActError').textContent = res.message; return; }
  ui.closeModal('acctActModal');
  acting = null;
  if (res.requested) {
    ui.toast('Sent for approval');
    ui.setMsg($('acctPanelMsg'), `Sent for approval. You’ll see the answer on the Approvals page.`, 'ok');
    return;
  }
  ui.toast(res.message || 'Done');
  refreshAccountsList();
  if (action === 'delete') {
    closePanel();
    found = found.filter(a => a.uid !== uid);
    showAccounts(found, $('custQuery').value.trim());
    ui.clearKeys();
    ui.setMsg($('custMsg'), res.message || 'Account deleted.', 'ok');
    return;
  }
  await openAccount(uid);
  ui.setMsg($('acctPanelMsg'), res.message || 'Done.', 'ok');
}

/* The All accounts list further down the page loads once; after a ban,
   unban or delete it is read again so it matches. */
function refreshAccountsList() {
  import('./staff-accounts.js').then(mod => mod.reloadAccounts())
    .catch(e => console.error('[account] the accounts list was not refreshed:', e));
}

// ---- Generate keys ----
function fillPlans() {
  const product = ui.products().find(p => p.id === $('genProduct').value);
  const plans = product ? product.plans.filter(p => p && p.id && Number(p.days) > 0) : [];
  const keep = $('genPlan').value;
  $('genPlan').innerHTML = plans.map(p => `<option value="${ui.esc(p.id)}">${ui.esc(ui.planText(p.id, p.days))}</option>`).join('')
    || '<option value="" disabled>No plans</option>';
  if (plans.some(p => p.id === keep)) $('genPlan').value = keep;
  showLength();
}

function showLength() {
  const product = ui.products().find(p => p.id === $('genProduct').value);
  const plan = product && product.plans.find(p => p.id === $('genPlan').value);
  $('genLength').textContent = plan ? `Each key lasts ${plan.days} ${Number(plan.days) === 1 ? 'day' : 'days'} from first use.` : '';
}

const destination = () => ($('genForm').querySelector('input[name="genDest"]:checked') || {}).value || 'stock';

function syncDestination() {
  const toCustomer = destination() === 'customer';
  $('genEmailGroup').hidden = !toCustomer;
  const max = toCustomer ? MAX_CUSTOMER : MAX_STOCK;
  $('genAmount').max = String(max);
  $('genAmountHint').textContent = `1 to ${max}.`;
}

function onGenChange(e) {
  if (e.target.id === 'genProduct') fillPlans();
  else if (e.target.id === 'genPlan') showLength();
  else if (e.target.name === 'genDest') syncDestination();
}

/* for: { uid, email } to give the keys to one account; nothing for the Key stock page. */
export function openGenerate(forAccount = null) {
  genFor = forAccount;
  const products = ui.products();
  $('genProduct').innerHTML = products.map(p => `<option value="${ui.esc(p.id)}">${ui.esc(p.name)}</option>`).join('');
  fillPlans();
  $('genForm').hidden = false;
  $('genResult').hidden = true;
  $('genError').textContent = '';
  $('genReason').value = '';
  $('genNote').value = '';
  $('genAmount').value = '1';
  const radios = $('genForm').querySelectorAll('input[name="genDest"]');
  radios.forEach(r => { r.checked = r.value === (forAccount ? 'customer' : 'stock'); r.disabled = Boolean(forAccount); });
  $('genEmail').value = forAccount ? forAccount.email : '';
  $('genEmail').readOnly = Boolean(forAccount);
  syncDestination();
  const ask = !direct('generate');
  $('genTitle').textContent = forAccount ? `Generate keys for ${forAccount.email}` : 'Generate keys';
  $('genSubmitBtn').textContent = ask ? 'Send for approval' : 'Generate keys';
  ui.openModal('genModal');
  $('genProduct').focus();
}

async function generate() {
  const err = (text) => { $('genError').textContent = text; };
  const toCustomer = destination() === 'customer';
  const max = toCustomer ? MAX_CUSTOMER : MAX_STOCK;
  const rawAmount = $('genAmount').value.trim();
  const amount = Number(rawAmount);
  const mask = $('genMask').value.trim();
  const reason = $('genReason').value.trim();
  const rawLevel = $('genLevel').value.trim();
  const email = $('genEmail').value.trim();
  if (!$('genProduct').value || !$('genPlan').value) return err('Choose a product and plan.');
  if (!/^\d+$/.test(rawAmount) || amount < 1 || amount > max) return err(`Enter how many keys: 1 to ${max}.`);
  if (!/^[A-Za-z0-9*_-]{10,60}$/.test(mask)) return err('The mask must be 10 to 60 letters, numbers, dashes, underscores or *.');
  if ((mask.match(/\*/g) || []).length < 8) return err('Put at least 8 * in the mask: each one becomes a random character.');
  if (!/^\d+$/.test(rawLevel) || Number(rawLevel) < 1 || Number(rawLevel) > 1000) return err('The level must be a whole number from 1 to 1000.');
  if (toCustomer && !genFor && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('Enter the customer’s email.');
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return err(`Give a reason of ${REASON_MIN} to ${REASON_MAX} characters.`);
  err('');

  const body = {
    action: 'generate', destination: toCustomer ? 'customer' : 'stock', amount, mask,
    character: Number($('genCase').value), level: Number(rawLevel), note: $('genNote').value.trim(),
    productId: $('genProduct').value, planId: $('genPlan').value, reason
  };
  if (toCustomer) {
    if (genFor) body.uid = genFor.uid;
    else body.email = email;
  }
  const res = await ui.api('staff-act', body);
  if (!res.ok) return err(res.message);

  $('genForm').hidden = true;
  $('genResult').hidden = false;
  if (res.requested) {
    $('genResultText').textContent = 'Sent for approval. The keys are made once someone who can approve keys says yes; you’ll see the answer on the Approvals page.';
    $('genKeysGroup').hidden = true;
    $('genCopyBtn').hidden = true;
    return;
  }
  const keys = Array.isArray(res.keys) ? res.keys : [];
  $('genResultText').textContent = res.message || `Made ${keys.length} keys.`;
  $('genKeys').value = keys.join('\n');
  $('genKeysGroup').hidden = !keys.length;
  $('genCopyBtn').hidden = !keys.length;
  await ui.reloadStock();
  if (current && genFor && current.account.uid === genFor.uid) openAccount(genFor.uid);
}
