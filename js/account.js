/* ============================================================
   Exile Cheats — the account page (account.html).
   Sign in, create an account, confirm the email address, choose a
   new password from an emailed link, and manage or delete the
   account. The links in our emails land here:
     account.html?mode=verifyEmail&oobCode=…
     account.html?mode=resetPassword&oobCode=…
   ============================================================ */
import {
  isPreview, watchSession, signUp, signIn, signOutUser, chooseName, sendPasswordReset, getProfile,
  refreshSession, sendVerification, applyEmailAction, deleteAccount
} from './forum-data.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const errorText = (e) => (e && e.message) || 'Something went wrong. Try again.';
const dayDate = (date) => date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

// ---- Where to go afterwards: only a page of this site, never an outside address ----
const NEXT_PATTERN = /^[a-z0-9-]+\.html(\?[^#]*)?$/i;
const safeNext = (value) => (typeof value === 'string' && NEXT_PATTERN.test(value) ? value : null);
let next = safeNext(params.get('next'));

/* The confirmation link opens in a new tab without `next`, so the page someone was
   heading for is remembered in this browser for a day and picked up again there. */
const NEXT_KEY = 'exile:accountNext';
const DAY = 86400000;
function rememberNext() {
  if (next) localStorage.setItem(NEXT_KEY, JSON.stringify({ next, at: Date.now() }));
}
function recallNext() {
  try {
    const saved = JSON.parse(localStorage.getItem(NEXT_KEY));
    return saved && Date.now() - saved.at < DAY ? safeNext(saved.next) : null;
  } catch (e) {
    return null; // not ours or unreadable: there is nowhere to go back to
  }
}
const forgetNext = () => localStorage.removeItem(NEXT_KEY);

// ---- What the address asked for ----
const oobCode = params.get('oobCode') || '';
const isDeadLink = (err) => /action-code/.test((err && err.code) || '');

function stripActionFromAddress() {
  const clean = new URLSearchParams(window.location.search);
  ['mode', 'oobCode', 'apiKey', 'lang', 'continueUrl'].forEach(key => clean.delete(key));
  const query = clean.toString();
  history.replaceState(null, '', window.location.pathname + (query ? '?' + query : ''));
}

// ---- State ----
let me;                  // undefined until the first answer, then null or the session
let flow = null;         // 'confirming' | 'confirmed' | 'checking' | 'reset' | 'leaving' | null
let actedHere = false;   // only send people onward after something they did on this page
let confirmedEmail = '';
if (oobCode && params.get('mode') === 'verifyEmail') flow = 'confirming';
if (oobCode && params.get('mode') === 'resetPassword') flow = 'checking';

let sessionKnown;
const sessionReady = new Promise(resolve => { sessionKnown = resolve; });

// ---- Views ----
const PANELS = ['loading', 'signedOut', 'needName', 'verify', 'working', 'confirmed', 'resetPassword'];
function show(id) {
  PANELS.forEach(panel => { $(panel).hidden = panel !== id; });
  $('panel').hidden = id === 'overview';
  $('overview').hidden = id !== 'overview';
  $('banner').classList.toggle('acct-narrow', id !== 'overview');
}

let bannerAction = null;
function banner(text, { isError = false, action = '', onAction = null } = {}) {
  $('bannerText').textContent = text;
  $('banner').classList.toggle('is-error', isError);
  $('bannerAction').textContent = action;
  $('bannerAction').hidden = !action;
  bannerAction = onAction;
  $('banner').hidden = false;
}
function clearBanner() {
  $('banner').hidden = true;
  bannerAction = null;
}
$('bannerAction').addEventListener('click', () => {
  const act = bannerAction;
  clearBanner();
  if (act) act();
});

function selectTab(which) {
  $('tabSignIn').setAttribute('aria-selected', String(which === 'in'));
  $('tabCreate').setAttribute('aria-selected', String(which === 'create'));
  $('signInForm').hidden = which !== 'in';
  $('createForm').hidden = which !== 'create';
  $('authTitle').textContent = which === 'create' ? 'Create your account' : 'Sign in';
  $('authLead').textContent = which === 'create'
    ? 'One account for the whole site: buying, your keys, downloads, HWID resets and the forum.'
    : 'Use the email and password of your Exile Cheats account.';
}

const withNext = (address) => address + (next ? '&next=' + encodeURIComponent(next) : '');

function render() {
  if (flow === 'reset') return show('resetPassword');
  if (flow === 'confirming' || flow === 'checking') return show('working');
  if (me === undefined) return show('loading');
  if (flow === 'confirmed') return renderConfirmed();
  if (flow === 'leaving') {            // signing out after a password change or a deletion
    if (me) return show('loading');
    flow = null;
  }
  if (!me) return show('signedOut');
  if (!me.name) return show('needName');
  if (!me.verified) return renderVerify();
  // Signing in, finishing sign-up or confirming here carries on to `next`, or to the dashboard.
  // Opening this page while already signed in (nothing done here) stays on the account page.
  if (actedHere) {
    forgetNext();
    window.location.href = next || 'dashboard.html';
    return;
  }
  // Signed in with nothing to do here: their account settings live on their profile now.
  window.location.replace('dashboard.html' + (isPreview ? '?preview=1' : '') + '#profile');
}

// ---- Signed out: sign in, create account, forgot password ----
async function run(form, errorBox, work) {
  const submit = form.querySelector('button[type="submit"]');
  errorBox.hidden = true;
  clearBanner();
  submit.disabled = true;
  try {
    await work();
  } catch (err) {
    errorBox.textContent = errorText(err);
    errorBox.hidden = false;
  }
  submit.disabled = false;
}

$('tabSignIn').addEventListener('click', () => selectTab('in'));
$('tabCreate').addEventListener('click', () => selectTab('create'));
if (params.get('mode') === 'create') selectTab('create');

$('signInForm').addEventListener('submit', (e) => {
  e.preventDefault();
  $('signInNote').hidden = true;
  run(e.target, $('signInError'), () => {
    const email = $('signInEmail').value.trim();
    const password = $('signInPassword').value;
    if (!email) throw new Error('Enter your email address.');
    if (!password) throw new Error('Enter your password.');
    actedHere = true;
    return signIn(email, password);
  });
});

$('createForm').addEventListener('submit', (e) => {
  e.preventDefault();
  run(e.target, $('createError'), async () => {
    const email = $('createEmail').value.trim();
    const password = $('createPassword').value;
    if (!email) throw new Error('Enter your email address.');
    if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
    actedHere = true;
    // The data layer checks the username rules and sends the "confirm your email" message itself.
    await signUp(email, password, $('createName').value);
    $('createPassword').value = '';
    if (me && !me.verified) {
      startCooldown();
      updateSendButton();
    }
  });
});

$('nameForm').addEventListener('submit', (e) => {
  e.preventDefault();
  run(e.target, $('nameError'), async () => {
    actedHere = true;
    await chooseName($('nameInput').value);
    await sendFirstLink();
  });
});

$('forgotBtn').addEventListener('click', async () => {
  const note = $('signInNote');
  const error = $('signInError');
  const email = $('signInEmail').value.trim();
  note.hidden = true;
  error.hidden = true;
  if (!email) {
    error.textContent = 'Type your email above first, then press this again.';
    error.hidden = false;
    $('signInEmail').focus();
    return;
  }
  $('forgotBtn').disabled = true;
  try {
    await sendPasswordReset(email);
  } catch (err) {
    // Whether the address has an account is never given away; anything else is a real problem to show.
    if (!/user-not-found/.test((err && err.code) || '')) {
      error.textContent = errorText(err);
      error.hidden = false;
      $('forgotBtn').disabled = false;
      return;
    }
  }
  $('forgotBtn').disabled = false;
  note.textContent = 'If that address has an account, a reset link is on its way.';
  note.hidden = false;
  if (isPreview) {
    $('previewResetLink').href = withNext('account.html?mode=resetPassword&oobCode=preview');
    $('previewResetLink').hidden = false;
  }
});

document.querySelectorAll('[data-sign-out]').forEach(btn => btn.addEventListener('click', () => {
  actedHere = false;
  clearBanner();
  signOutUser();
}));

// ---- Confirm your email ----
const COOLDOWN_MS = 60000;
const sentKey = (uid) => 'exile:verifySent:' + uid;
let cooldownTimer = null;
let sending = false;

function cooldownLeft() {
  if (!me) return 0;
  const sentAt = Number(sessionStorage.getItem(sentKey(me.uid))) || 0;
  return Math.max(0, Math.ceil((sentAt + COOLDOWN_MS - Date.now()) / 1000));
}

function updateSendButton() {
  clearTimeout(cooldownTimer);
  const left = cooldownLeft();
  const btn = $('verifySendBtn');
  btn.disabled = sending || left > 0;
  btn.textContent = left > 0 ? `Send again in ${left}s` : 'Send the link again';
  if (left > 0) cooldownTimer = setTimeout(updateSendButton, 1000);
}

function startCooldown() {
  if (me) sessionStorage.setItem(sentKey(me.uid), String(Date.now()));
}

/* `first` is the send nobody pressed a button for (an older account that has just picked its
   username). If a link went out a moment ago the server answers `rate-limited`, which then
   just means "it's on its way". */
async function sendLink({ first = false } = {}) {
  const note = $('verifyNote');
  const error = $('verifyError');
  note.hidden = true;
  error.hidden = true;
  sending = true;
  updateSendButton();
  try {
    await sendVerification();
    startCooldown();
    if (!first && me) {
      note.textContent = `Link sent to ${me.email}.`;
      note.hidden = false;
    }
  } catch (err) {
    const tooSoon = err && err.code === 'rate-limited';
    if (tooSoon) startCooldown();
    if (!(tooSoon && first)) {
      error.textContent = first
        ? `The confirmation email couldn’t be sent. ${errorText(err)} Press “Send the link again”.`
        : errorText(err);
      error.hidden = false;
    }
  }
  sending = false;
  updateSendButton();
}

// Sign-up sends the first link itself. An account from before usernames never got one: send it now.
async function sendFirstLink() {
  if (me && me.name && !me.verified) await sendLink({ first: true });
}

$('verifySendBtn').addEventListener('click', () => sendLink());

$('verifyDoneBtn').addEventListener('click', async () => {
  const error = $('verifyError');
  $('verifyNote').hidden = true;
  error.hidden = true;
  $('verifyDoneBtn').disabled = true;
  try {
    await refreshSession();           // the session watcher moves the page on if it is confirmed now
    if (me && !me.verified) {
      error.textContent = `Not confirmed yet. Open the link in the email we sent to ${me.email}, then press this again.`;
      error.hidden = false;
    }
  } catch (err) {
    error.textContent = errorText(err);
    error.hidden = false;
  }
  $('verifyDoneBtn').disabled = false;
});

// Coming back to this tab after opening the link in another one: check without being asked.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || flow || !me || !me.name || me.verified) return;
  refreshSession().catch(() => { /* the button on the page does the same and reports problems */ });
});

