/* ============================================================
   Exile Cheats — the dashboard's Approvals page, for all staff.
   Staff whose role can't approve something (ban, unban, delete an
   account, generate keys, add time) send a request; it waits here for
   someone whose role can approve that kind. Approving runs it on the
   server straight away. Everyone sees their own requests and the answer.
   Uses /api/staff-approvals.
   ============================================================ */
import { maskKey } from './key-mask.js';
import { api } from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (iso) => iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';

const STATUS = {
  pending: ['pending', 'Waiting'],
  running: ['pending', 'Running'],
  approved: ['available', 'Approved'],
  rejected: ['off', 'Rejected'],
  failed: ['off', 'Approved, but it failed']
};
const KINDS = {
  ban: 'bans', unban: 'bans', delete: 'account deletions', generate: 'generated keys', 'add-time': 'added time', 'add-time-all': 'added time'
};

let data = { pending: [], decided: [], mine: [], canApprove: [] };
let loading = null;
let wired = false;
let onCount = () => {};

function who(r) {
  if (!r.target) return '';
  const t = r.target;
  const name = t.name ? `${t.name}${t.email ? ` (${t.email})` : ''}` : (t.email || '');
  return name ? `<p class="appr-meta">For ${esc(name)}${t.key ? `, key ${esc(maskKey(t.key))}` : ''}</p>` : '';
}

function item(r, { decide = false, mine = false } = {}) {
  const [cls, label] = STATUS[r.status] || STATUS.pending;
  const answered = r.status !== 'pending' && r.status !== 'running';
  return `
    <article class="appr-item" data-id="${esc(r.id)}">
      <header class="appr-head">
        <h3>${esc(r.summary || r.label)}</h3>
        <span class="delivery-badge ${cls}">${esc(label)}</span>
      </header>
      ${who(r)}
      <p class="appr-meta">${mine ? 'You asked' : `Asked by ${esc(r.by)}`} ${esc(when(r.createdAt))}</p>
      <p class="appr-reason"><span>Reason:</span> ${esc(r.reason)}</p>
      ${answered ? `<p class="appr-meta">${r.status === 'rejected' ? 'Rejected' : 'Approved'} by ${esc(r.decidedBy || 'staff')} ${esc(when(r.decidedAt))}${r.note ? `: “${esc(r.note)}”` : ''}</p>` : ''}
      ${r.outcome ? `<p class="appr-outcome">${esc(r.outcome)}</p>` : ''}
      ${r.error ? `<p class="appr-outcome is-error">${esc(r.error)}</p>` : ''}
      ${decide ? `
      <div class="appr-decide">
        <label class="sr-only" for="apprNote-${esc(r.id)}">Note for ${esc(r.by)} (optional)</label>
        <input type="text" class="admin-input admin-input--grow" id="apprNote-${esc(r.id)}" maxlength="300" placeholder="Note for ${esc(r.by)} (optional)" autocomplete="off">
        <div class="admin-actions">
          <button type="button" class="btn btn-primary btn-sm" data-decide="approve">Approve</button>
          <button type="button" class="btn btn-ghost btn-sm" data-decide="reject">Reject</button>
        </div>
        <p class="admin-msg" role="status"></p>
      </div>` : ''}
    </article>`;
}

function render() {
  const can = data.canApprove || [];
  const kinds = [...new Set(can.map(a => KINDS[a]).filter(Boolean))];
  $('apprIntro').textContent = kinds.length
    ? `You can approve ${kinds.join(', ').replace(/, ([^,]*)$/, ' and $1')}. Approving does it straight away, as it was asked for.`
    : 'Some actions need an owner or manager to approve them first. Your requests and their answers show here.';
  $('apprPendingCard').hidden = !kinds.length;
  $('apprDecidedCard').hidden = !kinds.length || !data.decided.length;
  $('apprPending').innerHTML = data.pending.map(r => item(r, { decide: true })).join('')
    || '<p class="admin-help">Nothing is waiting.</p>';
  $('apprMine').innerHTML = data.mine.map(r => item(r, { mine: true })).join('')
    || '<p class="admin-help">You haven’t asked for anything.</p>';
  $('apprDecided').innerHTML = data.decided.map(r => item(r)).join('');
  onCount(data.pending.length);
}

async function load() {
  $('apprNote').hidden = true;
  try {
    const res = await api('staff-approvals');
    data = { pending: res.pending || [], decided: res.decided || [], mine: res.mine || [], canApprove: res.canApprove || [] };
    render();
  } catch (e) {
    $('apprNote').textContent = e && e.message ? e.message : 'The approvals couldn’t be loaded. Try again.';
    $('apprNote').hidden = false;
  } finally {
    loading = null;
  }
}

async function decide(btn) {
  const card = btn.closest('.appr-item');
  const id = card.dataset.id;
  const decision = btn.dataset.decide;
  const r = data.pending.find(x => x.id === id);
  if (!r) return;
  if (decision === 'approve' && !confirm(`Approve “${r.summary || r.label}”? It runs straight away.`)) return;
  const msg = card.querySelector('.admin-msg');
  const buttons = card.querySelectorAll('[data-decide]');
  buttons.forEach(b => { b.disabled = true; });
  msg.textContent = decision === 'approve' ? 'Running it…' : 'Rejecting…';
  try {
    await api('staff-approvals', { id, decision, note: card.querySelector('input').value.trim() });
    await load();
  } catch (e) {
    msg.textContent = e && e.message ? e.message : 'That didn’t work. Try again.';
    msg.classList.add('is-error');
    buttons.forEach(b => { b.disabled = false; });
  }
}

/* For the menu badge: how many requests wait for this account. */
export async function countWaiting(report) {
  onCount = report || onCount;
  if (!loading) loading = load();
  await loading;
  return data.pending.length;
}

export function openApprovals() {
  if (!wired) {
    wired = true;
    $('apprRefresh').addEventListener('click', () => { if (!loading) loading = load(); });
    $('apprPending').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-decide]');
      if (btn && !btn.disabled) decide(btn);
    });
  }
  if (!loading) loading = load();
  return loading;
}
