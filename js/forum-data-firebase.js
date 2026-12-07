/* ============================================================
   Exile Cheats — forum backend: Firebase.
   Uses its own Firebase app instance so a forum sign-in is kept
   apart from the dashboard's anonymous session and the admin panel.
   The matching security rules are in firestore.rules.
   ============================================================ */
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where, orderBy, limit,
  startAfter, writeBatch, serverTimestamp, increment, getCountFromServer
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import { firebaseConfig } from './firebase.js';
import { ForumError, SECTIONS, PAGE_SIZE, POST_GAP_SECONDS, checkName, checkThread, checkBody } from './forum-shared.js';

// Must match isAdmin() in firestore.rules. Only decides which buttons are shown;
// the rules are what actually allow or refuse a staff action.
const STAFF_EMAIL = 'criesemail123@gmail.com';

const app = initializeApp(firebaseConfig, 'forum');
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

// Turn Firebase's error codes into something a visitor can act on.
function friendly(e) {
  if (e instanceof ForumError) return e;
  const messages = {
    'auth/email-already-in-use': 'There is already an account with that email. Sign in instead.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/weak-password': 'Use a password of at least 8 characters.',
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'Wrong email or password.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/operation-not-allowed': 'Account creation is switched off for this site.',
    'permission-denied': 'That wasn’t allowed. You may be posting too fast, signed out or banned, or the thread is locked.',
    'not-found': 'That no longer exists. It may have been deleted.',
    'unavailable': 'The forum can’t be reached right now. Try again in a moment.'
  };
  return new ForumError(e.code || 'forum/unknown', messages[e.code] || 'Something went wrong. Try again.');
}

// ---- Profiles (cached for the life of the page) ----
const profiles = new Map();

export function getProfile(uid) {
  if (!uid) return Promise.resolve(null);
  if (!profiles.has(uid)) {
    profiles.set(uid, getDoc(userRef(uid))
      .then(snap => (snap.exists() ? profileFrom(snap) : null))
      .catch(() => { profiles.delete(uid); return null; }));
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
  const [profile, banned] = await Promise.all([
    getProfile(user.uid),
    getDoc(banRef(user.uid)).then(snap => snap.exists()).catch(() => false)
  ]);
  lastPostMs = profile && profile.lastPostAt ? profile.lastPostAt.getTime() : 0;
  return {
    uid: user.uid,
    email: user.email,
    name: profile ? profile.name : null,
    isStaff: user.email === STAFF_EMAIL,
    banned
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

function requireSession() {
  if (!session) throw new ForumError('forum/signed-out', 'Sign in to do that.');
  if (!session.name) throw new ForumError('forum/no-name', 'Choose a username first.');
  if (session.banned) throw new ForumError('forum/banned', 'Your account is banned from posting.');
  return session;
}

// The rules refuse a second post inside POST_GAP_SECONDS. Say so here, with the wait, instead of
// letting it come back as a bare "not allowed". (Two seconds of slack for clock differences.)
function checkPace(me) {
  if (me.isStaff) return;
  const wait = Math.ceil((lastPostMs + (POST_GAP_SECONDS + 2) * 1000 - Date.now()) / 1000);
  if (wait > 0) {
    throw new ForumError('forum/too-fast', `You’re posting too fast. Try again in ${wait} second${wait === 1 ? '' : 's'}.`);
  }
}

// Every thread and reply is written together with this bump on the author's profile.
const postBump = () => ({ postCount: increment(1), lastPostAt: serverTimestamp() });

function posted(me) {
  lastPostMs = Date.now();
  profiles.delete(me.uid);
}

async function nameIsTaken(nameLower) {
  const snap = await getDoc(doc(db, 'forum_usernames', nameLower));
  return snap.exists();
}

// Writes the profile and the name reservation together, so the name is unique.
async function writeName(user, name) {
  const nameLower = name.toLowerCase();
  const batch = writeBatch(db);
  batch.set(doc(db, 'forum_usernames', nameLower), { uid: user.uid });
  batch.set(userRef(user.uid), {
    name,
    nameLower,
    createdAt: serverTimestamp(),
    postCount: 0,
    staff: user.email === STAFF_EMAIL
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

export async function signUp(email, password, name) {
  try {
    const clean = checkName(name, { isStaff: email === STAFF_EMAIL });
    if (await nameIsTaken(clean.toLowerCase())) {
      throw new ForumError('forum/name-taken', 'That username is taken. Pick another one.');
    }
    holdUpdates = true;
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    try {
      await writeName(cred.user, clean);
    } finally {
      // Even if the name failed, the account exists: the page then asks for another name.
      session = await loadSession(cred.user);
    }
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
    if (!session || !auth.currentUser) throw new ForumError('forum/signed-out', 'Sign in to do that.');
    const clean = checkName(name, { isStaff: session.isStaff });
    await writeName(auth.currentUser, clean);
    session = await loadSession(auth.currentUser);
    emit();
  } catch (e) {
    throw friendly(e);
  }
}

export async function sendPasswordReset(email) {
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (e) {
    // Don't reveal whether an address has an account.
    if (e.code !== 'auth/user-not-found') throw friendly(e);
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

// ---- Writing ----
export async function createThread(slug, title, body) {
  try {
    const me = requireSession();
    const clean = checkThread(title, body);
    checkPace(me);
    const ref = doc(threadsCol(slug));
    const batch = writeBatch(db);
    batch.set(ref, {
      title: clean.title,
      body: clean.body,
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
    batch.update(userRef(me.uid), postBump());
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
    batch.update(userRef(me.uid), postBump());
    await batch.commit();
    posted(me);
    return { ...post, id: ref.id, createdAt: new Date(), editedAt: null };
  } catch (e) {
    throw friendly(e);
  }
}

export async function editThread(slug, threadId, title, body) {
  try {
    requireSession();
    const clean = checkThread(title, body);
    await updateDoc(threadRef(slug, threadId), { title: clean.title, body: clean.body, editedAt: serverTimestamp() });
  } catch (e) {
    throw friendly(e);
  }
}

export async function editPost(slug, threadId, postId, body) {
  try {
    requireSession();
    const clean = checkBody(body);
    await updateDoc(doc(postsCol(slug, threadId), postId), { body: clean, editedAt: serverTimestamp() });
  } catch (e) {
    throw friendly(e);
  }
}

export async function setSolved(slug, threadId, solved) {
  try {
    requireSession();
    await updateDoc(threadRef(slug, threadId), { solved: !!solved });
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
    // Replies first (in chunks), then the thread itself.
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
