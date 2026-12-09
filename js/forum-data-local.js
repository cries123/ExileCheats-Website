/* ============================================================
   Exile Cheats — forum and account backend: preview mode.
   Only ever loaded on localhost with ?preview=1 (see forum-data.js).
   Everything is kept in this browser's localStorage, nothing is
   sent anywhere, and passwords are not stored at all. It follows
   the same rules as the real site so the pages behave the same.
   In preview:
     • an email starting with "staff@" signs in as the owner (everything);
     • "support@", "mod@" and "manager@" sign in as staff with the
       Support, Moderator or Manager role (js/staff-permissions.js);
     • an email starting with "new@" is an account whose address
       is not confirmed yet, until applyEmailAction('verifyEmail', …)
       is called (any code works); every other account is confirmed;
     • no email is sent, and any password is accepted.
   The first visit fills it with sample threads; to start again,
   run localStorage.removeItem('exile:forumPreviewData:v3').
   ============================================================ */
import {
  ForumError, PAGE_SIZE, POST_GAP_SECONDS, EDIT_GAP_SECONDS, SEARCH_MAX,
  checkName, checkThread, checkBody, keywordsOf, threadMatches
} from './forum-shared.js';
import { PERMISSIONS, DEFAULT_ROLES } from './staff-permissions.js';
import { watchPreviewChat } from './chat-preview-store.js';

// Preview staff: the start of the email picks the role.
const PREVIEW_ROLE = { 'support@': 'support', 'mod@': 'moderator', 'manager@': 'manager' };
function previewPermissions(email) {
  const lower = email.toLowerCase();
  if (staffEmail(lower)) return [...PERMISSIONS];
  const start = Object.keys(PREVIEW_ROLE).find(prefix => lower.startsWith(prefix));
  const role = start && DEFAULT_ROLES.find(r => r.id === PREVIEW_ROLE[start]);
  return role ? [...role.permissions] : [];
}

const STORE_KEY = 'exile:forumPreviewData:v3';
const SESSION_KEY = 'exile:forumPreviewUser';
const MAIL_KEY = 'exile:forumPreviewMail';   // { verify, reset }: who the last pretend emails went to

const newId = () => Math.random().toString(36).slice(2, 12);
const uidFor = (email) => 'u_' + email.toLowerCase().replace(/[^a-z0-9]/g, '_');
const staffEmail = (email) => email.toLowerCase().startsWith('staff@');
const startsUnverified = (email) => email.toLowerCase().startsWith('new@');

