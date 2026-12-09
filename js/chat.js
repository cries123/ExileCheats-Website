/* ============================================================
   Exile Cheats — the live chat box on every page.
   js/site.js adds the button and loads this file the first time the
   button is pressed (or straight away on a link with ?chat=1, which is
   what the "new reply" email points to). Customers must be signed in
   with a confirmed email and a username. Messages go through
   /api/chat-send; replies arrive live through watchChat().
   ============================================================ */
import { isPreview, watchSession, watchChat } from './forum-data.js';
import { api } from './api.js';

const SEEN_EVERY_MS = 60000;

const button = document.querySelector('.chat-launcher');
const panel = document.createElement('section');
panel.className = 'chat-panel';
panel.id = 'chatPanel';
panel.hidden = true;
panel.setAttribute('role', 'dialog');
panel.setAttribute('aria-label', 'Live chat');
panel.innerHTML = `
  <header class="chat-head">
    <div>
      <h2 class="chat-title">Live chat</h2>
      <p class="chat-sub">The Exile Cheats team</p>
    </div>
    <div class="chat-head-actions">
      <button type="button" class="chat-end" data-chat-end hidden>End chat</button>
      <button type="button" class="chat-close" data-chat-hide aria-label="Close the chat box">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>
  </header>
  <div class="chat-body" data-chat-body aria-live="polite"></div>
  <form class="chat-form" data-chat-form hidden>
    <label class="sr-only" for="chatInput">Your message</label>
    <textarea id="chatInput" rows="1" maxlength="2000" placeholder="Write a message" required></textarea>
    <button type="submit" class="btn btn-primary btn-sm">Send</button>
  </form>
  <p class="chat-error" data-chat-error role="alert" hidden></p>`;
document.body.appendChild(panel);
button.setAttribute('aria-controls', panel.id);

const $ = (sel) => panel.querySelector(sel);
const body = $('[data-chat-body]');
const form = $('[data-chat-form]');
const input = $('#chatInput');
// The box grows with what's typed, up to its max height in css/chat.css.
const fit = () => { input.style.height = ''; input.style.height = Math.min(input.scrollHeight + 2, 140) + 'px'; };
input.addEventListener('input', fit);
const errorBox = $('[data-chat-error]');
const endButton = $('[data-chat-end]');
const sub = panel.querySelector('.chat-sub');

let session = undefined;
let chat = { status: null, messages: [] };
let stopWatching = null;
let lastSeenCall = 0;
let lastCount = 0;

/* This page, as the sign-in page's `next` (it accepts "name.html?query"), with the chat
   opening again on the way back. */
function here() {
  let page = location.pathname.split('/').pop() || 'index.html';
  if (!/\.html$/i.test(page)) page += '.html';
  const params = new URLSearchParams(location.search);
  params.set('chat', '1');
  return encodeURIComponent(`${page}?${params}`);
}
const sameDay = (a, b) => a.toDateString() === b.toDateString();
// Today: just the time. Earlier: the day as well, so a chat from last week reads as one.
const timeOf = (date) => sameDay(date, new Date())
  ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  : date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dayOf = (date) => sameDay(date, new Date()) ? 'Today' : date.toLocaleDateString([], { month: 'short', day: 'numeric', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });

function showError(text) {
  errorBox.textContent = text || '';
  errorBox.hidden = !text;
}

/* A message for someone who can't chat yet, with the one thing to do. */
function gate(text, links) {
  form.hidden = true;
  endButton.hidden = true;
  body.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'chat-gate';
  const p = document.createElement('p');
  p.textContent = text;
  box.appendChild(p);
  const row = document.createElement('div');
  row.className = 'chat-gate-actions';
  for (const [label, href, primary] of links) {
    const a = document.createElement('a');
    a.href = href;
    a.className = `btn ${primary ? 'btn-primary' : 'btn-ghost'} btn-sm`;
    a.textContent = label;
    row.appendChild(a);
  }
  box.appendChild(row);
  body.appendChild(box);
}

