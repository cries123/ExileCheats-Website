/* ============================================================
   Exile Cheats — forum and account backend: Firebase.
   Uses its own Firebase app instance so a customer's sign-in is
   kept apart from the admin panel's.
   The matching security rules are in firestore.rules.
   ============================================================ */
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where, orderBy, limit,
  startAfter, writeBatch, serverTimestamp, increment, getCountFromServer, onSnapshot
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, sendPasswordResetEmail, sendEmailVerification, checkActionCode, applyActionCode,
  verifyPasswordResetCode, confirmPasswordReset, EmailAuthProvider, reauthenticateWithCredential
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import { firebaseConfig } from './firebase.js';
import {
  ForumError, SECTIONS, PAGE_SIZE, POST_GAP_SECONDS, EDIT_GAP_SECONDS, SEARCH_MAX,
  checkName, checkThread, checkBody, keywordsOf, threadMatches
} from './forum-shared.js';
import { PERMISSIONS } from './staff-permissions.js';

// Only decides which buttons are shown. The rules are what actually allow or refuse a staff
// action: they know the owner by account ID (isAdmin() in firestore.rules) and other staff by
// the permissions the server writes into staff_members/{uid}.
const STAFF_UID = 'nG3q2yxpVUZ2JGOMlpQHyIDPA0A2';
const ALL_PERMISSIONS = PERMISSIONS;

const app = initializeApp(firebaseConfig, 'forum');
// The dashboard's staff tools (js/admin-db.js) use this same app, so their database and
// storage calls are made as the signed-in account. Another Firebase app would have its own,
// signed-out, session, and the rules would refuse it.
export { app as signedInApp };
const db = getFirestore(app);
const auth = getAuth(app);

const usersCol = collection(db, 'forum_users');
const userRef = (uid) => doc(db, 'forum_users', uid);
const banRef = (uid) => doc(db, 'forum_bans', uid);
const threadsCol = (slug) => collection(db, 'forum_sections', slug, 'threads');
const threadRef = (slug, id) => doc(db, 'forum_sections', slug, 'threads', id);
const postsCol = (slug, id) => collection(db, 'forum_sections', slug, 'threads', id, 'posts');

const toDate = (ts) => (ts && typeof ts.toDate === 'function' ? ts.toDate() : null);
const threadFrom = (snap) => {
  const d = snap.data();
  return {
    ...d,
    id: snap.id,
    section: snap.ref.parent.parent.id,
    solved: !!d.solved,
    createdAt: toDate(d.createdAt),
    editedAt: toDate(d.editedAt),
    solvedAt: toDate(d.solvedAt),
    lastPostAt: toDate(d.lastPostAt)
  };
};
const postFrom = (snap) => {
  const d = snap.data();
  return { ...d, id: snap.id, createdAt: toDate(d.createdAt), editedAt: toDate(d.editedAt) };
};
const profileFrom = (snap) => {
  const d = snap.data();
  return {
    uid: snap.id,
    name: d.name,
    staff: !!d.staff,
    postCount: d.postCount || 0,
    createdAt: toDate(d.createdAt),
    lastPostAt: toDate(d.lastPostAt)
  };
};

const SIGNED_OUT = () => new ForumError('forum/signed-out', 'Sign in to do that.');

// Turn Firebase's error codes into something a visitor can act on.
function friendly(e) {
  if (e instanceof ForumError) return e;
  const messages = {
    'auth/email-already-in-use': 'There is already an account with that email. Sign in instead.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/missing-email': 'Enter a valid email address.',
    'auth/weak-password': 'Use a password of at least 8 characters.',
    'auth/missing-password': 'Enter your password.',
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'Wrong email or password.',
    'auth/user-disabled': 'This account has been banned. If you think this is a mistake, contact support.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/operation-not-allowed': 'Account creation is switched off for this site.',
    'auth/expired-action-code': 'This link has expired. Ask for a new one.',
    'auth/invalid-action-code': 'This link doesn’t work any more. It may already have been used. Ask for a new one.',
    'auth/user-token-expired': 'You’ve been signed out. Sign in again.',
    'auth/requires-recent-login': 'Sign out, sign in again, and then retry.',
    'permission-denied': 'That wasn’t allowed. Check that you’re signed in and your email is confirmed. You may also be posting too fast or banned, or the thread is locked.',
    'not-found': 'That no longer exists. It may have been deleted.',
    'unavailable': 'The forum can’t be reached right now. Try again in a moment.'
  };
  return new ForumError(e.code || 'forum/unknown', messages[e.code] || 'Something went wrong. Try again.');
}

