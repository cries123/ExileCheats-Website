/* ============================================================
   Exile Cheats — the customer's own profile, inside the dashboard
   (dashboard.html#profile). Two tabs:
     Profile   who they are here: member since, badges, a few numbers,
               linking their Discord (/link code:…), their reviews
     Settings  username, password reset, deleting the account
               (what account.html used to show once signed in)
   Everything comes from /api/me (`profile`, keys, orders) and the
   session. Text from the server is only ever set through esc().
   ============================================================ */
const DAY = 86400000;

export function createProfile({ $, esc, api, dayDate, count, sendPasswordReset, deleteAccount, reload, isPreview }) {
  let tab = 'profile';
  let linkCode = null;          // { code, expiresAt } while one is waiting to be typed in Discord
  let linkTimer = null;
  let note = null;              // { text, isError } under the Discord card or the settings forms
  let last = null;              // the arguments of the last render, to draw again

  const hue = (name) => { let h = 0; for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
  const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
  const noteHtml = () => note ? `<p class="${note.isError ? 'form-error' : 'form-note'}" role="${note.isError ? 'alert' : 'status'}">${esc(note.text)}</p>` : '';

  function discordCard(profile) {
    const d = profile.discord;
    if (d) {
      return `
        <div class="pf-card pf-discord glass-card">
          <h3>Discord</h3>
          <p>Linked to <strong>${esc(d.name)}</strong>${d.linkedAt ? ` since ${esc(dayDate(d.linkedAt))}` : ''}.</p>
          <button type="button" class="btn btn-ghost btn-sm" data-pf="unlink">Unlink</button>
          ${noteHtml()}
        </div>`;
    }
    if (linkCode) {
      const left = Math.max(0, Date.parse(linkCode.expiresAt) - Date.now());
      const mm = Math.floor(left / 60000);
      const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, '0');
      return `
        <div class="pf-card pf-discord glass-card">
          <h3>Link your Discord</h3>
          <p>In our Discord server, type this command:</p>
          <div class="pf-code"><code>/link code:${esc(linkCode.code)}</code><button type="button" class="tool-btn" data-copy="/link code:${esc(linkCode.code)}">Copy</button></div>
          <p class="pf-muted" id="pfCountdown">${left ? `The code works for ${mm}:${ss} more.` : 'The code has run out. Get a new one.'}</p>
          <div class="pf-actions">
            <button type="button" class="btn btn-primary btn-sm" data-pf="linked">I’ve typed it</button>
            <button type="button" class="btn btn-ghost btn-sm" data-pf="code">New code</button>
            <a href="/discord" class="btn btn-ghost btn-sm" target="_blank" rel="noopener">Open Discord</a>
          </div>
          ${noteHtml()}
        </div>`;
    }
    return `
      <div class="pf-card pf-discord glass-card">
        <h3>Link your Discord</h3>
        <p>Show your Discord name on your profile and get your reviews tied to this account.</p>
        <button type="button" class="btn btn-discord btn-sm" data-pf="code">Link Discord</button>
        ${noteHtml()}
      </div>`;
  }

  function profileTab({ session, profile, keys, orders, owned }) {
    const since = profile.createdAt ? Date.parse(profile.createdAt) : NaN;
    const days = Number.isFinite(since) ? Math.max(0, Math.floor((Date.now() - since) / DAY)) : null;
    const active = keys.filter(k => k.state === 'active').length;
    const reviews = profile.reviews.length
      ? profile.reviews.map(r => `
          <li class="pf-review">
            <span class="pf-stars" aria-label="${r.stars} out of 5 stars">${stars(r.stars)}</span>
            <p>${esc(r.text)}</p>
            <span class="pf-muted">${esc(r.product)}${r.createdAt ? ' · ' + esc(dayDate(r.createdAt)) : ''}</span>
          </li>`).join('')
      : `<li class="pf-muted">No reviews yet. Bought a key? Leave one in our Discord with <code>/feedback</code> and get a discount on your next order.</li>`;

    return `
      <div class="pf-numbers">
        <div class="pf-num glass-card"><strong>${owned}</strong><span>${owned === 1 ? 'Game' : 'Games'}</span></div>
        <div class="pf-num glass-card"><strong class="${active ? 'is-green' : ''}">${active}</strong><span>Active ${active === 1 ? 'key' : 'keys'}</span></div>
        <div class="pf-num glass-card"><strong>${days == null ? '—' : days}</strong><span>Days as a member</span></div>
        <div class="pf-num glass-card"><strong>${orders.length}</strong><span>${orders.length === 1 ? 'Order' : 'Orders'}</span></div>
      </div>
      <div class="pf-cols">
        <div class="pf-card glass-card">
          <h3>Your reviews</h3>
          <ul class="pf-reviews">${reviews}</ul>
        </div>
        ${discordCard(profile)}
      </div>
`;
  }

  function badgesHtml({ profile, orders }) {
    const buyer = orders.some(o => o.status === 'delivered' && Number(o.price) > 0);
    return [
      '<span class="pf-badge">Email confirmed</span>',
      profile.discord ? `<span class="pf-badge is-discord">Discord · ${esc(profile.discord.name)}</span>` : '',
      buyer ? '<span class="pf-badge is-green">Verified buyer</span>' : '',
      profile.reviewCount ? `<span class="pf-badge is-gold">${esc(count(profile.reviewCount, 'review', 'reviews'))} · ${'★'.repeat(Math.round(profile.reviewAverage))}</span>` : ''
    ].join('');
  }

  function settingsTab({ session }) {
    return `
      <div class="pf-settings">
        <div class="pf-card glass-card">
          <h3>Account</h3>
          <dl class="pf-facts">
            <div><dt>Username</dt><dd>${esc(session.name)}</dd></div>
            <div><dt>Email</dt><dd>${esc(session.email)}</dd></div>
          </dl>
          <a href="forum-user.html?u=${encodeURIComponent(session.uid)}" class="btn btn-ghost btn-sm">Your forum profile</a>
        </div>
        <div class="pf-card glass-card">
          <h3>Password</h3>
          <p>We email you a link to choose a new password.</p>
          <button type="button" class="btn btn-ghost btn-sm" data-pf="password">Email me a reset link</button>
        </div>
        <form class="pf-card pf-danger glass-card" data-pf-form="delete" novalidate>
          <h3>Delete your account</h3>
          <p>This deletes your account, your keys on this site and your forum profile. Orders stay in our records without your name. It can’t be undone.</p>
          <label class="sr-only" for="pfDeletePassword">Your password</label>
          <input type="password" id="pfDeletePassword" placeholder="Type your password to confirm" autocomplete="current-password">
          <button type="submit" class="btn btn-sm pf-delete">Delete my account</button>
        </form>
        ${noteHtml()}
      </div>`;
  }

  function render(args) {
    last = args;
    const { session, profile } = args;
    const name = session.name || 'Member';
    const since = profile.createdAt ? dayDate(profile.createdAt) : '';
    $('profileBody').innerHTML = `
      <div class="pf-hero glass-card">
        <div class="pf-cover" aria-hidden="true"></div>
        <div class="pf-head">
          <span class="pf-avatar" style="--h:${hue(name)}" aria-hidden="true">${esc(name.slice(0, 2).toUpperCase())}</span>
          <div class="pf-id">
            <h2>${esc(name)}</h2>
            <p>${since ? `Member since ${esc(since)}` : 'Member'}</p>
            <div class="pf-badges">${badgesHtml(args)}</div>
          </div>
        </div>
        <div class="pf-tabs" role="tablist" aria-label="Profile">
          <button type="button" role="tab" class="pf-tab${tab === 'profile' ? ' is-on' : ''}" aria-selected="${tab === 'profile'}" data-pf-tab="profile">Profile</button>
          <button type="button" role="tab" class="pf-tab${tab === 'settings' ? ' is-on' : ''}" aria-selected="${tab === 'settings'}" data-pf-tab="settings">Settings</button>
        </div>
      </div>
      <div class="pf-panel" role="tabpanel">${tab === 'profile' ? profileTab(args) : settingsTab(args)}</div>`;
  }

  const redraw = () => { if (last) render(last); };

  function tick() {
    clearInterval(linkTimer);
    linkTimer = setInterval(() => {
      const box = document.getElementById('pfCountdown');
      if (!box || !linkCode) { clearInterval(linkTimer); return; }
      const left = Math.max(0, Date.parse(linkCode.expiresAt) - Date.now());
      box.textContent = left ? `The code works for ${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')} more.` : 'The code has run out. Get a new one.';
      if (!left) clearInterval(linkTimer);
    }, 1000);
  }

  // One set of listeners for the page; the HTML is redrawn freely.
  document.addEventListener('click', async (e) => {
    const tabBtn = e.target.closest('[data-pf-tab]');
    if (tabBtn) { tab = tabBtn.dataset.pfTab; note = null; redraw(); return; }
    const btn = e.target.closest('[data-pf]');
    if (!btn || !last) return;
    const what = btn.dataset.pf;
    btn.disabled = true;
    note = null;
    try {
      if (what === 'code') {
        linkCode = await api('discord-link', { action: 'code' });
        redraw();
        tick();
        return;
      }
      if (what === 'linked') {
        await reload();
        if (last.profile.discord) { linkCode = null; note = { text: 'Discord linked.', isError: false }; }
        else note = { text: 'Not linked yet. Type the command in our Discord, then press this again.', isError: true };
      }
      if (what === 'unlink') {
        await api('discord-link', { action: 'unlink' });
        await reload();
        note = { text: 'Discord unlinked.', isError: false };
      }
      if (what === 'password') {
        await sendPasswordReset(last.session.email);
        note = { text: `Reset link sent to ${last.session.email}. It can take a minute to arrive.`, isError: false };
      }
    } catch (err) {
      note = { text: (err && err.message) || 'Something went wrong. Try again.', isError: true };
    }
    redraw();
  });

  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-pf-form="delete"]');
    if (!form) return;
    e.preventDefault();
    const password = form.querySelector('input[type=password]').value;
    if (!password) { note = { text: 'Type your password to confirm.', isError: true }; redraw(); return; }
    if (!confirm('Delete your account for good? This can’t be undone.')) return;
    try {
      await deleteAccount(password);
      window.location.href = 'index.html' + (isPreview ? '?preview=1' : '');
    } catch (err) {
      note = { text: (err && err.message) || 'Your account couldn’t be deleted. Try again.', isError: true };
      redraw();
    }
  });

  return {
    render,
    /* After /api/me answered again: draw with the new data, keeping the tab and any code. */
    update(args) { if (args.profile && args.profile.discord) linkCode = null; render(args); },
    forget() { tab = 'profile'; linkCode = null; note = null; last = null; clearInterval(linkTimer); }
  };
}