// ---- Sample content for a first look ----
function seed() {
  const now = Date.now();
  const MIN = 60000, DAY = 86400000;
  const data = { users: {}, threads: {}, posts: {}, bans: {}, verified: {} };

  const user = (email, name, daysAgo) => {
    const uid = uidFor(email);
    data.users[uid] = { name, staff: staffEmail(email), postCount: 0, createdAt: now - daysAgo * DAY, lastPostAt: 0 };
    return uid;
  };
  const staff = user('staff@example.test', 'Exile_Staff', 120);
  const owl = user('nightowl@example.test', 'nightowl', 41);
  const vault = user('vault@example.test', 'vault_runner', 12);
  const quiet = user('member@example.test', 'quietstep', 3);

  const thread = (section, uid, title, body, minsAgo, flags = {}) => {
    const id = newId();
    const at = now - minsAgo * MIN;
    const u = data.users[uid];
    data.threads[id] = {
      id, section, title, body, keywords: keywordsOf(title), authorId: uid, authorName: u.name, staff: u.staff,
      createdAt: at, editedAt: null, lastPostAt: at, lastPostName: u.name, replyCount: 0,
      pinned: false, locked: false, solved: false, ...flags
    };
    u.postCount += 1;
    return id;
  };
  const reply = (threadId, uid, body, minsAgo) => {
    const id = newId();
    const at = now - minsAgo * MIN;
    const u = data.users[uid];
    const t = data.threads[threadId];
    data.posts[id] = { id, threadId, body, authorId: uid, authorName: u.name, staff: u.staff, createdAt: at, editedAt: null };
    t.replyCount += 1;
    if (at > t.lastPostAt) { t.lastPostAt = at; t.lastPostName = u.name; }
    u.postCount += 1;
  };

  thread('news', staff, 'Forum rules: read before posting',
    'Welcome to the Exile forum.\n\n1. Be civil. Argue about settings, not about people.\n2. No selling, trading or advertising.\n3. Never post your license key, HWID or order details. Staff will not ask for them here.\n4. One thread per problem, in the section it belongs to.\n\nBreaking these gets posts removed and accounts banned.',
    60 * 24 * 30, { pinned: true, locked: true });

  const release = thread('news', staff, 'Exile RR 1.4 is out',
    'New in this build:\n\n- Loot filter presets you can switch with one key\n- Radar redraws faster on the large maps\n- Fixed the menu not saving its position\n\nRestart the loader to get the update. Check the status page before you play.',
    60 * 26, { pinned: true });
  reply(release, owl, 'The presets are exactly what I wanted. Thanks.', 60 * 25);
  reply(release, vault, 'Menu position finally sticks. Updated without problems.', 60 * 20);

  const radar = thread('rr-general', owl, 'Radar range: 150m or 300m?',
    'I keep it at 150m indoors and flip to 300m on the open maps.\n\nWhat does everyone else run?', 60 * 9);
  reply(radar, vault, '300m everywhere. I would rather see too much than get surprised.', 60 * 8);
  reply(radar, staff, 'Range costs nothing in performance. The smaller setting only keeps the radar readable when a lobby is crowded.', 60 * 7);
  reply(radar, owl, '> Exile_Staff wrote:\n> Range costs nothing in performance.\n\nGood to know, I assumed it did.', 60 * 6);

  const maps = thread('rr-general', vault, 'Which maps do you run most?',
    'Trying to work out where the good loot routes are. Post your map and the route you take.', 60 * 24 * 4);
  const lines = [
    'Docks, east warehouse first, then the cranes.',
    'Bank district. Short runs, lots of T3.',
    'Docks is too crowded for me, I stay on the rail yard.',
    'Rail yard, north tunnel in and the service road out.',
    'Bank district at night is the quietest lobby I get.',
    'Museum. Slow, but the exotic spawns are worth it.'
  ];
  for (let i = 0; i < 26; i++) {
    reply(maps, [owl, quiet, vault][i % 3], lines[i % lines.length], 60 * 24 * 4 - (i + 1) * 180);
  }

  const colours = thread('rr-configs', owl, 'Clean ESP colours for night maps',
    'These stay readable on the dark maps without lighting up the whole screen:\n\n```\ncrew    = #22D3EE\ncops    = #F59E0B\nloot_t3 = #E879F9\nexotic  = #FACC15\n```\n\nBox ESP on, skeleton off, distance labels under 100m only.', 60 * 24 * 2);
  reply(colours, quiet, 'Copied these, much easier on the eyes than the defaults.', 60 * 24 * 2 - 90);
  reply(colours, vault, 'Amber for cops is a good call. I had them red and kept mixing them up with loot.', 60 * 30);

  const twoPcs = thread('presale', quiet, 'Does a 1-day key work on two PCs?',
    'I play on a desktop and a laptop. Can one key be used on both?', 60 * 24 * 3 - 30, { solved: true });
  reply(twoPcs, staff, 'A key locks to the first PC it runs on. You get one free HWID reset from the dashboard, which moves it to another machine, but it cannot run on both at once.', 60 * 24 * 3 - 60);
  reply(twoPcs, quiet, 'Clear, thanks.', 60 * 24 * 3 - 80);

  const hwid = thread('support', vault, 'Loader says HWID mismatch after a new GPU',
    'Swapped my graphics card yesterday and now the loader refuses my key with "HWID mismatch".', 60 * 50, { solved: true });
  reply(hwid, staff, 'New hardware changes the ID the key is locked to. Open the dashboard, enter your key and use "Reset HWID", then start the loader again.', 60 * 49);
  reply(hwid, vault, 'That fixed it.', 60 * 48);

  const borderless = thread('support', quiet, 'Menu does not open in borderless',
    'Insert does nothing when the game is in borderless windowed. Fullscreen works.\n\nWindows 11, loader started as administrator.', 35);
  reply(borderless, owl, 'Same here until I turned off the Xbox Game Bar overlay. Worth a try: https://support.xbox.com/', 20);

  return data;
}

const load = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORE_KEY));
    if (stored) return stored;
  } catch (e) { /* fall through to a fresh copy */ }
  const fresh = seed();
  save(fresh);
  return fresh;
};
function save(data) { localStorage.setItem(STORE_KEY, JSON.stringify(data)); }

const date = (ms) => (ms ? new Date(ms) : null);
const threadOut = (t) => ({ ...t, createdAt: date(t.createdAt), editedAt: date(t.editedAt), solvedAt: date(t.solvedAt), lastPostAt: date(t.lastPostAt) });
const postOut = (p) => ({ ...p, createdAt: date(p.createdAt), editedAt: date(p.editedAt) });
const profileOut = (uid, u) => ({ uid, name: u.name, staff: !!u.staff, postCount: u.postCount || 0, createdAt: date(u.createdAt) });