/* ---- The site's own server (/api/*) ----
   Returns what the endpoint answered: { ok: true, … } or { ok: false, code, message }.
   Returns { missing: true } when there is nothing usable behind the address: the endpoint
   isn't deployed (the host answers with an HTML page), isn't configured yet, or the request
   never got through. Callers that have a Firebase fallback use it in that case. */
async function callApi(name, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  let data;
  try {
    const response = await fetch('/api/' + name, { method: 'POST', headers, body: JSON.stringify(body) });
    data = await response.json();
  } catch (e) {
    return { missing: true };
  }
  if (!data || typeof data.ok !== 'boolean') return { missing: true };
  if (!data.ok && data.code === 'not-configured') return { missing: true };
  return data;
}

const apiError = (answer, fallbackMessage) =>
  new ForumError(answer.code || 'forum/unknown', answer.message || fallbackMessage);

// ---- Profiles (cached for the life of the page) ----
const profiles = new Map();

// Resolves to the profile, to null when there is no such member (never joined, or the
// account was deleted), and to undefined when the lookup itself failed.
export function getProfile(uid) {
  if (!uid) return Promise.resolve(null);
  if (!profiles.has(uid)) {
    profiles.set(uid, getDoc(userRef(uid))
      .then(snap => (snap.exists() ? profileFrom(snap) : null))
      .catch(() => { profiles.delete(uid); return undefined; }));
  }
  return profiles.get(uid);
}

// ---- Session ----
let session;             // undefined until the first auth answer, then null or an object
let holdUpdates = false; // true while sign-up is still writing the username
let lastPostMs = 0;      // when this member last posted, to pace posts before the rules refuse them
const listeners = new Set();

function emit() {
  if (session === undefined || holdUpdates) return;
  listeners.forEach(cb => cb(session));
}

async function loadSession(user) {
  if (!user) return null;
  profiles.delete(user.uid);
  const [profile, banned, staffSnap] = await Promise.all([
    getProfile(user.uid),
    getDoc(banRef(user.uid)).then(snap => snap.exists()).catch(() => false),
    user.uid === STAFF_UID ? null : getDoc(doc(db, 'staff_members', user.uid)).catch(() => null)
  ]);
  lastPostMs = profile && profile.lastPostAt ? profile.lastPostAt.getTime() : 0;

  // The rules read "email confirmed" from the sign-in token, and a token issued before the
  // address was confirmed keeps saying "no" for up to an hour. Swap it for a fresh one.
  if (user.emailVerified) {
    try {
      const token = await user.getIdTokenResult();
      if (!token.claims.email_verified) await user.getIdToken(true);
    } catch (e) { /* the next write will say so if the token is still stale */ }
  }

  // owner: the one admin account. permissions: what a staff member may do (the owner: all).
  // isStaff: forum staff (the badge and moderation), i.e. allowed to moderate the forum.
  const owner = user.uid === STAFF_UID;
  const listed = staffSnap && staffSnap.exists() && Array.isArray(staffSnap.data().permissions) ? staffSnap.data().permissions : [];
  const permissions = owner ? [...ALL_PERMISSIONS] : ALL_PERMISSIONS.filter(p => listed.includes(p));
  return {
    uid: user.uid,
    email: user.email,
    name: profile ? profile.name : null,
    owner,
    permissions,
    isStaff: permissions.includes('forum.moderate'),
    banned,
    verified: user.emailVerified || owner
  };
}

onAuthStateChanged(auth, async (user) => {
  session = await loadSession(user);
  emit();
});

export function watchSession(cb) {
  listeners.add(cb);
  if (session !== undefined && !holdUpdates) cb(session);
  return () => listeners.delete(cb);
}

// A fresh sign-in token for calls to /api/*, or null when nobody is signed in.
export async function getIdToken() {
  try {
    await auth.authStateReady();
    return auth.currentUser ? await auth.currentUser.getIdToken() : null;
  } catch (e) {
    return null;
  }
}

// Ask Firebase again whether the email is confirmed, then tell every page.
export async function refreshSession() {
  try {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (user) {
      await user.reload();
      await user.getIdToken(true);
    }
    session = await loadSession(auth.currentUser);
    emit();
  } catch (e) {
    throw friendly(e);
  }
}

