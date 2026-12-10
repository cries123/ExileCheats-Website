/* ============================================================
   Exile Cheats — the live parts of the home page:
     • the status badge over the title, the status number under it
       and the badge on the Exile RR card     (site/status, js/status.js)
     • the review and Discord numbers, the review cards and the
       Discord member count                    (/api/community)
   Every number is real or left out: a cell keeps its plain fact
   until its data has loaded, and keeps it if the data never comes.
   Customer text is only ever set with textContent.
   ============================================================ */
import { watchStatus, daysUndetected } from './status.js';

const $ = (id) => document.getElementById(id);
const number = (n) => Number(n).toLocaleString('en-US');
const plural = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/* Puts a value and a label in one of the numbers under the title. */
function setStat(li, value, label, { state, big = true } = {}) {
  if (!li) return;
  const v = el('span', 'hh-fact-value' + (big ? ' is-big' : ''));
  if (Array.isArray(value)) v.append(...value); else v.textContent = value;
  if (state) v.dataset.state = state;
  li.replaceChildren(v, label);
}
const small = (text) => el('small', null, text);

/* ---- Status ---- */
const live = $('hhLive');
const statusCell = $('hhStatStatus');

function showStatus(status, meta) {
  if (!meta) return statusUnknown();
  const days = daysUndetected(status);

  if (live) {
    live.className = 'status-badge hh-live ' + meta.cls;
    $('hhLiveText').textContent = days != null
      ? `${meta.label} · ${plural(days, 'day', 'days')}`
      : meta.label;
    live.hidden = false;
  }

  const label = el('span', 'hh-fact-label');
  const link = el('a', null, days != null ? 'Undetected streak' : 'Exile RR status');
  link.href = 'status.html';
  label.append(link);
  if (days != null) setStat(statusCell, [String(days), small(days === 1 ? ' day' : ' days')], label, { state: meta.cls });
  else setStat(statusCell, meta.label, label, { state: meta.cls });

  // The Exile RR tab in the game switcher: its dot and a word for the status.
  const tabDot = $('hsTabDot');
  if (tabDot) {
    tabDot.className = 'hs-dot ' + meta.cls;
    $('hsTabState').textContent = meta.label;
  }

  document.querySelectorAll('[data-live-status]').forEach(badge => {
    badge.className = badge.className.replace(/\b(undetected|updating|detected)\b/g, '').trim() + ' ' + meta.cls;
    badge.querySelector('[data-live-status-text]').textContent = meta.label;
    badge.hidden = false;
  });
}

function statusUnknown() {
  if (live) live.hidden = true;
  const label = el('span', 'hh-fact-label');
  const link = el('a', null, 'Exile RR status');
  link.href = 'status.html';
  label.append(link);
  setStat(statusCell, 'See the status page', label, { big: false });
  document.querySelectorAll('[data-live-status]').forEach(b => { b.hidden = true; });
}

watchStatus(showStatus, statusUnknown);

/* ---- Reviews and Discord ---- */
const reviewsBox = $('htReviews');

function stars(n) {
  const box = el('span', 'ht-stars');
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', `${n} out of 5 stars`);
  box.textContent = '★'.repeat(n) + '☆'.repeat(5 - n);
  return box;
}

function when(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days < 1) return 'Today';
  if (days < 7) return days === 1 ? 'Yesterday' : `${days} days ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function reviewCard(r) {
  const card = el('figure', 'ht-card');
  const quote = el('blockquote', 'ht-text', r.text);
  const who = el('figcaption', 'ht-who');
  const avatar = el('span', 'ht-avatar', String(r.name || '?').slice(0, 2).toUpperCase());
  avatar.setAttribute('aria-hidden', 'true');
  let h = 0;
  for (const ch of String(r.name || '')) h = (h * 31 + ch.charCodeAt(0)) % 360;
  avatar.style.setProperty('--h', h);
  const meta = el('span', 'ht-meta');
  meta.append(el('strong', null, r.name), el('span', 'ht-verified', `Verified purchase · ${r.product}`), el('span', 'ht-when', when(r.createdAt)));
  who.append(avatar, meta);
  card.append(stars(r.stars), quote, who);
  return card;
}

function showReviews(reviews) {
  if (!reviewsBox) return;
  if (!reviews) { reviewsBox.hidden = true; return; }   // couldn't be read: say nothing rather than "no reviews"
  if (!reviews.count) {
    const empty = el('div', 'ht-empty');
    empty.append(
      el('strong', null, 'No reviews yet.'),
      el('span', null, 'Bought a key? Leave the first review in our Discord with your order number, and get a discount on your next order.')
    );
    reviewsBox.replaceChildren(empty);
    reviewsBox.classList.add('is-empty');
    return;
  }
  const score = el('div', 'ht-score');
  const big = el('p', 'ht-score-num');
  big.append(document.createTextNode(reviews.average.toFixed(1)), el('small', null, ' / 5'));
  const bars = el('ul', 'ht-bars');
  for (let s = 5; s >= 1; s--) {
    const n = reviews.perStar[s - 1] || 0;
    const row = el('li');
    const bar = el('span', 'ht-bar');
    bar.style.setProperty('--w', (reviews.count ? (n / reviews.count) * 100 : 0).toFixed(1) + '%');
    row.append(el('span', null, s + '★'), bar, el('span', null, number(n)));
    bars.append(row);
  }
  const link = el('a', 'text-link', 'Read them all in Discord');
  link.href = '/discord';
  link.target = '_blank';
  link.rel = 'noopener';
  score.append(el('p', 'ht-score-label', 'Customer rating'), big, stars(Math.round(reviews.average)),
    el('p', 'ht-score-label', 'From ' + plural(reviews.count, 'review', 'reviews')), bars, link);

  // The newest reviews with something to say, three at most.
  const cards = reviews.latest.filter(r => r.text && r.text.length >= 20).slice(0, 3).map(reviewCard);
  reviewsBox.replaceChildren(score, ...cards);
  reviewsBox.dataset.cards = String(cards.length);

  const cell = $('hhStatReviews');
  const label = el('span', 'hh-fact-label');
  const anchor = el('a', null, 'From ' + plural(reviews.count, 'review', 'reviews'));
  anchor.href = '#reviews';
  label.append(anchor);
  setStat(cell, [reviews.average.toFixed(1), small(' / 5')], label);
}

function showDiscord(discord) {
  if (!discord || !Number.isFinite(discord.members)) return;
  const counts = $('htDiscordCounts');
  if (counts) {
    counts.replaceChildren();
    if (Number.isFinite(discord.online)) {
      const online = el('span', 'ht-online', number(discord.online) + ' online');
      counts.append(online);
    }
    counts.append(el('span', null, plural(discord.members, 'member', 'members')));
    counts.hidden = false;
  }
  const label = el('span', 'hh-fact-label');
  const a = el('a', null, 'Discord members');
  a.href = '/discord';
  a.target = '_blank';
  a.rel = 'noopener';
  label.append(a);
  setStat($('hhStatDiscord'), number(discord.members), label);
}

fetch('/api/community', { headers: { accept: 'application/json' } })
  .then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
  .then(data => { showReviews(data.reviews); showDiscord(data.discord); })
  .catch(() => {
    // Without the numbers the band still invites people to Discord; the review cards just go.
    if (reviewsBox) reviewsBox.hidden = true;
  });