// ---- Session ----
const listeners = new Set();

function currentSession() {
  const email = sessionStorage.getItem(SESSION_KEY);
  if (!email) return null;
  const uid = uidFor(email);
  const data = load();
  const user = data.users[uid];
  const owner = staffEmail(email);
  const permissions = previewPermissions(email);
  return {
    uid,
    email,
    name: user ? user.name : null,
    owner,
    permissions,
    isStaff: permissions.includes('forum.moderate'),
    banned: !!data.bans[uid],
    verified: owner || !startsUnverified(email) || !!(data.verified && data.verified[uid])
  };
}

// Who the last pretend "confirm your email" and "reset your password" messages went to.
const mailNotes = () => {
  try {
    return JSON.parse(sessionStorage.getItem(MAIL_KEY)) || {};
  } catch (e) {
    return {};
  }
};
const noteMail = (kind, email) => sessionStorage.setItem(MAIL_KEY, JSON.stringify({ ...mailNotes(), [kind]: email }));

const emit = () => listeners.forEach(cb => cb(currentSession()));

export function watchSession(cb) {
  listeners.add(cb);
  cb(currentSession());
  return () => listeners.delete(cb);
}

function requireSession() {
  const me = currentSession();
  if (!me) throw new ForumError('forum/signed-out', 'Sign in to do that.');
  if (!me.name) throw new ForumError('forum/no-name', 'Choose a username first.');
  if (me.banned) throw new ForumError('forum/banned', 'Your account is banned from posting.');
  if (!me.verified) {
    throw new ForumError('forum/unverified', `Confirm your email before posting. We sent a link to ${me.email}.`);
  }
  return me;
}

function requireStaff() {
  const me = currentSession();
  if (!me || !me.isStaff) throw new ForumError('permission-denied', 'Only staff can do that.');
  return me;
}

const mayBan = (me) => !!(me && me.permissions.includes('forum.ban'));
function requireBanner() {
  const me = currentSession();
  if (!mayBan(me)) throw new ForumError('permission-denied', 'Only staff can do that.');
  return me;
}

function checkPace(me, data) {
  if (me.owner) return;   // as in the rules: only the owner skips the wait between posts
  const wait = Math.ceil(((data.users[me.uid].lastPostAt || 0) + POST_GAP_SECONDS * 1000 - Date.now()) / 1000);
  if (wait > 0) {
    throw new ForumError('forum/too-fast', `You’re posting too fast. Try again in ${wait} second${wait === 1 ? '' : 's'}.`);
  }
}

// The same wait the real rules ask for between two edits (or two flips of "solved") of one post.
function checkChangePace(me, lastChange) {
  if (me.isStaff) return;
  const wait = Math.ceil(((lastChange || 0) + EDIT_GAP_SECONDS * 1000 - Date.now()) / 1000);
  if (wait > 0) {
    throw new ForumError('forum/too-fast', `You just changed this. Try again in ${wait} second${wait === 1 ? '' : 's'}.`);
  }
}

function countPost(me, data, now) {
  data.users[me.uid].postCount = (data.users[me.uid].postCount || 0) + 1;
  data.users[me.uid].lastPostAt = now;
}

function checkEmail(email) {
  const clean = String(email || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) throw new ForumError('auth/invalid-email', 'Enter a valid email address.');
  return clean;
}

function takeName(uid, name, isStaff, owner = isStaff) {
  const clean = checkName(name, { isStaff: owner });
  const data = load();
  const taken = Object.entries(data.users).some(([id, u]) => id !== uid && u.name.toLowerCase() === clean.toLowerCase());
  if (taken) throw new ForumError('forum/name-taken', 'That username is taken. Pick another one.');
  data.users[uid] = { name: clean, staff: isStaff, postCount: 0, createdAt: Date.now(), lastPostAt: 0 };
  save(data);
}

export async function signUp(email, password, name) {
  const clean = checkEmail(email);
  if (String(password || '').length < 8) throw new ForumError('auth/weak-password', 'Use a password of at least 8 characters.');
  const uid = uidFor(clean);
  if (load().users[uid]) throw new ForumError('auth/email-already-in-use', 'There is already an account with that email. Sign in instead.');
  takeName(uid, name, staffEmail(clean));
  sessionStorage.setItem(SESSION_KEY, clean);
  if (startsUnverified(clean)) noteMail('verify', clean);   // the "confirm your email" message
  emit();
}