function requireSession() {
  if (!session) throw SIGNED_OUT();
  if (!session.name) throw new ForumError('forum/no-name', 'Choose a username first.');
  if (session.banned) throw new ForumError('forum/banned', 'Your account is banned from posting.');
  if (!session.verified) {
    throw new ForumError('forum/unverified', `Confirm your email before posting. We sent a link to ${session.email}.`);
  }
  return session;
}

// The rules refuse a second post inside POST_GAP_SECONDS. Say so here, with the wait, instead of
// letting it come back as a bare "not allowed". (Two seconds of slack for clock differences.)
function checkPace(me) {
  if (me.owner) return;   // the rules let only the owner skip the wait between posts
  const wait = Math.ceil((lastPostMs + (POST_GAP_SECONDS + 2) * 1000 - Date.now()) / 1000);
  if (wait > 0) {
    throw new ForumError('forum/too-fast', `You’re posting too fast. Try again in ${wait} second${wait === 1 ? '' : 's'}.`);
  }
}

// The same for edits and the solved switch: the rules want EDIT_GAP_SECONDS between two
// changes to the same post. This only knows about changes made from this page, which is
// where quick repeats come from; anything else falls back on the rules' refusal.
const lastChangeMs = new Map();
function checkChangePace(me, key) {
  if (me.isStaff) return;
  const wait = Math.ceil(((lastChangeMs.get(key) || 0) + (EDIT_GAP_SECONDS + 2) * 1000 - Date.now()) / 1000);
  if (wait > 0) {
    throw new ForumError('forum/too-fast', `You just changed this. Try again in ${wait} second${wait === 1 ? '' : 's'}.`);
  }
}

/* Every thread and reply is written together with this bump on the author's profile. It says
   where the new post is (once as a path, once in parts: the rules need both), and the rules
   only accept the post if the bump points at it. One bump, one post. */
const postBump = (section, threadId, postId = '') => ({
  postCount: increment(1),
  lastPostAt: serverTimestamp(),
  lastPostPath: postId ? `${section}/${threadId}/${postId}` : `${section}/${threadId}`,
  lastPostSection: section,
  lastPostThread: threadId,
  lastPostId: postId
});

function posted(me) {
  lastPostMs = Date.now();
  profiles.delete(me.uid);
}

async function nameIsTaken(nameLower) {
  const snap = await getDoc(doc(db, 'forum_usernames', nameLower));
  return snap.exists();
}

// Writes the profile and the name reservation together, so the name is unique.
async function writeName(user, name, staff = false) {
  const nameLower = name.toLowerCase();
  const batch = writeBatch(db);
  batch.set(doc(db, 'forum_usernames', nameLower), { uid: user.uid });
  batch.set(userRef(user.uid), {
    name,
    nameLower,
    createdAt: serverTimestamp(),
    postCount: 0,
    staff
  });
  try {
    await batch.commit();
  } catch (e) {
    if (e.code === 'permission-denied' && await nameIsTaken(nameLower).catch(() => false)) {
      throw new ForumError('forum/name-taken', 'That username is taken. Pick another one.');
    }
    throw e;
  }
}

// Our own branded email if the server is set up to send it, Firebase's plain one if not.
async function mailVerification(user) {
  const answer = await callApi('send-verification', {}, await user.getIdToken());
  if (answer.missing) return sendEmailVerification(user);
  if (!answer.ok) throw apiError(answer, 'The email couldn’t be sent. Try again in a minute.');
}

export async function signUp(email, password, name) {
  try {
    const clean = checkName(name);
    if (await nameIsTaken(clean.toLowerCase())) {
      throw new ForumError('forum/name-taken', 'That username is taken. Pick another one.');
    }
    holdUpdates = true;
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    let nameError = null;
    try {
      await writeName(cred.user, clean);
    } catch (e) {
      // The account exists even if the name failed: the page then asks for another name.
      nameError = e;
    }
    // The "confirm your email" message. If it can't be sent now, the account is still made
    // and the member can ask for the link again from any page that needs it.
    await mailVerification(cred.user).catch(() => {});
    session = await loadSession(cred.user);
    if (nameError) throw nameError;
  } catch (e) {
    throw friendly(e);
  } finally {
    holdUpdates = false;
    emit();
  }
}

export async function signIn(email, password) {
  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (e) {
    throw friendly(e);
  }
}

export async function signOutUser() {
  await signOut(auth);
}

