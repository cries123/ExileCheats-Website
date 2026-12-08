/* ============================================================
   Exile Cheats — forum and account data.
   The pages only talk to this file. It hands the work to one of
   two backends with the same functions:
     • forum-data-firebase.js — the real site (Firebase)
     • forum-data-local.js    — preview mode, only on localhost:
       add ?preview=1 to a URL and everything is saved in this
       browser instead, so the site can be tried safely.
   The forum account is the account for the whole site, so the
   session part of this file is used by every page that needs to
   know who is signed in.
   ============================================================ */

export * from './forum-shared.js';

// ---- Pick the backend ----
const onLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
const PREVIEW_FLAG = 'exile:forumPreview';
if (onLocalhost) {
  const asked = new URLSearchParams(window.location.search).get('preview');
  if (asked === '1') sessionStorage.setItem(PREVIEW_FLAG, '1');
  if (asked === '0') sessionStorage.removeItem(PREVIEW_FLAG);
}
export const isPreview = onLocalhost && sessionStorage.getItem(PREVIEW_FLAG) === '1';

const backend = await (isPreview ? import('./forum-data-local.js') : import('./forum-data-firebase.js'));

/* Session: watchSession(cb) calls cb(null) when signed out, otherwise
   cb({ uid, email, name, isStaff, banned, verified }).
   `name` is null until a username is chosen. `verified` is true once the email address is
   confirmed (always true for staff); posting, buying and the dashboard need it. */
export const watchSession = backend.watchSession;
export const signUp = backend.signUp;                 // (email, password, name) also sends the "confirm your email" message
export const signIn = backend.signIn;                 // (email, password)
export const signOutUser = backend.signOutUser;
export const chooseName = backend.chooseName;         // (name) for an account without a username
export const getIdToken = backend.getIdToken;         // () -> the signed-in user's token for /api/* calls, or null ('preview' in preview mode)
export const refreshSession = backend.refreshSession; // () re-checks `verified`, then calls every watchSession callback again

/* The top menu on every page shows "Log in / Sign up" or the member's name. Most pages don't load
   this file, so who is signed in is left in this browser for site.js to read. It only decides
   which buttons are drawn: the dashboard and the server still check the real session. */
const MENU_KEY = 'exile:menuUser';
backend.watchSession((me) => {
  try {
    if (me) localStorage.setItem(MENU_KEY, me.name || 'Dashboard');
    else localStorage.removeItem(MENU_KEY);
  } catch (e) { /* storage is blocked: the menu keeps showing Log in */ }
  window.dispatchEvent(new Event('exile:menu'));
});

/* Account emails. Sent by the site's server (/api/…) when it is set up, by Firebase itself otherwise.
   The links in them open account.html?mode=verifyEmail|resetPassword&oobCode=…, and that page
   passes the two values to applyEmailAction. */
export const sendVerification = backend.sendVerification;   // () "confirm your email" to the signed-in member
export const sendPasswordReset = backend.sendPasswordReset; // (email) never says whether the address has an account
export const applyEmailAction = backend.applyEmailAction;   // (mode, oobCode, newPassword?) -> { email }
                                                            //   'resetPassword' without a newPassword only checks the link
export const deleteAccount = backend.deleteAccount;         // (password) removes the account, then signs out

/* Reading. Dates are Date objects (or null).
   Thread:  { id, section, title, body, authorId, authorName, staff, createdAt, editedAt, lastPostAt,
              lastPostName, replyCount, pinned, locked, solved }
   Post:    { id, body, authorId, authorName, staff, createdAt, editedAt }
   Profile: { uid, name, staff, postCount, createdAt }
   Lists come a page at a time: pass the `next` value you were given to get the following page. */
export const sectionSummary = backend.sectionSummary; // (slug) -> { threadCount, recent: [newest threads] }
export const forumStats = backend.forumStats;         // () -> { members, newest: profile or null }
export const listThreads = backend.listThreads;       // (slug, next?) -> { threads, next } pinned first
export const getThread = backend.getThread;           // (slug, id) -> thread or null
export const listPosts = backend.listPosts;           // (slug, id, next?) -> { posts, next } oldest first
export const getProfile = backend.getProfile;         // (uid) -> profile; null if there is no such member (or the account
                                                      //   was deleted); undefined if the lookup itself failed
export const threadsByUser = backend.threadsByUser;   // (uid) -> their newest threads
export const searchThreads = backend.searchThreads;   // (text) -> threads whose title has those words, newest activity
                                                      //   first, 50 at most; [] when the text has no word of 3+ characters

// Writing (needs a session with a username, a confirmed email and no ban)
export const createThread = backend.createThread;     // (slug, title, body) -> new thread id
export const createReply = backend.createReply;       // (slug, threadId, body) -> the new post
export const editThread = backend.editThread;         // (slug, threadId, title, body)
export const editPost = backend.editPost;             // (slug, threadId, postId, body)
export const setSolved = backend.setSolved;           // (slug, threadId, solved) author or staff

// Staff only
export const setThreadFlags = backend.setThreadFlags; // (slug, threadId, { pinned?, locked? })
export const deleteThread = backend.deleteThread;     // (slug, threadId)
export const deletePost = backend.deletePost;         // (slug, threadId, postId)
export const banUser = backend.banUser;               // (uid)
export const unbanUser = backend.unbanUser;           // (uid)
export const isBanned = backend.isBanned;             // (uid) -> true / false

// Live chat
export const watchChat = backend.watchChat;           // (cb) -> stop(); cb({ status, messages }) or cb(null) signed out