function render() {
  if (session === undefined) { gate('Loading…', []); return; }
  if (!session) {
    gate('Sign in to chat with the Exile Cheats team. Chats are tied to your account, so we can see your keys and help faster.', [
      ['Sign in', `account.html?next=${here()}`, true],
      ['Create account', `account.html?mode=create&next=${here()}`, false]
    ]);
    return;
  }
  if (!session.name) { gate('Choose a username on your account page, then come back to chat.', [['Choose a username', `account.html?next=${here()}`, true]]); return; }
  if (!session.verified) { gate('Confirm your email address first. Check your inbox for the link we sent.', [['Go to your account', `account.html?next=${here()}`, true]]); return; }

  form.hidden = false;
  endButton.hidden = chat.status !== 'open';
  sub.textContent = chat.status === 'open' && chat.ticket ? `Ticket #${chat.ticket} · The Exile Cheats team` : 'The Exile Cheats team';
  body.innerHTML = '';
  if (!chat.messages.length) {
    const intro = document.createElement('p');
    intro.className = 'chat-intro';
    intro.textContent = 'Ask about your key, setup or an order. A team member replies here. If you leave the site, we’ll email you when they do.';
    body.appendChild(intro);
  }
  let shownTicket;
  for (const m of chat.messages) {
    // Each ticket starts with a divider: "Ticket #12 · Dec 6"
    if (m.ticket !== shownTicket) {
      shownTicket = m.ticket;
      const divider = document.createElement('p');
      divider.className = 'chat-ticket';
      divider.textContent = m.ticket ? `Ticket #${m.ticket} · ${dayOf(m.createdAt)}` : dayOf(m.createdAt);
      body.appendChild(divider);
    }
    const row = document.createElement('div');
    row.className = `chat-msg chat-msg--${m.from === 'customer' ? 'me' : m.from === 'staff' ? 'staff' : 'system'}`;
    if (m.from === 'staff') {
      const who = document.createElement('span');
      who.className = 'chat-who';
      who.textContent = m.staffName || 'Exile team';
      row.appendChild(who);
    }
    const text = document.createElement('p');
    text.textContent = m.body;
    row.appendChild(text);
    if (m.from !== 'system') {
      const at = document.createElement('time');
      at.dateTime = m.createdAt.toISOString();
      at.textContent = timeOf(m.createdAt);
      row.appendChild(at);
    }
    body.appendChild(row);
  }
  if (chat.status === 'closed') {
    const note = document.createElement('p');
    note.className = 'chat-intro';
    note.textContent = 'This chat has ended. Your earlier chats stay here. Send a message to start a new one.';
    body.appendChild(note);
  }
  body.scrollTop = body.scrollHeight;
}

/* While the box is open, tell the server now and then, so replies aren't emailed too. */
function markSeen(force = false) {
  if (panel.hidden || !session || !session.verified || !chat.status) return;
  if (!force && Date.now() - lastSeenCall < SEEN_EVERY_MS) return;
  lastSeenCall = Date.now();
  api('chat-seen').catch(() => {});
}

function onChat(next) {
  chat = next || { status: null, messages: [] };
  const staffReplies = chat.messages.filter(m => m.from === 'staff').length;
  if (staffReplies > lastCount && panel.hidden) button.classList.add('has-unread');
  if (staffReplies > lastCount) markSeen(true);
  lastCount = staffReplies;
  render();
}

watchSession((next) => {
  const changed = !session || !next || session.uid !== next.uid;
  session = next;
  if (changed) {
    if (stopWatching) stopWatching();
    stopWatching = null;
    chat = { status: null, messages: [] };
    lastCount = 0;
    if (next && next.verified && next.name) stopWatching = watchChat(onChat);
  }
  render();
});

function open() {
  panel.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  button.classList.remove('has-unread');
  document.body.classList.add('chat-open');
  render();
  markSeen(true);
  if (!form.hidden) input.focus();
}

function hide() {
  panel.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  document.body.classList.remove('chat-open');
  button.focus();
}

button.addEventListener('click', () => (panel.hidden ? open() : hide()));
$('[data-chat-hide]').addEventListener('click', hide);
panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  const send = form.querySelector('button[type="submit"]');
  send.disabled = true;
  showError('');
  try {
    await api('chat-send', { body: text });
    input.value = '';
    fit();
  } catch (err) {
    showError(err && err.message ? err.message : 'The message didn’t send. Try again.');
  } finally {
    send.disabled = false;
    input.focus();
  }
});

endButton.addEventListener('click', async () => {
  if (!window.confirm('End this chat? You can start a new one any time.')) return;
  try { await api('chat-close'); } catch (err) { showError(err && err.message ? err.message : 'That didn’t work. Try again.'); }
});

// Opened from the button press that loaded this file, or from a ?chat=1 link.
open();
if (isPreview) panel.dataset.preview = '1';