export async function chooseName(name) {
  try {
    if (!session || !auth.currentUser) throw SIGNED_OUT();
    const clean = checkName(name, { isStaff: session.owner });
    await writeName(auth.currentUser, clean, session.isStaff);
    session = await loadSession(auth.currentUser);
    emit();
  } catch (e) {
    throw friendly(e);
  }
}

// Sends the "confirm your email" message to the signed-in member again.
export async function sendVerification() {
  try {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) throw SIGNED_OUT();
    if (user.emailVerified) throw new ForumError('forum/already-verified', 'This email address is already confirmed.');
    await mailVerification(user);
  } catch (e) {
    throw friendly(e);
  }
}

// Never says whether the address has an account.
export async function sendPasswordReset(email) {
  try {
    const clean = String(email || '').trim();
    if (!clean) throw new ForumError('auth/invalid-email', 'Enter a valid email address.');
    const answer = await callApi('send-password-reset', { email: clean });
    if (answer.missing) {
      try {
        await sendPasswordResetEmail(auth, clean);
      } catch (e) {
        if (e.code !== 'auth/user-not-found') throw e;
      }
      return;
    }
    if (!answer.ok) throw apiError(answer, 'The email couldn’t be sent. Try again in a minute.');
  } catch (e) {
    throw friendly(e);
  }
}

/* The links in our emails land on account.html?mode=…&oobCode=…; this carries them out.
   'verifyEmail' confirms the address. 'resetPassword' sets newPassword; called without a
   newPassword it only checks the link, so the page can show whose password is being changed
   before asking for it. Both resolve to { email }. */
export async function applyEmailAction(mode, oobCode, newPassword) {
  try {
    if (!oobCode) throw new ForumError('auth/invalid-action-code', 'This link is incomplete. Open it again from the email.');
    if (mode === 'verifyEmail') {
      const info = await checkActionCode(auth, oobCode);
      await applyActionCode(auth, oobCode);
      await auth.authStateReady();
      if (auth.currentUser) await refreshSession().catch(() => {});
      return { email: (info && info.data && info.data.email) || null };
    }
    if (mode === 'resetPassword') {
      const email = await verifyPasswordResetCode(auth, oobCode);
      if (newPassword === undefined) return { email };
      if (String(newPassword).length < 8) throw new ForumError('auth/weak-password', 'Use a password of at least 8 characters.');
      await confirmPasswordReset(auth, oobCode, String(newPassword));
      return { email };
    }
    throw new ForumError('forum/bad-link', 'This link isn’t one this page can use.');
  } catch (e) {
    throw friendly(e);
  }
}

// Asks for the password again, has the server remove the account and what belongs to it,
// then signs out. Forum posts stay, shown as from a deleted member.
export async function deleteAccount(password) {
  try {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) throw SIGNED_OUT();
    if (!password) throw new ForumError('auth/missing-password', 'Enter your password to delete your account.');
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    } catch (e) {
      if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-mismatch'].includes(e.code)) {
        throw new ForumError('auth/wrong-password', 'That password isn’t right.');
      }
      throw e;
    }
    const answer = await callApi('delete-account', {}, await user.getIdToken(true));
    if (answer.missing) {
      throw new ForumError('not-configured', 'Your account couldn’t be deleted right now. Try again later, or write to support@exilecheats.net.');
    }
    if (!answer.ok) throw apiError(answer, 'Your account couldn’t be deleted. Try again later.');
    await signOut(auth).catch(() => {});
  } catch (e) {
    throw friendly(e);
  }
}

// ---- Reading ----
export async function sectionSummary(slug) {
  try {
    const [count, recent] = await Promise.all([
      getCountFromServer(threadsCol(slug)),
      getDocs(query(threadsCol(slug), orderBy('lastPostAt', 'desc'), limit(5)))
    ]);
    return { threadCount: count.data().count, recent: recent.docs.map(threadFrom) };
  } catch (e) {
    throw friendly(e);
  }
}

export async function forumStats() {
  try {
    const [count, newest] = await Promise.all([
      getCountFromServer(usersCol),
      getDocs(query(usersCol, orderBy('createdAt', 'desc'), limit(1)))
    ]);
    return { members: count.data().count, newest: newest.empty ? null : profileFrom(newest.docs[0]) };
  } catch (e) {
    throw friendly(e);
  }
}

