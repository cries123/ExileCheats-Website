/* ============================================================
   Exile Cheats — "All accounts" on the dashboard's Customers page, for
   staff who can look up customers: everyone who has signed up, newest
   first. Open shows the account page (js/staff-account-page.js, through
   js/admin.js): details, orders, keys and the account actions.
   Uses /api/staff-accounts.
   ============================================================ */
import { api } from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (iso) => iso ? new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const PAGE = 50;

let accounts = [];
let shown = PAGE;
let loading = null;

function matches(a, q) {
  if (!q) return true;
  return a.email.toLowerCase().includes(q) || a.name.toLowerCase().includes(q);
}

function tags(a) {
  const out = [];
  if (a.staff === 'owner') out.push('<span class="delivery-badge available">Owner</span>');
  else if (a.staff) out.push('<span class="delivery-badge available">Staff</span>');
  out.push(a.verified ? '' : '<span class="delivery-badge off">Email not confirmed</span>');
  if (a.disabled) out.push('<span class="delivery-badge off">Banned</span>');
  else if (a.banned) out.push('<span class="delivery-badge pending">Banned from forum</span>');
  return out.filter(Boolean).join(' ');
}

function render() {
  const q = $('acctFilter').value.trim().toLowerCase();
  const list = accounts.filter(a => matches(a, q));
  const confirmed = accounts.filter(a => a.verified).length;
  const buyers = accounts.filter(a => a.keys > 0).length;
  $('acctSummary').textContent = accounts.length
    ? `${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'}: ${confirmed} with a confirmed email, ${buyers} with a key.`
      + (q ? ` ${list.length} ${list.length === 1 ? 'matches' : 'match'} “${$('acctFilter').value.trim()}”.` : '')
    : 'Nobody has signed up yet.';

  $('acctBody').innerHTML = list.slice(0, shown).map(a => `
    <tr>
      <td data-label="Account" class="cell-strong">${esc(a.name || 'No username yet')}<span class="cell-sub acct-email">${esc(a.email)}</span>${tags(a) ? `<span class="acct-tags">${tags(a)}</span>` : ''}</td>
      <td data-label="Joined" class="cell-num">${esc(day(a.createdAt))}</td>
      <td data-label="Last signed in" class="cell-num">${esc(day(a.lastSignInAt))}</td>
      <td data-label="Keys" class="cell-num">${a.keys}</td>
      <td data-label="Orders" class="cell-num">${a.orders}</td>
      <td class="cell-actions"><button type="button" class="btn btn-ghost btn-sm" data-open="${esc(a.uid)}">Open</button></td>
    </tr>`).join('') || `<tr><td colspan="6" class="admin-help">${q ? 'Nobody matches that.' : 'No accounts yet.'}</td></tr>`;

  const more = list.length - shown;
  $('acctMore').hidden = more <= 0;
  $('acctMore').textContent = `Show ${Math.min(more, PAGE)} more`;
  $('acctTruncated').hidden = !accounts.truncated;
}

async function load() {
  $('acctNote').hidden = true;
  $('acctSummary').textContent = 'Loading accounts…';
  try {
    const res = await api('staff-accounts');
    accounts = Array.isArray(res.accounts) ? res.accounts : [];
    accounts.truncated = Boolean(res.truncated);
    shown = PAGE;
    render();
  } catch (e) {
    $('acctSummary').textContent = '';
    $('acctNote').textContent = e && e.message ? e.message : 'The accounts couldn’t be loaded. Try again.';
    $('acctNote').hidden = false;
  }
}

/* Reads the list again (after a ban, unban or delete), if it was ever shown. */
export function reloadAccounts() {
  if (!loading) return null;
  loading = load();
  return loading;
}

let wired = false;
export function openAccounts() {
  if (!wired) {
    wired = true;
    $('acctFilter').addEventListener('input', () => { shown = PAGE; render(); });
    $('acctMore').addEventListener('click', () => { shown += PAGE; render(); });
    $('acctRefresh').addEventListener('click', () => { loading = load(); });
    $('acctBody').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open]');
      if (!btn) return;
      // The account page sits above, under the search, with the key tools below it.
      import('./admin.js').then(mod => mod.openAccount(btn.dataset.open))
        .catch(err => console.error('[accounts] the account page could not open:', err));
    });
  }
  if (!loading) loading = load();
  return loading;
}