export async function signIn(email, password) {
  const clean = checkEmail(email);
  if (!password) throw new ForumError('auth/invalid-credential', 'Wrong email or password.');
  sessionStorage.setItem(SESSION_KEY, clean);
  emit();
}

export async function signOutUser() {
  sessionStorage.removeItem(SESSION_KEY);
  emit();
}

export async function chooseName(name) {
  const me = currentSession();
  if (!me) throw new ForumError('forum/signed-out', 'Sign in to do that.');
  takeName(me.uid, name, me.isStaff, me.owner);
  emit();
}

export async function getIdToken() {
  return currentSession() ? 'preview' : null;
}

export async function refreshSession() {
  emit();
}

export async function sendVerification() {
  const me = currentSession();
  if (!me) throw new ForumError('forum/signed-out', 'Sign in to do that.');
  if (me.verified) throw new ForumError('forum/already-verified', 'This email address is already confirmed.');
  noteMail('verify', me.email);
}

export async function sendPasswordReset(email) {
  noteMail('reset', checkEmail(email));
}

// Any code works here. The address is the one the last pretend email went to, or the
// signed-in account's.
export async function applyEmailAction(mode, oobCode, newPassword) {
  if (!oobCode) throw new ForumError('auth/invalid-action-code', 'This link is incomplete. Open it again from the email.');
  const me = currentSession();
  const notes = mailNotes();
  if (mode === 'verifyEmail') {
    const email = notes.verify || (me && me.email) || 'new@example.test';
    const data = load();
    data.verified = { ...(data.verified || {}), [uidFor(email)]: true };
    save(data);
    emit();
    return { email };
  }
  if (mode === 'resetPassword') {
    const email = notes.reset || (me && me.email) || 'member@example.test';
    if (newPassword === undefined) return { email };
    if (String(newPassword).length < 8) throw new ForumError('auth/weak-password', 'Use a password of at least 8 characters.');
    return { email };
  }
  throw new ForumError('forum/bad-link', 'This link isn’t one this page can use.');
}

// Removes the member and their profile. Their posts stay, as on the real site.
export async function deleteAccount(password) {
  const me = currentSession();
  if (!me) throw new ForumError('forum/signed-out', 'Sign in to do that.');
  if (!password) throw new ForumError('auth/missing-password', 'Enter your password to delete your account.');
  const data = load();
  delete data.users[me.uid];
  delete data.bans[me.uid];
  if (data.verified) delete data.verified[me.uid];
  save(data);
  sessionStorage.removeItem(SESSION_KEY);
  emit();
}

// ---- Reading ----
const byActivity = (a, b) => b.lastPostAt - a.lastPostAt;
const threadsIn = (data, slug) => Object.values(data.threads).filter(t => t.section === slug);

function pageOf(list, cursor) {
  const start = cursor || 0;
  const end = start + PAGE_SIZE;
  return { items: list.slice(start, end), next: end < list.length ? end : null };
}

export async function sectionSummary(slug) {
  const threads = threadsIn(load(), slug).sort(byActivity);
  return { threadCount: threads.length, recent: threads.slice(0, 5).map(threadOut) };
}

export async function forumStats() {
  const users = Object.entries(load().users).sort((a, b) => b[1].createdAt - a[1].createdAt);
  return { members: users.length, newest: users.length ? profileOut(users[0][0], users[0][1]) : null };
}

export async function listThreads(slug, cursor = null) {
  const all = threadsIn(load(), slug).sort(byActivity);
  const list = pageOf(all.filter(t => !t.pinned), cursor);
  const pinned = cursor ? [] : all.filter(t => t.pinned);
  return { threads: [...pinned, ...list.items].map(threadOut), next: list.next };
}

export async function getThread(slug, id) {
  const t = load().threads[id];
  return t && t.section === slug ? threadOut(t) : null;
}

export async function listPosts(slug, id, cursor = null) {
  const all = Object.values(load().posts).filter(p => p.threadId === id).sort((a, b) => a.createdAt - b.createdAt);
  const list = pageOf(all, cursor);
  return { posts: list.items.map(postOut), next: list.next };
}

export async function getProfile(uid) {
  const u = load().users[uid];
  return u ? profileOut(uid, u) : null;
}

export async function threadsByUser(uid) {
  return Object.values(load().threads).filter(t => t.authorId === uid)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 10).map(threadOut);
}

export async function searchThreads(text) {
  const words = keywordsOf(text);
  if (!words.length) return [];
  return Object.values(load().threads).filter(t => threadMatches(t, words))
    .sort(byActivity).slice(0, SEARCH_MAX).map(threadOut);
}