// One page of a list. `next` is what to pass back in for the following page, or null at the end.
async function page(col, field, direction, cursor) {
  const parts = [orderBy(field, direction)];
  if (cursor) parts.push(startAfter(cursor));
  const snap = await getDocs(query(col, ...parts, limit(PAGE_SIZE + 1)));
  const docs = snap.docs.slice(0, PAGE_SIZE);
  return { docs, next: snap.docs.length > PAGE_SIZE ? docs[docs.length - 1] : null };
}

export async function listThreads(slug, cursor = null) {
  try {
    const [list, pinnedSnap] = await Promise.all([
      page(threadsCol(slug), 'lastPostAt', 'desc', cursor),
      cursor ? null : getDocs(query(threadsCol(slug), where('pinned', '==', true), limit(20)))
    ]);
    const pinned = pinnedSnap ? pinnedSnap.docs.map(threadFrom).sort((a, b) => b.lastPostAt - a.lastPostAt) : [];
    return { threads: [...pinned, ...list.docs.map(threadFrom).filter(t => !t.pinned)], next: list.next };
  } catch (e) {
    throw friendly(e);
  }
}

export async function getThread(slug, id) {
  try {
    const snap = await getDoc(threadRef(slug, id));
    return snap.exists() ? threadFrom(snap) : null;
  } catch (e) {
    throw friendly(e);
  }
}

export async function listPosts(slug, id, cursor = null) {
  try {
    const list = await page(postsCol(slug, id), 'createdAt', 'asc', cursor);
    return { posts: list.docs.map(postFrom), next: list.next };
  } catch (e) {
    throw friendly(e);
  }
}

export async function threadsByUser(uid) {
  try {
    const snaps = await Promise.all(SECTIONS.map(s =>
      getDocs(query(threadsCol(s.slug), where('authorId', '==', uid), limit(20)))));
    return snaps.flatMap(snap => snap.docs.map(threadFrom))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 10);
  } catch (e) {
    throw friendly(e);
  }
}

/* Title search. Each thread stores the words of its title in `keywords`; this asks every
   section for threads that have the first word of the search (a single-field lookup, so no
   extra index is needed), then keeps the ones whose title also has the other words. */
export async function searchThreads(text) {
  try {
    const words = keywordsOf(text);
    if (!words.length) return [];
    const snaps = await Promise.all(SECTIONS.map(s =>
      getDocs(query(threadsCol(s.slug), where('keywords', 'array-contains', words[0]), limit(30)))));
    return snaps.flatMap(snap => snap.docs.map(threadFrom))
      .filter(t => threadMatches(t, words))
      .sort((a, b) => b.lastPostAt - a.lastPostAt)
      .slice(0, SEARCH_MAX);
  } catch (e) {
    throw friendly(e);
  }
}

// ---- Writing ----
export async function createThread(slug, title, body) {
  try {
    const me = requireSession();
    const clean = checkThread(title, body);
    checkPace(me);
    const ref = doc(threadsCol(slug));   // the ID is made here, so the bump can point at it
    const batch = writeBatch(db);
    batch.set(ref, {
      title: clean.title,
      body: clean.body,
      keywords: keywordsOf(clean.title),
      authorId: me.uid,
      authorName: me.name,
      staff: me.isStaff,
      createdAt: serverTimestamp(),
      lastPostAt: serverTimestamp(),
      lastPostName: me.name,
      replyCount: 0,
      pinned: false,
      locked: false,
      solved: false
    });
    batch.update(userRef(me.uid), postBump(slug, ref.id));
    await batch.commit();
    posted(me);
    return ref.id;
  } catch (e) {
    throw friendly(e);
  }
}

export async function createReply(slug, threadId, body) {
  try {
    const me = requireSession();
    const clean = checkBody(body);
    checkPace(me);
    const ref = doc(postsCol(slug, threadId));
    const post = { body: clean, authorId: me.uid, authorName: me.name, staff: me.isStaff };
    const batch = writeBatch(db);
    batch.set(ref, { ...post, createdAt: serverTimestamp() });
    batch.update(threadRef(slug, threadId), {
      replyCount: increment(1),
      lastPostAt: serverTimestamp(),
      lastPostName: me.name
    });
    batch.update(userRef(me.uid), postBump(slug, threadId, ref.id));
    await batch.commit();
    posted(me);
    return { ...post, id: ref.id, createdAt: new Date(), editedAt: null };
  } catch (e) {
    throw friendly(e);
  }
}

