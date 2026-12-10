/* ============================================================
   Exile Cheats — forum pages.
   One script for the forum index, a section, a thread, a member
   profile and the search page; <body data-page="…"> says which.
   (Signing in and account settings live on account.html, which
   has its own script.)
   ============================================================ */
import {
  CATEGORIES, SECTIONS, sectionBySlug, LIMITS, SEARCH_MAX, keywordsOf, isPreview,
  watchSession, signOutUser, refreshSession, sendVerification,
  sectionSummary, forumStats, listThreads, getThread, listPosts, getProfile, threadsByUser, searchThreads,
  createThread, createReply, editThread, editPost, setSolved,
  setThreadFlags, deleteThread, deletePost, banUser, unbanUser, isBanned
} from './forum-data.js';
import { watchStatus } from './status.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const page = document.body.dataset.page;

// ---- Small helpers ----
const esc = (s) => s == null ? '' : String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function timeAgo(date) {
  if (!date) return '';
  const mins = Math.floor((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + ' min ago';
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  const days = Math.floor(hours / 24);
  if (days < 7) return days + (days === 1 ? ' day ago' : ' days ago');
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

const fullDate = (date) => date
  ? date.toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : '';
const dayDate = (date) => date ? date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
const monthYear = (date) => date ? date.toLocaleDateString('en-US', { year: 'numeric', month: 'short' }) : '';

const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const errorText = (e) => (e && e.message) || 'Something went wrong. Try again.';

// Each member gets their own avatar colour, worked out from the name.
function hue(name) {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}
const avatar = (name, size = '') =>
  `<span class="avatar ${size}" style="--h:${hue(name)}" aria-hidden="true">${esc(String(name || '?').slice(0, 2).toUpperCase())}</span>`;

const userUrl = (uid) => 'forum-user.html?u=' + encodeURIComponent(uid);
const userLink = (uid, name, cls = 'user-link') => `<a class="${cls}" href="${userUrl(uid)}">${esc(name)}</a>`;
const threadUrl = (t) => `forum-thread.html?s=${t.section}&t=${encodeURIComponent(t.id)}`;
const staffChip = '<span class="chip chip--staff">Staff</span>';

const threadChips = (t) =>
  (t.pinned ? '<span class="chip chip--pinned">Pinned</span> ' : '') +
  (t.locked ? '<span class="chip">Locked</span> ' : '') +
  (t.solved ? '<span class="chip chip--solved">Solved</span> ' : '');

/* Post text is plain text with three conveniences: links become clickable, lines starting
   with ">" become a quote, and text between two ``` lines is shown as code. Every piece is
   escaped before it goes on the page, so nothing a member types can run as HTML. */
const URL_PATTERN = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g;
const inline = (raw) => raw.split(URL_PATTERN).map((piece, i) => (i % 2
  ? `<a href="${esc(piece)}" target="_blank" rel="nofollow ugc noopener noreferrer">${esc(piece)}</a>`
  : esc(piece))).join('');

function formatText(raw) {
  const blocks = [];
  let quote = null;
  let text = null;
  const flush = () => {
    if (quote) {
      const cite = /^[A-Za-z0-9_]{3,20} wrote:$/.test(quote[0]) ? `<cite>${esc(quote.shift())}</cite>` : '';
      blocks.push(`<blockquote>${cite}${inline(quote.join('\n'))}</blockquote>`);
    }
    if (text) {
      // Blank lines between a quote and the text around it are spacing, not content:
      // the quote box already has its own margin, so drop them.
      let body = text.join('\n');
      if (blocks.length) body = body.replace(/^\n+/, '');
      if (body) blocks.push(inline(body));
    }
    quote = null;
    text = null;
  };
  // Blank lines right before a quote are spacing too.
  const trimTextEnd = () => { while (text && text.length && !text[text.length - 1].trim()) text.pop(); };
  raw.split('\n').forEach(line => {
    if (line.startsWith('>')) {
      if (text) { trimTextEnd(); flush(); }
      (quote = quote || []).push(line.replace(/^>\s?/, ''));
    } else {
      if (quote) flush();
      (text = text || []).push(line);
    }
  });
  flush();
  return blocks.join('');
}

function formatBody(body) {
  const parts = String(body || '').split('```');
  const last = parts.length - 1;
  return parts.map((part, i) => {
    if (i % 2 === 1 && i < last) return `<pre>${esc(part.replace(/^\n|\n$/g, ''))}</pre>`;
    let text = i % 2 === 1 ? '```' + part : part;                       // an opening ``` that is never closed is just text
    if (i % 2 === 0 && i > 0) text = text.replace(/^\n+/, '');          // the line breaks right after a code block
    if (i % 2 === 0 && i + 1 < last) text = text.replace(/\n+$/, '');   // and the ones right before it
    return formatText(text);
  }).join('');
}

// The account page sends people back to where they were: account.html?next=<this page>.
const hereAsNext = () => encodeURIComponent(window.location.pathname.split('/').pop() + window.location.search);
const accountLink = () => 'account.html?next=' + hereAsNext();

const ICONS = {
  megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M16 8a5 5 0 0 1 0 8"/><path d="M19 5a9 9 0 0 1 0 14"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>',
  lifebuoy: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><line x1="4.93" y1="4.93" x2="9.17" y2="9.17"/><line x1="14.83" y1="14.83" x2="19.07" y2="19.07"/><line x1="14.83" y1="9.17" x2="19.07" y2="4.93"/><line x1="4.93" y1="19.07" x2="9.17" y2="14.83"/>'
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.chat}</svg>`;

// One row in a list of threads (a section, or a member's threads).
function threadRow(t, { showSection = false } = {}) {
  const section = sectionBySlug(t.section);
  return `
    <a class="thread-row" href="${threadUrl(t)}">
      <span>
        <span class="thread-title">${threadChips(t)}${esc(t.title)}</span>
        <span class="thread-meta" style="display:block;">${showSection && section ? `in ${esc(section.name)}, ` : ''}by ${esc(t.authorName)}${t.staff ? ' ' + staffChip : ''}, ${timeAgo(t.createdAt)}</span>
      </span>
      <span class="forum-count">${t.replyCount} <small>${t.replyCount === 1 ? 'reply' : 'replies'}</small></span>
      <span class="forum-latest">${t.replyCount ? `<strong>${esc(t.lastPostName)}</strong>replied ${timeAgo(t.lastPostAt)}` : 'No replies yet'}</span>
    </a>`;
}

const FORMAT_HINT = 'Links become clickable. Put settings or logs between two lines of ``` to show them as code.';

// The session the page is currently showing; pages re-render what depends on it.
let me = null;
// May ban forum users: the owner, or staff given "Ban forum users".
const mayBan = () => !!(me && Array.isArray(me.permissions) && me.permissions.includes('forum.ban'));
const sessionViews = [];
const onSession = (fn) => sessionViews.push(fn);
const renderSessionViews = () => sessionViews.forEach(fn => fn());
const canPost = () => !!(me && me.name && !me.banned && me.verified);

/* ---- Email not confirmed yet ----
   Shown in place of the new-thread and reply forms. The two buttons are handled once, for
   the whole page, further down. */
let verifyNote = null;   // { ok, text }: what the last press of one of the buttons led to

function verifyPanel() {
  const note = verifyNote
    ? `<span class="${verifyNote.ok ? 'form-note' : 'form-error'}" role="${verifyNote.ok ? 'status' : 'alert'}">${esc(verifyNote.text)}</span>`
    : '';
  return `
    <div class="verify-panel">
      <strong>Confirm your email to post.</strong>
      <p>We sent a link to ${esc(me.email)}. Open it, then come back and press “I’ve confirmed it”.</p>
      <div class="form-actions">
        <button type="button" class="btn btn-primary btn-sm" data-verify="check">I’ve confirmed it</button>
        <button type="button" class="btn btn-ghost btn-sm" data-verify="send">Send the link again</button>
        ${note}
      </div>
    </div>`;
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-verify]');
  if (!btn || btn.disabled || !me) return;
  const checking = btn.dataset.verify === 'check';
  btn.disabled = true;
  try {
    if (checking) {
      await refreshSession();   // `me` is up to date again when this comes back
      verifyNote = me && me.verified ? null : { ok: false, text: 'Not confirmed yet. Open the link in the email, then press this again.' };
    } else {
      await sendVerification();
      verifyNote = { ok: true, text: 'Sent. Check your inbox and spam folder.' };
    }
  } catch (err) {
    if (err && err.code === 'forum/already-verified') {
      verifyNote = null;
      await refreshSession().catch(() => {});
    } else {
      verifyNote = { ok: false, text: errorText(err) };
    }
  }
  renderSessionViews();
});

// ---- Search box (a plain form: it works by going to forum-search.html?q=…) ----
const searchForm = (id, value = '') => `
  <form class="forum-search" action="forum-search.html" method="get" role="search">
    <input type="search" name="q" id="${id}" value="${esc(value)}" maxlength="80" placeholder="Search thread titles" aria-label="Search thread titles" autocomplete="off" required>
    <button type="submit" class="btn btn-ghost btn-sm">Search</button>
  </form>`;

if ($('previewBanner')) $('previewBanner').hidden = !isPreview;

// ---- Sidebar (forum pages) ----
function renderSidebar() {
  const side = $('forumSide');
  if (!side) return;
  // The forum index and the search page have the search box in the page itself.
  const sideSearch = page === 'forum-index' || page === 'forum-search' ? '' : `
    <div class="side-card glass-card">
      <h2>Search the forum</h2>
      ${searchForm('sideSearch')}
    </div>`;
  side.innerHTML = `
    <div class="side-card glass-card" id="sideAccount"></div>${sideSearch}
    <div class="side-card glass-card side-discord">
      <h2>Exile Discord</h2>
      <p>Status alerts, quick help from the team and customer reviews.</p>
      <a href="/discord" class="btn btn-discord" target="_blank" rel="noopener">Join Discord</a>
    </div>
    <div class="side-card glass-card" id="sideLatest" hidden>
      <h2>Latest activity</h2>
      <ul class="side-list" id="sideLatestList"></ul>
    </div>
    <div class="side-card glass-card">
      <h2>Buy a key</h2>
      <p>Pick how long you want it for. Your key and downloads show up in your dashboard.</p>
      <a href="products.html" class="btn btn-primary">Buy now</a>
    </div>
    <div class="side-card glass-card">
      <h2>Exile RR status</h2>
      <a href="status.html" class="status-badge" id="sideStatus" hidden><span class="dot"></span><span id="sideStatusText"></span></a>
      <p style="margin-bottom:0;">Check it before every session. <a href="status.html" class="text-link">Open the status page</a></p>
    </div>
    <div class="side-card glass-card">
      <h2>Forum rules</h2>
      <ul class="side-rules">
        <li>Be civil. Argue about settings, not people.</li>
        <li>No selling, trading or advertising.</li>
        <li>Never post your license key or HWID. Staff won’t ask for them here.</li>
        <li>One thread per problem, in the right section.</li>
      </ul>
    </div>`;

  watchStatus((status, meta) => {
    if (!meta) return;
    $('sideStatus').className = 'status-badge ' + meta.cls;
    $('sideStatusText').textContent = meta.label;
    $('sideStatus').hidden = false;
  });

  onSession(() => {
    const box = $('sideAccount');
    if (!me) {
      box.innerHTML = `
        <h2>Join the forum</h2>
        <p>Reading is open to everyone. Sign in to start threads and reply.</p>
        <a href="${accountLink()}" class="btn btn-ghost">Sign in or create an account</a>`;
    } else if (!me.name) {
      box.innerHTML = `
        <h2>One more step</h2>
        <p>Choose the username that will show next to your posts.</p>
        <a href="${accountLink()}" class="btn btn-primary">Choose a username</a>`;
    } else {
      box.innerHTML = `
        <div class="side-user">
          ${avatar(me.name)}
          <div style="min-width:0;"><strong>${userLink(me.uid, me.name)}</strong><span>${me.isStaff ? 'Staff' : 'Member'}</span></div>
        </div>
        ${me.banned ? '<p class="side-note">This account is banned from posting.</p>' : ''}
        ${!me.banned && !me.verified ? '<p class="side-note">Confirm your email to post.</p>' : ''}
        <a href="account.html" class="btn btn-ghost">Your account</a>
        <a href="dashboard.html" class="btn btn-ghost">Dashboard</a>
        <button type="button" class="btn btn-ghost" id="sideSignOut">Sign out</button>`;
      $('sideSignOut').addEventListener('click', () => signOutUser());
    }
  });
}

// ---- Forum index ----
const STATS_FROM_THREADS = 10;   // below this the thread/member numbers stay hidden

function initIndex() {
  const main = $('forumMain');
  main.removeAttribute('data-loading');
  main.innerHTML = searchForm('forumSearchBox') + CATEGORIES.map(cat => `
    <section class="forum-cat glass-card">
      <div class="forum-cat-head"><h2>${esc(cat.name)}</h2><span>Threads</span><span>Latest</span></div>
      ${cat.sections.map(s => `
        <a class="forum-row" href="forum-section.html?s=${s.slug}">
          <span class="forum-icon">${icon(s.icon)}</span>
          <span>
            <span class="forum-row-name">${esc(s.name)}</span>
            <span class="forum-row-desc" style="display:block;">${esc(s.desc)}</span>
          </span>
          <span class="forum-count" id="count-${s.slug}"><span class="skel" style="width:28px"></span></span>
          <span class="forum-latest" id="latest-${s.slug}"><span class="skel" style="width:80%"></span><span class="skel" style="width:45%;margin-top:6px"></span></span>
        </a>`).join('')}
    </section>`).join('') + `
    <section class="forum-stats glass-card" id="forumStats" aria-label="Forum numbers" hidden>
      <div><strong id="statThreads">—</strong><span>Threads</span></div>
      <div><strong id="statMembers">—</strong><span>Members</span></div>
      <div><strong id="statNewest">—</strong><span>Newest member</span></div>
    </section>`;

  const summaries = SECTIONS.map(async (s) => {
    const countBox = $('count-' + s.slug);
    const latestBox = $('latest-' + s.slug);
    try {
      const sum = await sectionSummary(s.slug);
      const latest = sum.recent[0];
      // A zero is left blank: an empty column reads as "new", a row of zeros reads as "dead".
      countBox.innerHTML = sum.threadCount ? `${sum.threadCount} <small>${sum.threadCount === 1 ? 'thread' : 'threads'}</small>` : '';
      latestBox.innerHTML = latest
        ? `${avatar(latest.lastPostName, 'avatar--sm')}<span class="forum-latest-text"><strong>${esc(latest.title)}</strong>${esc(latest.lastPostName)}, ${timeAgo(latest.lastPostAt)}</span>`
        : (s.staffOnly ? 'Team news will appear here' : 'Be the first to post');
      latestBox.classList.toggle('has-post', !!latest);
      return sum;
    } catch (e) {
      countBox.textContent = '—';
      latestBox.textContent = 'Couldn’t load';
      return null;
    }
  });

  Promise.all(summaries).then(all => {
    const loaded = all.filter(Boolean);
    if (!loaded.length) {
      // Nothing could be read at all: say so once, instead of leaving five "Couldn't load" rows unexplained.
      main.insertAdjacentHTML('afterbegin', `<div class="forum-empty"><strong>The forum can’t be reached right now.</strong>Try again in a little while.</div>`);
      return;
    }
    const totalThreads = loaded.reduce((n, s) => n + s.threadCount, 0);
    // The numbers strip only appears once there is something to count.
    if (totalThreads >= STATS_FROM_THREADS) {
      $('statThreads').textContent = totalThreads;
      $('forumStats').hidden = false;
      forumStats().then(stats => {
        $('statMembers').textContent = stats.members;
        $('statNewest').innerHTML = stats.newest ? userLink(stats.newest.uid, stats.newest.name) : '—';
      }).catch(() => { /* the dashes stay */ });
    }

    const recent = loaded.flatMap(s => s.recent).sort((a, b) => b.lastPostAt - a.lastPostAt).slice(0, 5);
    if (recent.length) {
      $('sideLatestList').innerHTML = recent.map(t => `
        <li>
          <a href="${threadUrl(t)}">${esc(t.title)}</a>
          <span>${esc(t.lastPostName)}, ${timeAgo(t.lastPostAt)}</span>
        </li>`).join('');
      $('sideLatest').hidden = false;
    }
  });
}

// ---- Section: thread list + new thread ----
function initSection() {
  const section = sectionBySlug(params.get('s'));
  const main = $('forumMain');
  if (!section) {
    main.innerHTML = `<div class="forum-empty"><strong>That section doesn’t exist.</strong><a href="forum.html" class="text-link">Back to the forum</a></div>`;
    return;
  }

  document.title = section.name + ' — Exile Cheats Forum';
  $('crumbs').innerHTML = `<a href="forum.html">Forum</a><span>/</span><span>${esc(section.name)}</span>`;
  $('pageTitle').textContent = section.name;
  $('pageDesc').textContent = section.desc;

  main.innerHTML = `
    <div class="forum-toolbar">
      <p id="threadCount">Loading threads…</p>
      <span id="newThreadSlot"></span>
    </div>
    <div id="verifySlot"></div>
    <form class="forum-form glass-card" id="threadForm" hidden novalidate>
      <h2>New thread in ${esc(section.name)}</h2>
      <div class="field">
        <label for="threadTitle">Title</label>
        <input type="text" id="threadTitle" maxlength="${LIMITS.titleMax}" autocomplete="off">
      </div>
      <div class="field">
        <label for="threadBody">Message</label>
        <textarea id="threadBody" maxlength="${LIMITS.bodyMax}"></textarea>
        <small>${FORMAT_HINT}${section.help ? ' Never include your license key.' : ''}</small>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary btn-sm" id="threadSubmit">Post thread</button>
        <button type="button" class="btn btn-ghost btn-sm" id="threadCancel">Cancel</button>
        <span class="form-error" id="threadError" role="alert" hidden></span>
      </div>
    </form>
    <div id="threadList"></div>
    <div class="load-more" id="moreSlot" hidden>
      <span></span>
      <button type="button" class="btn btn-ghost btn-sm" id="moreBtn">Show older threads</button>
    </div>`;

  const form = $('threadForm');
  const error = $('threadError');
  let listEmpty = false;

  // While the form is open, the buttons that open it step aside.
  const openComposer = () => {
    form.hidden = false;
    $('newThreadSlot').hidden = true;
    const emptyAction = $('emptyAction');
    if (emptyAction) emptyAction.hidden = true;
    $('threadTitle').focus();
  };
  const closeComposer = () => {
    form.hidden = true;
    $('newThreadSlot').hidden = false;
    const emptyAction = $('emptyAction');
    if (emptyAction) emptyAction.hidden = false;
  };
  const canStartThread = () => Boolean(me && me.name && !me.banned && me.verified && (!section.staffOnly || me.isStaff));

  // What the empty list offers depends on who is looking.
  function paintEmptyAction() {
    const box = $('emptyAction');
    if (!box) return;
    if (canStartThread()) {
      box.innerHTML = `<button type="button" class="btn btn-primary btn-sm" id="emptyNewThread">Start the first thread</button>`;
      $('emptyNewThread').addEventListener('click', openComposer);
    } else if (!me && !section.staffOnly) {
      box.innerHTML = `<a href="${accountLink()}" class="btn btn-primary btn-sm">Sign in to start the first thread</a>`;
    } else {
      box.innerHTML = '';   // the toolbar or the confirm-email panel already says why they can't post
    }
    box.hidden = !box.innerHTML || !form.hidden;
  }

  onSession(() => {
    const slot = $('newThreadSlot');
    form.hidden = true;
    slot.hidden = false;
    $('verifySlot').innerHTML = '';
    if (!me) {
      slot.innerHTML = `<a href="${accountLink()}" class="btn btn-ghost btn-sm">Sign in to post</a>`;
    } else if (!me.name) {
      slot.innerHTML = `<a href="${accountLink()}" class="btn btn-primary btn-sm">Choose a username to post</a>`;
    } else if (me.banned) {
      slot.innerHTML = `<span class="toolbar-note">Your account is banned from posting.</span>`;
    } else if (section.staffOnly && !me.isStaff) {
      slot.innerHTML = `<span class="toolbar-note">Only staff start threads here. You can reply to them.</span>`;
    } else if (!me.verified) {
      slot.innerHTML = '';
      $('verifySlot').innerHTML = verifyPanel();
    } else {
      slot.innerHTML = `<button type="button" class="btn btn-primary btn-sm" id="newThreadBtn">New thread</button>`;
      $('newThreadBtn').addEventListener('click', openComposer);
    }
    if (listEmpty) paintEmptyAction();
  });

  $('threadCancel').addEventListener('click', closeComposer);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submit = $('threadSubmit');
    error.hidden = true;
    submit.disabled = true;
    try {
      const id = await createThread(section.slug, $('threadTitle').value, $('threadBody').value);
      window.location.href = threadUrl({ section: section.slug, id });
    } catch (err) {
      error.textContent = errorText(err);
      error.hidden = false;
      submit.disabled = false;
    }
  });

  // The list, a page at a time
  const list = $('threadList');
  let threads = [];
  let next = null;

  async function loadPage() {
    const more = $('moreBtn');
    more.disabled = true;
    try {
      const result = await listThreads(section.slug, next);
      threads = threads.concat(result.threads);
      next = result.next;
      listEmpty = !threads.length;
      list.innerHTML = threads.length
        ? `<div class="thread-list glass-card">${threads.map(t => threadRow(t)).join('')}</div>`
        : `<div class="forum-empty"><strong>No threads here yet.</strong>${section.staffOnly ? 'Team news will appear here.' : ''}<span class="forum-empty-action" id="emptyAction" hidden></span></div>`;
      if (listEmpty) paintEmptyAction();
      $('moreSlot').hidden = !next;
    } catch (e) {
      if (!threads.length) {
        list.innerHTML = `<div class="forum-empty"><strong>The threads couldn’t be loaded.</strong>${esc(errorText(e))}</div>`;
      }
    }
    more.disabled = false;
  }

  $('moreBtn').addEventListener('click', loadPage);
  loadPage();

  sectionSummary(section.slug)
    .then(sum => { $('threadCount').textContent = sum.threadCount ? count(sum.threadCount, 'thread', 'threads') : ''; })
    .catch(() => { $('threadCount').textContent = ''; });
}