function renderVerify() {
  $('verifyEmail').textContent = me.email;
  rememberNext();
  $('previewVerifyLink').href = withNext('account.html?mode=verifyEmail&oobCode=preview');
  $('previewVerifyLink').hidden = !isPreview;
  updateSendButton();
  show('verify');
}

// ---- Arriving from the "confirm your email" link ----
async function confirmEmail() {
  flow = 'confirming';
  render();

  let result;
  try {
    result = await applyEmailAction('verifyEmail', oobCode);
  } catch (err) {
    await sessionReady;
    flow = null;
    if (isDeadLink(err)) {
      stripActionFromAddress();
      // A link that was already used leaves the address confirmed: look before saying it failed.
      if (me && !me.verified) await refreshSession().catch(() => { /* judged on what we know */ });
      if (me && me.verified) {
        banner('That link was already used. Your email is confirmed.');
      } else if (me) {
        banner('That confirmation link has expired or was already used. Send a new one below.', { isError: true });
      } else {
        banner('That confirmation link has expired or was already used. Sign in to get a new one.', { isError: true });
      }
    } else {
      banner(errorText(err), { isError: true, action: 'Try again', onAction: confirmEmail });
    }
    render();
    return;
  }

  stripActionFromAddress();
  await sessionReady;
  if (me) {
    // The address is confirmed either way; if this fails the tab catches up on its next load.
    await refreshSession().catch(() => {});
  }
  confirmedEmail = (result && result.email) || '';
  flow = 'confirmed';
  render();
}