export async function editThread(slug, threadId, title, body) {
  try {
    const me = requireSession();
    const clean = checkThread(title, body);
    const key = `edit:${slug}/${threadId}`;
    checkChangePace(me, key);
    await updateDoc(threadRef(slug, threadId), {
      title: clean.title,
      body: clean.body,
      keywords: keywordsOf(clean.title),
      editedAt: serverTimestamp()
    });
    lastChangeMs.set(key, Date.now());
  } catch (e) {
    throw friendly(e);
  }
}

export async function editPost(slug, threadId, postId, body) {
  try {
    const me = requireSession();
    const clean = checkBody(body);
    const key = `edit:${slug}/${threadId}/${postId}`;
    checkChangePace(me, key);
    await updateDoc(doc(postsCol(slug, threadId), postId), { body: clean, editedAt: serverTimestamp() });
    lastChangeMs.set(key, Date.now());
  } catch (e) {
    throw friendly(e);
  }
}

export async function setSolved(slug, threadId, solved) {
  try {
    const me = requireSession();
    const key = `solve:${slug}/${threadId}`;
    checkChangePace(me, key);
    await updateDoc(threadRef(slug, threadId), { solved: !!solved, solvedAt: serverTimestamp() });
    lastChangeMs.set(key, Date.now());
  } catch (e) {
    throw friendly(e);
  }
}

// ---- Staff ----
export async function setThreadFlags(slug, threadId, flags) {
  try {
    const change = {};
    if (typeof flags.pinned === 'boolean') change.pinned = flags.pinned;
    if (typeof flags.locked === 'boolean') change.locked = flags.locked;
    await updateDoc(threadRef(slug, threadId), change);
  } catch (e) {
    throw friendly(e);
  }
}

export async function deleteThread(slug, threadId) {
  try {
    // Lock it so no reply lands half-way, then replies (in chunks), then the thread itself.
    await updateDoc(threadRef(slug, threadId), { locked: true });
    for (;;) {
      const snap = await getDocs(query(postsCol(slug, threadId), limit(300)));
      if (snap.empty) break;
      const batch = writeBatch(db);
      snap.docs.forEach(d => batch.delete(d.ref));
      await batch.commit();
    }
    await deleteDoc(threadRef(slug, threadId));
  } catch (e) {
    throw friendly(e);
  }
}

export async function deletePost(slug, threadId, postId) {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(postsCol(slug, threadId), postId));
    batch.update(threadRef(slug, threadId), { replyCount: increment(-1) });
    await batch.commit();
  } catch (e) {
    throw friendly(e);
  }
}

export async function banUser(uid) {
  try {
    await setDoc(banRef(uid), { bannedAt: serverTimestamp() });
  } catch (e) {
    throw friendly(e);
  }
}

export async function unbanUser(uid) {
  try {
    await deleteDoc(banRef(uid));
  } catch (e) {
    throw friendly(e);
  }
}

// Only staff can read someone else's ban; for everyone else this is simply "no".
export async function isBanned(uid) {
  try {
    return (await getDoc(banRef(uid))).exists();
  } catch (e) {
    return false;
  }
}

// ---- Live chat: the signed-in customer's own chat, as it changes ----
// cb({ status: 'open' | 'closed' | null, messages: [{ id, from, body, staffName, createdAt }] }),
// or cb(null) when nobody is signed in. Returns a function that stops watching.
// The server writes every message (/api/chat-*); the rules let a customer read only theirs.
export function watchChat(cb) {
  const user = auth.currentUser;
  if (!user) { cb(null); return () => {}; }
  let status = null;
  let ticket = null;
  let messages = [];
  const push = () => cb({ status, ticket, messages });
  const offChat = onSnapshot(doc(db, 'chats', user.uid), (snap) => {
    status = snap.exists() ? snap.data().status || null : null;
    ticket = snap.exists() ? snap.data().ticket || null : null;
    push();
  }, () => push());
  // No orderBy: sorting here avoids needing a composite index.
  const offMessages = onSnapshot(query(collection(db, 'chat_messages'), where('chatId', '==', user.uid)), (snap) => {
    messages = snap.docs.map(d => {
      const m = d.data();
      return {
        id: d.id,
        ticket: m.ticket || null,
        from: m.from,
        body: m.body,
        staffName: m.staffName || null,
        createdAt: m.createdAt && typeof m.createdAt.toDate === 'function' ? m.createdAt.toDate() : new Date()
      };
    }).sort((a, b) => a.createdAt - b.createdAt);
    push();
  }, () => push());
  return () => { offChat(); offMessages(); };
}