// ---- Thread: posts, replying, editing, staff tools ----
function initThread() {
  const section = sectionBySlug(params.get('s'));
  const threadId = params.get('t');
  const main = $('forumMain');
  const missing = () => {
    $('pageTitle').textContent = 'Thread not found';
    $('pageDesc').textContent = '';
    main.innerHTML = `<div class="forum-empty"><strong>This thread doesn’t exist or was removed.</strong><a href="forum.html" class="text-link">Back to the forum</a></div>`;
  };
  if (!section || !threadId) return missing();

  const sectionUrl = `forum-section.html?s=${section.slug}`;
  $('crumbs').innerHTML = `<a href="forum.html">Forum</a><span>/</span><a href="${sectionUrl}">${esc(section.name)}</a>`;

  main.innerHTML = `
    <div class="staff-tools" id="threadTools" hidden></div>
    <div id="postList"><div class="forum-empty">Loading…</div></div>
    <div class="load-more" id="moreSlot" hidden></div>
    <div id="replySlot"></div>`;

  let thread = null;
  let posts = [];
  let next = null;
  let editing = null;            // 'thread', a reply's id, or null
  const profiles = new Map();    // uid -> profile, for the join date and post count next to each post;
                                 // null when the member's account no longer exists

  const canReply = () => canPost() && (!thread.locked || me.isStaff);
  const canEdit = (p) => canPost() && (me.isStaff || (p.authorId === me.uid && !thread.locked));
  const canSolve = () => !!section.help && canPost() && (me.isStaff || (thread.authorId === me.uid && !thread.locked));

  async function loadProfiles(items) {
    const wanted = [...new Set(items.map(p => p.authorId))].filter(uid => !profiles.has(uid));
    await Promise.all(wanted.map(async (uid) => {
      const profile = await getProfile(uid).catch(() => undefined);
      if (profile !== undefined) profiles.set(uid, profile);   // undefined: the lookup failed, so we don't know
    }));
  }

  function postCard(p, number, isOpening) {
    const profile = profiles.get(p.authorId);
    const gone = profile === null;   // the account was deleted; the post stays, under the name it was written with
    const key = isOpening ? 'thread' : p.id;
    const tools = [];
    if (canReply()) tools.push(`<button type="button" class="tool-btn" data-act="quote" data-id="${esc(key)}">Quote</button>`);
    if (canEdit(p)) tools.push(`<button type="button" class="tool-btn" data-act="edit" data-id="${esc(key)}">Edit</button>`);
    if (me && me.isStaff) {
      if (!isOpening) tools.push(`<button type="button" class="tool-btn tool-btn--danger" data-act="delete-post" data-id="${esc(p.id)}">Delete reply</button>`);
      if (p.authorId !== me.uid && !p.staff && !gone) tools.push(`<button type="button" class="tool-btn tool-btn--danger" data-act="ban" data-id="${esc(p.authorId)}" data-name="${esc(p.authorName)}">Ban user</button>`);
    }

    const content = editing === key ? `
      <form class="post-edit" data-id="${esc(key)}" novalidate>
        ${isOpening ? `<div class="field"><label for="editTitle">Title</label><input type="text" id="editTitle" maxlength="${LIMITS.titleMax}" value="${esc(thread.title)}"></div>` : ''}
        <div class="field"><label for="editBody">Message</label><textarea id="editBody" maxlength="${LIMITS.bodyMax}">${esc(p.body)}</textarea></div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary btn-sm">Save changes</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="cancel-edit">Cancel</button>
          <span class="form-error" id="editError" role="alert" hidden></span>
        </div>
      </form>` : `
      <div class="post-body">${formatBody(p.body)}</div>
      ${tools.length ? `<div class="post-actions">${tools.join('')}</div>` : ''}`;

    return `
      <article class="post glass-card" id="post-${esc(key)}">
        <aside class="post-user">
          ${avatar(p.authorName, 'avatar--lg')}
          <div class="post-user-text">
            ${gone
              ? `<span class="post-author post-author--gone">${esc(p.authorName)}</span>
            <span class="post-role">Deleted member</span>`
              : `${userLink(p.authorId, p.authorName, 'post-author')}
            <span class="post-role">${p.staff ? staffChip : 'Member'}</span>`}
            ${profile ? `<span class="post-user-stat">Joined ${monthYear(profile.createdAt)}</span>
            <span class="post-user-stat">${count(profile.postCount, 'post', 'posts')}</span>` : ''}
          </div>
        </aside>
        <div class="post-main">
          <div class="post-meta">
            <span>${fullDate(p.createdAt)}${p.editedAt ? ` <em>edited ${timeAgo(p.editedAt)}</em>` : ''}</span>
            <a href="#post-${esc(key)}" class="post-num">#${number}</a>
          </div>
          ${content}
        </div>
      </article>`;
  }

  function render() {
    if (!thread) return;
    document.title = thread.title + ' — Exile Cheats Forum';
    const chips = threadChips(thread);
    $('pageTitle').innerHTML = `${chips ? chips + '<br>' : ''}${esc(thread.title)}`;
    $('pageDesc').textContent = count(thread.replyCount, 'reply', 'replies');

    $('postList').innerHTML = `<div class="post-stack">${postCard(thread, 1, true)}${posts.map((p, i) => postCard(p, i + 2, false)).join('')}</div>`;

    const more = $('moreSlot');
    more.hidden = !next;
    if (next) {
      more.innerHTML = `<span>Showing ${posts.length} of ${thread.replyCount} replies</span>
        <button type="button" class="btn btn-ghost btn-sm" data-act="more">Show more replies</button>`;
    }

    // Thread tools: staff get everything, the author of a help thread can mark it solved.
    const tools = $('threadTools');
    const buttons = [];
    const staff = !!(me && me.isStaff);
    if (staff) {
      buttons.push(`<button type="button" class="tool-btn" data-act="pin">${thread.pinned ? 'Unpin' : 'Pin'}</button>`);
      buttons.push(`<button type="button" class="tool-btn" data-act="lock">${thread.locked ? 'Unlock' : 'Lock'}</button>`);
    }
    if (canSolve()) buttons.push(`<button type="button" class="tool-btn" data-act="solve">${thread.solved ? 'Mark as not solved' : 'Mark as solved'}</button>`);
    if (staff) buttons.push(`<button type="button" class="tool-btn tool-btn--danger" data-act="delete-thread">Delete thread</button>`);
    tools.hidden = !buttons.length;
    tools.innerHTML = buttons.length
      ? `<span>${staff ? 'Staff tools' : 'Your thread'}</span>${buttons.join('')}<span class="form-error" id="toolError" role="alert" hidden></span>`
      : '';

    // Reply box (left alone while someone is typing in it)
    const slot = $('replySlot');
    if (canReply()) {
      if (!$('replyForm')) {
        slot.innerHTML = `
          <form class="forum-form glass-card" id="replyForm" novalidate>
            <div class="field">
              <label for="replyBody" id="replyLabel"></label>
              <textarea id="replyBody" maxlength="${LIMITS.bodyMax}"></textarea>
              <small>${FORMAT_HINT}</small>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary btn-sm" id="replySubmit">Post reply</button>
              <span class="form-error" id="replyError" role="alert" hidden></span>
            </div>
          </form>`;
        $('replyForm').addEventListener('submit', submitReply);
      }
      $('replyLabel').textContent = 'Reply as ' + me.name;
    } else if (!me) {
      slot.innerHTML = `<div class="forum-empty"><strong>Want to reply?</strong><a href="${accountLink()}" class="text-link">Sign in or create an account</a></div>`;
    } else if (!me.name) {
      slot.innerHTML = `<div class="forum-empty"><strong>Choose a username to reply.</strong><a href="${accountLink()}" class="text-link">Choose a username</a></div>`;
    } else if (me.banned) {
      slot.innerHTML = `<div class="forum-empty">Your account is banned from posting.</div>`;
    } else if (thread.locked) {
      slot.innerHTML = `<div class="forum-empty">This thread is locked. No new replies.</div>`;
    } else {
      slot.innerHTML = verifyPanel();   // signed in with a username, but the email isn't confirmed yet
    }
  }

  async function load() {
    try {
      thread = await getThread(section.slug, threadId);
      if (!thread) return missing();
      const first = await listPosts(section.slug, threadId);
      posts = first.posts;
      next = first.next;
      await loadProfiles([thread, ...posts]);
      render();
      // Arriving on a link to one post (#post-…): go to it now that it exists.
      const target = window.location.hash && document.getElementById(window.location.hash.slice(1));
      if (target) target.scrollIntoView();
    } catch (e) {
      $('postList').innerHTML = `<div class="forum-empty"><strong>This thread couldn’t be loaded.</strong>${esc(errorText(e))}</div>`;
    }
  }

  async function loadMore() {
    if (!next) return;
    const result = await listPosts(section.slug, threadId, next);
    const known = new Set(posts.map(p => p.id));
    posts = posts.concat(result.posts.filter(p => !known.has(p.id)));
    next = result.next;
    await loadProfiles(result.posts);
  }

  async function submitReply(e) {
    e.preventDefault();
    const submit = $('replySubmit');
    const error = $('replyError');
    error.hidden = true;
    const typed = $('replyBody').value;
    const hasQuote = typed.split('\n').some(line => line.startsWith('>'));
    const ownWords = typed.split('\n').filter(line => !line.startsWith('>')).join('\n').trim();
    if (hasQuote && !ownWords) {
      error.textContent = 'Add your reply under the quote.';
      error.hidden = false;
      $('replyBody').focus();
      return;
    }
    submit.disabled = true;
    try {
      const post = await createReply(section.slug, threadId, $('replyBody').value);
      $('replyBody').value = '';
      while (next) await loadMore();      // the new reply belongs at the very end
      if (!posts.some(p => p.id === post.id)) posts.push(post);
      thread.replyCount += 1;
      profiles.delete(me.uid);            // their post count just went up
      await loadProfiles([post]);
      render();
      const card = document.getElementById('post-' + post.id);
      if (card) card.scrollIntoView({ block: 'center' });
    } catch (err) {
      error.textContent = errorText(err);
      error.hidden = false;
    }
    submit.disabled = false;
  }

  const postByKey = (key) => (key === 'thread' ? thread : posts.find(p => p.id === key));

  function quote(key) {
    const p = postByKey(key);
    const box = $('replyBody');
    if (!p || !box) return;
    // Quote what they wrote, not what they were quoting, and keep it short.
    let text = p.body.split('\n').filter(line => !line.startsWith('>')).join('\n').replace(/```/g, '').trim();
    if (text.length > 600) text = text.slice(0, 600).trimEnd() + '…';
    const quoted = `> ${p.authorName} wrote:\n` + text.split('\n').map(line => '> ' + line).join('\n') + '\n\n';
    box.value = (box.value.trim() ? box.value.replace(/\s+$/, '') + '\n\n' : '') + quoted;
    box.focus();
    box.scrollIntoView({ block: 'center' });
  }

  // Saving an edit
  main.addEventListener('submit', async (e) => {
    const form = e.target.closest('.post-edit');
    if (!form) return;
    e.preventDefault();
    const key = form.dataset.id;
    const submit = form.querySelector('button[type="submit"]');
    const error = $('editError');
    error.hidden = true;
    submit.disabled = true;
    try {
      const body = $('editBody').value;
      if (key === 'thread') {
        const title = $('editTitle').value;
        await editThread(section.slug, threadId, title, body);
        Object.assign(thread, { title: title.trim(), body: body.trim(), editedAt: new Date() });
      } else {
        await editPost(section.slug, threadId, key, body);
        Object.assign(postByKey(key), { body: body.trim(), editedAt: new Date() });
      }
      editing = null;
      render();
    } catch (err) {
      error.textContent = errorText(err);
      error.hidden = false;
      submit.disabled = false;
    }
  });

  // Every button on the page
  main.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn || !thread) return;
    const act = btn.dataset.act;
    try {
      if (act === 'quote') return quote(btn.dataset.id);
      if (act === 'edit') { editing = btn.dataset.id; render(); $('editBody').focus(); return; }
      if (act === 'cancel-edit') { editing = null; render(); return; }
      if (act === 'more') { btn.disabled = true; await loadMore(); render(); return; }

      if (act === 'pin') {
        await setThreadFlags(section.slug, threadId, { pinned: !thread.pinned });
        thread.pinned = !thread.pinned;
      } else if (act === 'lock') {
        await setThreadFlags(section.slug, threadId, { locked: !thread.locked });
        thread.locked = !thread.locked;
      } else if (act === 'solve') {
        await setSolved(section.slug, threadId, !thread.solved);
        thread.solved = !thread.solved;
      } else if (act === 'delete-thread') {
        if (!window.confirm('Delete this thread and all its replies? This can’t be undone.')) return;
        await deleteThread(section.slug, threadId);
        window.location.href = sectionUrl;
        return;
      } else if (act === 'delete-post') {
        if (!window.confirm('Delete this reply? This can’t be undone.')) return;
        await deletePost(section.slug, threadId, btn.dataset.id);
        posts = posts.filter(p => p.id !== btn.dataset.id);
        thread.replyCount = Math.max(0, thread.replyCount - 1);
      } else if (act === 'ban') {
        if (!window.confirm(`Ban ${btn.dataset.name}? They won’t be able to post until you unban them on their profile.`)) return;
        await banUser(btn.dataset.id);
        btn.textContent = 'Banned';
        btn.disabled = true;
        return;
      }
      render();
    } catch (err) {
      const box = $('toolError');
      if (box) {
        box.textContent = errorText(err);
        box.hidden = false;
      } else {
        window.alert(errorText(err));
      }
    }
  });

  onSession(render);
  load();
}

// ---- Member profile ----
function initProfile() {
  const uid = params.get('u');
  const main = $('forumMain');
  const missing = () => {
    $('pageTitle').textContent = 'Member not found';
    $('pageDesc').textContent = '';
    main.innerHTML = `<div class="forum-empty"><strong>This member no longer exists.</strong>Anything they posted stays on the forum. <a href="forum.html" class="text-link">Back to the forum</a></div>`;
  };
  if (!uid) return missing();

  let profile = null;
  let banned = false;

  function renderTools() {
    const tools = $('profileTools');
    if (!tools || !profile) return;
    const show = !!(mayBan() && me.uid !== uid && !profile.staff);
    tools.hidden = !show;
    if (!show) return;
    tools.innerHTML = `<span>Staff tools</span>
      <span>${banned ? 'Banned from posting.' : 'Allowed to post.'}</span>
      <button type="button" class="tool-btn ${banned ? '' : 'tool-btn--danger'}" id="banToggle">${banned ? 'Unban' : 'Ban user'}</button>
      <span class="form-error" id="toolError" role="alert" hidden></span>`;
    $('banToggle').addEventListener('click', async () => {
      try {
        if (banned) {
          await unbanUser(uid);
        } else {
          if (!window.confirm(`Ban ${profile.name}? They won’t be able to post until you unban them here.`)) return;
          await banUser(uid);
        }
        banned = !banned;
        renderTools();
      } catch (err) {
        $('toolError').textContent = errorText(err);
        $('toolError').hidden = false;
      }
    });
  }

  async function refreshBan() {
    banned = !!(profile && mayBan()) && await isBanned(uid);
    renderTools();
  }

  (async () => {
    try {
      profile = await getProfile(uid);
      if (profile === undefined) throw new Error('The forum can’t be reached right now. Try again in a moment.');
      if (!profile) return missing();
      const threads = await threadsByUser(uid).catch(() => []);

      document.title = profile.name + ' — Exile Cheats Forum';
      $('crumbs').innerHTML = `<a href="forum.html">Forum</a><span>/</span><span>Members</span>`;
      $('pageTitle').textContent = profile.name;
      $('pageDesc').textContent = profile.staff ? 'Exile staff' : 'Forum member';

      main.innerHTML = `
        <section class="profile-card glass-card">
          ${avatar(profile.name, 'avatar--xl')}
          <div class="profile-name">
            <h2>${esc(profile.name)}</h2>
            <span>${profile.staff ? staffChip : 'Member'}</span>
          </div>
          <dl class="profile-stats">
            <div><dt>Joined</dt><dd>${dayDate(profile.createdAt) || '—'}</dd></div>
            <div><dt>Posts</dt><dd>${profile.postCount}</dd></div>
          </dl>
        </section>
        <div class="staff-tools" id="profileTools" hidden></div>
        <h2 class="forum-subhead">Threads started</h2>
        ${threads.length
          ? `<div class="thread-list glass-card">${threads.map(t => threadRow(t, { showSection: true })).join('')}</div>`
          : `<div class="forum-empty">${esc(profile.name)} hasn’t started a thread yet.</div>`}`;

      await refreshBan();
    } catch (e) {
      main.innerHTML = `<div class="forum-empty"><strong>This profile couldn’t be loaded.</strong>${esc(errorText(e))}</div>`;
    }
  })();

  onSession(refreshBan);
}

// ---- Search: threads whose title has the words ----
function initSearch() {
  const main = $('forumMain');
  const text = (params.get('q') || '').trim().slice(0, 80);
  const shown = `“${esc(text)}”`;

  $('crumbs').innerHTML = `<a href="forum.html">Forum</a><span>/</span><span>Search</span>`;
  $('pageTitle').textContent = 'Search the forum';
  $('pageDesc').textContent = 'Search looks at thread titles.';
  if (text) document.title = `${text} — Search — Exile Cheats Forum`;

  main.innerHTML = `${searchForm('forumSearchBox', text)}<div id="searchResults"></div>`;
  const results = $('searchResults');

  if (!text) {
    results.innerHTML = `<div class="forum-empty"><strong>What are you looking for?</strong>Type a word or two from a thread’s title.</div>`;
    $('forumSearchBox').focus();
    return;
  }
  if (!keywordsOf(text).length) {
    results.innerHTML = `<div class="forum-empty"><strong>${shown} is too short to search for.</strong>Use at least one word of 3 or more letters or numbers.</div>`;
    return;
  }

  results.innerHTML = `<div class="forum-empty">Searching…</div>`;
  searchThreads(text).then(threads => {
    if (!threads.length) {
      results.innerHTML = `<div class="forum-empty"><strong>No threads match ${shown}.</strong>Search looks at thread titles. Try another word, or <a href="forum.html" class="text-link">browse the sections</a>.</div>`;
      return;
    }
    results.innerHTML = `
      <div class="forum-toolbar">
        <p>${count(threads.length, 'thread', 'threads')} matching ${shown}${threads.length >= SEARCH_MAX ? `. Only the ${SEARCH_MAX} with the newest replies are shown` : ''}</p>
      </div>
      <div class="thread-list glass-card">${threads.map(t => threadRow(t, { showSection: true })).join('')}</div>`;
  }).catch(e => {
    results.innerHTML = `<div class="forum-empty"><strong>The search couldn’t be run.</strong>${esc(errorText(e))}</div>`;
  });
}

// ---- Start ----
renderSidebar();
if (page === 'forum-index') initIndex();
if (page === 'forum-section') initSection();
if (page === 'forum-thread') initThread();
if (page === 'forum-user') initProfile();
if (page === 'forum-search') initSearch();

watchSession((session) => {
  me = session;
  if (!me || me.verified) verifyNote = null;
  renderSessionViews();
});
