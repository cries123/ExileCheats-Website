/* ============================================================
   Exile Cheats — the dashboard's "Live chats" page, for staff who can
   answer live chat. Read-only: replies are written in the staff chat
   channel, where each chat has its own thread. Uses /api/staff-chats.
   ============================================================ */
import { api } from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const WHO = { customer: 'Customer', staff: 'Staff', system: '' };

let chats = [];
let selected = null;

function note(text, kind = 'error') {
  const box = $('chatsNote');
  box.textContent = text || '';
  box.className = `admin-note admin-note--${kind}`;
  box.hidden = !text;
}

function renderList() {
  const list = $('chatsList');
  if (!chats.length) {
    list.innerHTML = '<p class="admin-help">No chats yet. When a customer starts one, it shows here and as a new thread in the staff chat channel.</p>';
    return;
  }
  list.innerHTML = `<ul class="chats-list">${chats.map(c => `
    <li>
      <button type="button" class="chats-item${selected === c.uid ? ' is-active' : ''}" data-chat="${esc(c.uid)}">
        <span class="chats-item-head">
          <strong>${esc(c.name || c.email || 'Customer')}${c.ticket ? ` <span class="cell-sub">#${esc(c.ticket)}</span>` : ''}</strong>
          <span class="delivery-badge ${c.status === 'open' ? 'available' : 'off'}">${c.status === 'open' ? 'Open' : 'Closed'}</span>
        </span>
        <span class="cell-sub">${esc(c.email)}${c.lastMessageAt ? ' · ' + esc(when(c.lastMessageAt)) : ''}</span>
        ${c.lastMessage ? `<span class="chats-item-last">${c.lastMessage.from === 'staff' ? 'Staff: ' : ''}${esc(c.lastMessage.body)}</span>` : ''}
      </button>
    </li>`).join('')}</ul>`;
}

async function showChat(uid) {
  selected = uid;
  renderList();
  const view = $('chatsView');
  view.hidden = false;
  view.innerHTML = '<p class="admin-help">Loading…</p>';
  try {
    const { chat, messages } = await api('staff-chats', { uid });
    view.innerHTML = `
      <div class="admin-card-head">
        <h2>${esc(chat.name || 'Customer')}</h2>
        <span class="cell-sub">${esc(chat.email)}</span>
      </div>
      <p class="admin-help">To reply, answer in this customer’s thread in the staff chat channel. Messages starting with // stay between staff.</p>
      <ol class="chats-transcript">${messages.map((m, i) => `${i === 0 || m.ticket !== messages[i - 1].ticket ? `<li class="chats-ticket">${m.ticket ? 'Ticket #' + esc(m.ticket) + ' · ' : ''}${esc(when(m.createdAt))}</li>` : ''}
        <li class="chats-line chats-line--${esc(m.from)}">
          <span class="chats-line-who">${esc(m.from === 'staff' ? (m.staffName || 'Staff') : WHO[m.from] ?? '')}</span>
          <p>${esc(m.body)}</p>
          <time class="cell-sub" datetime="${esc(m.createdAt)}">${esc(when(m.createdAt))}</time>
        </li>`).join('')}</ol>`;
  } catch (e) {
    view.innerHTML = '';
    note(e && e.message ? e.message : 'The chat couldn’t be loaded. Try again.');
  }
}

export async function openChats() {
  note('');
  $('chatsList').innerHTML = '<p class="admin-help">Loading…</p>';
  try {
    chats = (await api('staff-chats')).chats || [];
    renderList();
    if (selected && chats.some(c => c.uid === selected)) showChat(selected);
  } catch (e) {
    $('chatsList').innerHTML = '';
    note(e && e.message ? e.message : 'The chats couldn’t be loaded. Try again.');
  }
}

let wired = false;
export function startChats() {
  if (wired) return;
  wired = true;
  $('chatsList').addEventListener('click', (e) => {
    const item = e.target.closest('[data-chat]');
    if (item) showChat(item.dataset.chat);
  });
  $('chatsRefresh').addEventListener('click', openChats);
}
