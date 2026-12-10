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

// ---- One account: a full profile ----
let tab = 'overview';     // overview | keys | orders | log
let highlight = null;     // an order id to mark on the Orders tab (opened from Orders)
let noteState = null;     // { text, kind } under the staff note
let noteDraft = null;     // what is in the note box right now, kept across redraws (keys arriving, tabs)

export async function openAccount(uid, { tab: wanted = 'overview', order = null } = {}) {
  const panel = $('acctPanel');
  tab = wanted;
  highlight = order;
  noteState = null;
  noteDraft = null;
  showProfile(true);
  panel.innerHTML = `${backBar()}<div class="glass-card admin-card"><p class="admin-help">Loading the account…</p></div>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  ui.clearKeys();
  const res = await ui.api('staff-account', { uid });
  if (!res.ok) {
    panel.innerHTML = `${backBar()}<div class="admin-note admin-note--error" role="alert">${ui.esc(res.message)}</div>`;
    return;
  }
  current = { account: res.account, orders: res.orders || [], keys: res.keys || [], reviews: res.reviews || [], note: res.note || null };
  renderPanel();
  // Their keys, with the key tools, are the usual key cards (the Keys tab); the timeline uses their logs.
  if (current.account.email) {
    await ui.showKeysFor(current.account.email);
    if (current && current.account.uid === uid) renderPanel();
  }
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
const hue = (s) => { let h = 0; for (const ch of String(s || '')) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };

function ago(iso) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 2) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
  const d = Math.floor(h / 24);
  return d < 30 ? `${d} ${d === 1 ? 'day' : 'days'} ago` : ui.fmtDate(iso);
}

/* Everything that happened on the account, newest first (at most 20). */
function activity() {
  const a = current.account;
  const items = [];
  for (const o of current.orders) {
    items.push({ at: o.createdAt, kind: 'buy', text: `Bought <b>${ui.esc(ui.productName(o.productId))} · ${ui.esc(ui.planText(o.planId, o.planDays))}</b> for ${ui.esc(ui.fmtMoney(o.price))}`, sub: `Order ${ui.esc(o.id)}${o.discountCode ? ' · code ' + ui.esc(o.discountCode) : ''}` });
  }
  for (const m of ui.keyMatches()) {
    for (const e of (m.key && m.key.log) || []) {
      const amount = ui.unitText(e.amount, e.unit);
      items.push({ at: e.at, kind: 'staff', text: `<b>${ui.esc(e.by || 'Staff')}</b>: ${ui.esc(ui.actionLabel(e.action))}${amount ? ' · ' + ui.esc(amount) : ''}`, sub: e.reason ? `“${ui.esc(e.reason)}”` : '' });
    }
  }
  for (const r of current.reviews) {
    items.push({ at: r.createdAt, kind: 'review', text: `Left a ${'★'.repeat(r.stars)} review of ${ui.esc(r.product)}`, sub: ui.esc(r.text.length > 90 ? r.text.slice(0, 90) + '…' : r.text) });
  }
  if (a.discord && a.discord.linkedAt) items.push({ at: a.discord.linkedAt, kind: 'link', text: `Linked Discord <b>${ui.esc(a.discord.name)}</b>`, sub: '' });
  if (a.createdAt) items.push({ at: a.createdAt, kind: 'join', text: 'Created the account', sub: '' });
  return items.filter(i => Number.isFinite(Date.parse(i.at || ''))).sort((x, y) => Date.parse(y.at) - Date.parse(x.at)).slice(0, 20);
}
const DOT = { buy: '$', staff: '+', review: '★', link: '#', join: '•' };

function overviewTab() {
  const a = current.account;
  const spent = current.orders.filter(o => o.status === 'delivered').reduce((n, o) => n + (Number(o.price) || 0), 0);
  const matches = ui.keyMatches();
  const activeKeys = matches.filter(m => m.key && m.key.state === 'active').length;
  const resets = matches.reduce((n, m) => n + ((m.key && m.key.log) || []).filter(e => e.action === 'reset-hwid').length + (Number(m.key && m.key.resetCount) || 0), 0);
  const items = activity();
  return `
    <div class="sp-stats">
      <div class="glass-card"><span>Total spent</span><strong>${ui.esc(ui.fmtMoney(spent))}</strong></div>
      <div class="glass-card"><span>Orders</span><strong>${current.orders.length}</strong></div>
      <div class="glass-card"><span>Active keys</span><strong class="${activeKeys ? 'is-green' : ''}">${matches.length || !a.keys ? activeKeys : '…'}</strong></div>
      <div class="glass-card"><span>HWID resets</span><strong>${matches.length || !a.keys ? resets : '…'}</strong></div>
    </div>
    <section class="glass-card admin-card sp-activity" aria-label="Activity">
      <h3>Activity</h3>
      ${items.length ? `<ul class="sp-timeline">${items.map(i => `
        <li><span class="sp-dot sp-dot--${i.kind}" aria-hidden="true">${DOT[i.kind]}</span>
          <div><p>${i.text}</p>${i.sub ? `<small>${i.sub}</small>` : ''}</div>
          <time>${ui.esc(ui.fmtDate(i.at))}</time></li>`).join('')}</ul>` : '<p class="admin-help">Nothing yet.</p>'}
    </section>`;
}

function ordersTab() {
  const orders = current.orders;
  return `
    <section class="glass-card admin-card" aria-label="Orders">
      ${orders.length ? `
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead><tr><th>Order</th><th>Date</th><th>Product</th><th>Paid</th><th>Status</th><th>Key</th></tr></thead>
          <tbody>${orders.map(o => `
            <tr${o.id === highlight ? ' class="is-highlight"' : ''}>
              <td data-label="Order" class="cell-strong mono">${ui.esc(o.id)}</td>
              <td data-label="Date" class="cell-num">${ui.esc(ui.fmtDate(o.createdAt))}</td>
              <td data-label="Product">${ui.esc(ui.productName(o.productId))}, ${ui.esc(ui.planText(o.planId, o.planDays))}</td>
              <td data-label="Paid" class="cell-num">${ui.esc(ui.fmtMoney(o.price))}${o.discountCode ? `<span class="cell-sub">Code ${ui.esc(o.discountCode)}</span>` : ''}</td>
              <td data-label="Status">${o.status === 'delivered' ? '<span class="delivery-badge ok">Delivered</span>' : '<span class="delivery-badge warn">Pending</span>'}</td>
              <td data-label="Key">${o.key ? ui.keyHtml(o.key) : '—'}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>` : '<p class="admin-help">No orders yet.</p>'}
    </section>`;
}

function logTab() {
  const rows = [];
  for (const m of ui.keyMatches()) for (const e of (m.key && m.key.log) || []) rows.push({ ...e, key: m.key.key });
  rows.sort((x, y) => (Date.parse(y.at) || 0) - (Date.parse(x.at) || 0));
  return `
    <section class="glass-card admin-card" aria-label="Staff log">
      ${rows.length ? `
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead><tr><th>Date</th><th>Key</th><th>Action</th><th>Amount</th><th>Reason</th><th>By</th></tr></thead>
          <tbody>${rows.map(e => `
            <tr>
              <td data-label="Date" class="cell-num">${ui.esc(ui.fmtDateTime(e.at))}</td>
              <td data-label="Key">${ui.keyHtml(e.key)}</td>
              <td data-label="Action">${ui.esc(ui.actionLabel(e.action))}</td>
              <td data-label="Amount" class="cell-num">${ui.esc(ui.unitText(e.amount, e.unit) || '—')}</td>
              <td data-label="Reason">${ui.esc(e.reason || '—')}</td>
              <td data-label="By">${ui.esc(e.by || '—')}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>` : `<p class="admin-help">${current.account.keys && !ui.keyMatches().length ? 'Loading their keys…' : 'No staff changes on this account’s keys.'}</p>`}
    </section>`;
}

function renderPanel() {
  const a = current.account;
  const staffAccount = Boolean(a.staff);
  const activeKeys = ui.keyMatches().filter(m => m.key && m.key.state === 'active').length;
  const standing = a.banned ? '<span class="status-badge detected"><span class="dot"></span>Banned</span>'
    : activeKeys ? '<span class="status-badge undetected"><span class="dot"></span>Active customer</span>'
    : '<span class="status-badge idle"><span class="dot"></span>No active key</span>';
  const badgeList = [
    a.verified ? '<span class="sp-badge">Email confirmed</span>' : '<span class="sp-badge is-warn">Email not confirmed</span>',
    a.discord ? `<span class="sp-badge is-discord">Discord · ${ui.esc(a.discord.name)}</span>` : '',
    a.reviewCount ? `<span class="sp-badge is-gold">${a.reviewCount} ${a.reviewCount === 1 ? 'review' : 'reviews'} · ${'★'.repeat(Math.round(a.reviewAverage))}</span>` : '',
    staffAccount ? `<span class="sp-badge is-ember">${a.staff === 'owner' ? 'Owner' : 'Staff'}</span>` : ''
  ].join('');
  const facts = [
    a.email ? ui.esc(a.email) : 'No email',
    a.name ? `Forum: ${ui.esc(a.name)}` : '',
    a.createdAt ? `Joined ${ui.esc(ui.fmtDate(a.createdAt))}` : '',
    a.lastSignInAt ? `Last seen ${ui.esc(ago(a.lastSignInAt))}` : ''
  ].filter(Boolean);
  const tabs = [['overview', 'Overview'], ['keys', `Keys${a.keys ? ` <em>${a.keys}</em>` : ''}`], ['orders', `Orders${current.orders.length ? ` <em>${current.orders.length}</em>` : ''}`], ['log', 'Staff log']];
  const body = tab === 'orders' ? ordersTab() : tab === 'log' ? logTab() : tab === 'keys' ? (a.keys ? '' : '<p class="admin-help">No keys on this account.</p>') : overviewTab();
  const note = current.note;
  const danger = staffAccount ? '<p class="admin-help">A staff account can’t be banned or deleted here. Remove them from the staff first.</p>'
    : [a.banned ? actionButton('unban', 'Unban account') : actionButton('ban', 'Ban account'), actionButton('delete', 'Delete account')].join('');

  $('page-customers').classList.toggle('tab-keys', tab === 'keys');
  $('acctPanel').innerHTML = `
    ${backBar()}
    <section class="glass-card sp-hero${a.banned ? ' is-banned' : ''}" aria-labelledby="acctPanelName">
      <div class="sp-cover" aria-hidden="true"></div>
      <div class="sp-head">
        <span class="sp-avatar" style="--h:${hue(a.name || a.email)}" aria-hidden="true">${ui.esc(initials(a))}</span>
        <div class="sp-id">
          <h2 id="acctPanelName">${ui.esc(a.name || 'No username yet')} ${standing}</h2>
          <p>${facts.map(f => `<span>${f}</span>`).join('')}</p>
          <div class="sp-badges">${badgeList}</div>
        </div>
        <div class="sp-actions" role="group" aria-label="Account actions">
          ${ui.can('chat.answer') ? '<a class="btn btn-ghost btn-sm" href="#chats">Message</a>' : ''}
          ${staffAccount ? '' : actionButton('generate', 'Generate keys')}
          <button type="button" class="btn btn-ghost btn-sm" data-panel="copy-uid" title="Copy the account ID">Copy ID</button>
        </div>
      </div>
      ${a.ban ? `<div class="admin-note admin-note--warn profile-ban" role="note"><strong>Banned</strong> ${ui.esc(ui.fmtDateTime(a.ban.at))} by ${ui.esc(a.ban.by || 'staff')}. Reason: ${ui.esc(a.ban.reason)}. They can’t sign in, and ${a.ban.keys === 1 ? 'their key was' : `their ${a.ban.keys} keys were`} banned in KeyAuth.</div>` : ''}
      <p class="admin-msg" id="acctPanelMsg" role="status"></p>
      <div class="sp-tabs" role="tablist" aria-label="Customer">${tabs.map(([id, label]) => `<button type="button" role="tab" class="${tab === id ? 'is-on' : ''}" aria-selected="${tab === id}" data-panel-tab="${id}">${label}</button>`).join('')}</div>
    </section>

    <div class="sp-cols">
      <div class="sp-main">${body}</div>
      <aside class="sp-side">
        <section class="glass-card admin-card">
          <h3>Account</h3>
          <dl class="profile-list">
            <div><dt>Email</dt><dd>${ui.esc(a.email || '—')}</dd></div>
            <div><dt>Confirmed</dt><dd>${a.verified ? 'Yes' : 'Not yet'}</dd></div>
            <div><dt>Joined</dt><dd>${ui.esc(ui.fmtDateTime(a.createdAt))}</dd></div>
            <div><dt>Last sign-in</dt><dd>${ui.esc(ui.fmtDateTime(a.lastSignInAt))}</dd></div>
            <div><dt>Account ID</dt><dd class="profile-uid"><code>${ui.esc(a.uid)}</code></dd></div>
          </dl>
        </section>
        <section class="glass-card admin-card sp-note">
          <h3>Staff notes</h3>
          <textarea id="acctNote" maxlength="2000" rows="4" placeholder="Only staff see this. For example: asked for a refund on Dec 2, declined.">${ui.esc(noteDraft ?? (note ? note.text : ''))}</textarea>
          <p class="sp-note-meta ${noteState && noteState.kind === 'error' ? 'is-error' : ''}" id="acctNoteMeta">${noteState ? ui.esc(noteState.text) : note ? `Last changed by ${ui.esc(note.by)} · ${ui.esc(ui.fmtDateTime(note.at))}` : 'Saved when you click away.'}</p>
        </section>
        <section class="glass-card admin-card sp-danger">
          <h3>Danger zone</h3>
          <div class="sp-danger-actions">${danger}</div>
        </section>
      </aside>
    </div>`;
  const box = $('acctNote');
  box.addEventListener('input', () => { noteDraft = box.value; });
  box.addEventListener('change', () => saveNote(box.value));
}

async function saveNote(text) {
  if (!current) return;
  const uid = current.account.uid;
  noteState = { text: 'Saving…', kind: '' };
  $('acctNoteMeta').textContent = 'Saving…';
  const res = await ui.api('staff-note', { uid, text });
  if (!current || current.account.uid !== uid) return;
  if (res.ok) {
    current.note = res.note;
    if (noteDraft === text) noteDraft = null;   // saved: the box shows the stored note again
    noteState = { text: res.note ? 'Saved.' : 'Note removed.', kind: 'ok' };
  }
  else noteState = { text: res.message || 'The note couldn’t be saved.', kind: 'error' };
  const meta = $('acctNoteMeta');
  meta.textContent = noteState.text;
  meta.classList.toggle('is-error', noteState.kind === 'error');
}

function closePanel() {
  current = null;
  $('page-customers').classList.remove('tab-keys');
  showProfile(false);
  $('acctPanel').innerHTML = '';
  $('custAccounts').hidden = !found.length;
}

function onPanelClick(e) {
  const tabBtn = e.target.closest('[data-panel-tab]');
  if (tabBtn && current) { tab = tabBtn.dataset.panelTab; renderPanel(); return; }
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