function renderConfirmed() {
  const target = next || recallNext() || 'dashboard.html';
  $('confirmedText').textContent = confirmedEmail
    ? `${confirmedEmail} is confirmed. Your account is ready to use.`
    : 'Your account is ready to use.';
  $('confirmedContinue').href = target;
  $('confirmedContinue').hidden = !me;
  $('confirmedSignIn').hidden = Boolean(me);
  show('confirmed');
}

$('confirmedContinue').addEventListener('click', forgetNext);

$('confirmedSignIn').addEventListener('click', () => {
  next = next || recallNext() || 'dashboard.html';
  if (confirmedEmail) $('signInEmail').value = confirmedEmail;
  flow = null;
  selectTab('in');
  render();
  $(confirmedEmail ? 'signInPassword' : 'signInEmail').focus();
});

// ---- Arriving from the "reset your password" link ----
async function deadResetLink() {
  stripActionFromAddress();
  await sessionReady;
  flow = null;
  banner(me
    ? 'That reset link has expired or was already used. Send a new one from the Password section below.'
    : 'That reset link has expired or was already used. Type your email and press “Forgot your password?” to get a new one.',
  { isError: true });
  render();
}

// Without a new password the data layer only checks the link and says whose account it is for.
async function checkResetLink() {
  $('workingTitle').textContent = 'Checking your link';
  let result;
  try {
    result = await applyEmailAction('resetPassword', oobCode);
  } catch (err) {
    if (isDeadLink(err)) return deadResetLink();
    // Anything else (no connection, say) is reported when the form is sent.
  }
  if (result && result.email) $('resetIntro').textContent = `Type the new password for ${result.email} twice.`;
  flow = 'reset';
  render();
  $('resetNew').focus();
}

