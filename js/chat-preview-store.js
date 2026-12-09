/* ============================================================
   Exile Cheats — live chat in preview mode (localhost ?preview=1).
   Kept in this browser's localStorage; nothing is sent anywhere.
   js/api-preview.js answers chat-send / chat-close / chat-seen with
   these, and js/forum-data-local.js's watchChat reads them. A pretend
   staff member, "Preview staff", answers a couple of seconds after each
   message, so the whole loop can be tried.
   To start again: localStorage.removeItem('exile:chatPreview:v1').
   ============================================================ */
const STORE_KEY = 'exile:chatPreview:v1';
const EVENT = 'exile:chat-preview';

function load() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (e) { return {}; }
}
function save(all) {
  localStorage.setItem(STORE_KEY, JSON.stringify(all));
  window.dispatchEvent(new Event(EVENT));
}

export function readChat(uid) {
  const chat = load()[uid];
  return chat ? { status: chat.status, ticket: chat.ticket || null, messages: chat.messages.map(m => ({ ...m, createdAt: new Date(m.createdAt) })) } : { status: null, messages: [] };
}

function add(uid, message, status, who) {
  const all = load();
  const chat = all[uid] || { status: 'open', messages: [] };
  if (who) Object.assign(chat, who);
  if (!chat.ticket || (message.from === 'customer' && chat.status !== 'open')) {
    const last = Object.values(all).reduce((n, c) => Math.max(n, c.ticket || 0), 0);
    chat.ticket = last + 1;
  }
  chat.messages.push({ id: 'p' + Date.now() + Math.random().toString(36).slice(2, 6), staffName: null, ticket: chat.ticket, ...message, createdAt: Date.now() });
  if (status) chat.status = status;
  all[uid] = chat;
  save(all);
}

export function previewSend(uid, body, who) {
  add(uid, { from: 'customer', body }, 'open', who);
  setTimeout(() => {
    add(uid, { from: 'staff', staffName: 'Preview staff', body: 'Thanks, this is a pretend reply in preview mode. On the live site a real team member answers here.' });
  }, 2500);
}

export function previewClose(uid) {
  const chat = load()[uid];
  if (chat && chat.status === 'open') add(uid, { from: 'system', body: 'You ended this chat.' }, 'closed');
}

/* For the staff "Live chats" page in preview. */
export function listPreviewChats() {
  return Object.entries(load()).map(([uid, chat]) => ({ uid, name: chat.name || '', email: chat.email || '', status: chat.status, ticket: chat.ticket || null, messages: chat.messages }));
}

export function watchPreviewChat(uid, cb) {
  const push = () => cb(readChat(uid));
  window.addEventListener(EVENT, push);
  window.addEventListener('storage', push);
  push();
  return () => {
    window.removeEventListener(EVENT, push);
    window.removeEventListener('storage', push);
  };
}