// ---- Writing ----
export async function createThread(slug, title, body) {
  const me = requireSession();
  const clean = checkThread(title, body);
  if (slug === 'news' && !me.isStaff) throw new ForumError('permission-denied', 'Only staff can post in News.');
  const data = load();
  checkPace(me, data);
  const id = newId();
  const now = Date.now();
  data.threads[id] = {
    id, section: slug, title: clean.title, body: clean.body, keywords: keywordsOf(clean.title),
    authorId: me.uid, authorName: me.name, staff: me.isStaff,
    createdAt: now, editedAt: null, lastPostAt: now, lastPostName: me.name, replyCount: 0,
    pinned: false, locked: false, solved: false
  };
  countPost(me, data, now);
  save(data);
  return id;
}

export async function createReply(slug, threadId, body) {
  const me = requireSession();
  const clean = checkBody(body);
  const data = load();
  const thread = data.threads[threadId];
  if (!thread) throw new ForumError('not-found', 'That thread no longer exists.');
  if (thread.locked && !me.isStaff) throw new ForumError('permission-denied', 'This thread is locked.');
  checkPace(me, data);
  const id = newId();
  const now = Date.now();
  data.posts[id] = { id, threadId, body: clean, authorId: me.uid, authorName: me.name, staff: me.isStaff, createdAt: now, editedAt: null };
  thread.replyCount += 1;
  thread.lastPostAt = now;
  thread.lastPostName = me.name;
  countPost(me, data, now);
  save(data);
  return postOut(data.posts[id]);
}

// Members may change their own posts while the thread is open; staff may change any.
function mayChange(me, item, thread) {
  if (me.isStaff) return;
  if (item.authorId !== me.uid) throw new ForumError('permission-denied', 'You can only change your own posts.');
  if (thread.locked) throw new ForumError('permission-denied', 'This thread is locked.');
}

export async function editThread(slug, threadId, title, body) {
  const me = requireSession();
  const clean = checkThread(title, body);
  const data = load();
  const thread = data.threads[threadId];
  if (!thread) throw new ForumError('not-found', 'That thread no longer exists.');
  mayChange(me, thread, thread);
  checkChangePace(me, thread.editedAt);
  Object.assign(thread, { title: clean.title, body: clean.body, keywords: keywordsOf(clean.title), editedAt: Date.now() });
  save(data);
}

export async function editPost(slug, threadId, postId, body) {
  const me = requireSession();
  const clean = checkBody(body);
  const data = load();
  const post = data.posts[postId];
  const thread = data.threads[threadId];
  if (!post || !thread) throw new ForumError('not-found', 'That reply no longer exists.');
  mayChange(me, post, thread);
  checkChangePace(me, post.editedAt);
  Object.assign(post, { body: clean, editedAt: Date.now() });
  save(data);
}

export async function setSolved(slug, threadId, solved) {
  const me = requireSession();
  const data = load();
  const thread = data.threads[threadId];
  if (!thread) throw new ForumError('not-found', 'That thread no longer exists.');
  mayChange(me, thread, thread);
  checkChangePace(me, thread.solvedAt);
  thread.solved = !!solved;
  thread.solvedAt = Date.now();
  save(data);
}

// ---- Staff ----
export async function setThreadFlags(slug, threadId, flags) {
  requireStaff();
  const data = load();
  const thread = data.threads[threadId];
  if (!thread) return;
  if (typeof flags.pinned === 'boolean') thread.pinned = flags.pinned;
  if (typeof flags.locked === 'boolean') thread.locked = flags.locked;
  save(data);
}

export async function deleteThread(slug, threadId) {
  requireStaff();
  const data = load();
  delete data.threads[threadId];
  Object.values(data.posts).filter(p => p.threadId === threadId).forEach(p => delete data.posts[p.id]);
  save(data);
}

export async function deletePost(slug, threadId, postId) {
  requireStaff();
  const data = load();
  if (data.posts[postId]) {
    delete data.posts[postId];
    if (data.threads[threadId]) data.threads[threadId].replyCount = Math.max(0, data.threads[threadId].replyCount - 1);
  }
  save(data);
}

export async function banUser(uid) {
  requireBanner();
  const data = load();
  data.bans[uid] = true;
  save(data);
}

export async function unbanUser(uid) {
  requireBanner();
  const data = load();
  delete data.bans[uid];
  save(data);
}

export async function isBanned(uid) {
  const me = currentSession();
  return !!(mayBan(me) && load().bans[uid]);
}

// ---- Live chat (see js/chat-preview-store.js) ----
export function watchChat(cb) {
  const me = currentSession();
  if (!me) { cb(null); return () => {}; }
  return watchPreviewChat(me.uid, cb);
}