$('resetForm').addEventListener('submit', (e) => {
  e.preventDefault();
  run(e.target, $('resetError'), async () => {
    const password = $('resetNew').value;
    if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
    if (password !== $('resetAgain').value) throw new Error('The two passwords don’t match. Type them again.');

    let result;
    try {
      result = await applyEmailAction('resetPassword', oobCode, password);
    } catch (err) {
      if (!isDeadLink(err)) throw err;
      return deadResetLink();
    }

    stripActionFromAddress();
    $('resetNew').value = '';
    $('resetAgain').value = '';
    if (result && result.email) $('signInEmail').value = result.email;
    selectTab('in');
    banner('Password changed. Sign in with it now.');
    actedHere = false;
    flow = 'leaving';
    render();
    // The new password ends every older sign-in, so this browser signs out too.
    await sessionReady;
    if (me) await signOutUser();
    render();
  });
});

$('resetCancel').addEventListener('click', () => {
  stripActionFromAddress();
  flow = null;
  render();
});

// ---- Signed in and confirmed: the account itself ----
let sinceFor = null;

function renderOverview() {
  $('factName').textContent = me.name;
  $('factEmail').textContent = me.email;
  $('profileLink').href = 'forum-user.html?u=' + encodeURIComponent(me.uid);

  if (sinceFor !== me.uid) {
    const uid = me.uid;
    sinceFor = uid;
    $('factSinceRow').hidden = true;
    getProfile(uid).then(profile => {
      if (!me || me.uid !== uid || !profile || !profile.createdAt) return;
      $('factSince').textContent = dayDate(profile.createdAt);
      $('factSinceRow').hidden = false;
    });
  }
  show('overview');
}

$('passwordBtn').addEventListener('click', async () => {
  const note = $('passwordNote');
  const error = $('passwordError');
  note.hidden = true;
  error.hidden = true;
  $('passwordBtn').disabled = true;
  try {
    await sendPasswordReset(me.email);
    note.textContent = `Reset link sent to ${me.email}. It can take a minute to arrive.`;
    note.hidden = false;
    if (isPreview) {
      $('previewResetLink2').href = withNext('account.html?mode=resetPassword&oobCode=preview');
      $('previewResetLink2').hidden = false;
    }
  } catch (err) {
    error.textContent = errorText(err);
    error.hidden = false;
  }
  $('passwordBtn').disabled = false;
});

$('deleteForm').addEventListener('submit', (e) => {
  e.preventDefault();
  run(e.target, $('deleteError'), async () => {
    const password = $('deletePassword').value;
    if (!password) throw new Error('Type your password to confirm.');
    await deleteAccount(password);
    $('deletePassword').value = '';
    forgetNext();
    actedHere = false;
    banner('Your account has been deleted.');
    flow = 'leaving';
    render();
  });
});

// ---- Start ----
$('previewBanner').hidden = !isPreview;
render();

watchSession((session) => {
  const wasUnconfirmed = Boolean(me && !me.verified);
  me = session;
  sessionKnown();
  // Confirming the address while this page is open counts as something done here: carry on to `next`.
  if (wasUnconfirmed && me && me.verified && !flow) {
    actedHere = true;
    if (!next) banner('Email confirmed.');
  }
  render();
});

if (flow === 'confirming') confirmEmail();
if (flow === 'checking') checkResetLink();
