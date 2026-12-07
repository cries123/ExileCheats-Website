/* ============================================================
   Exile Cheats — forum data.
   The pages only talk to this file. It hands the work to one of
   two backends with the same functions:
     • forum-data-firebase.js — the real forum (Firebase)
     • forum-data-local.js    — preview mode, only on localhost:
       add ?preview=1 to a forum URL and everything is saved in
       this browser instead, so the forum can be tried safely.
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
   cb({ uid, email, name, isStaff, banned }). `name` is null until a username is chosen. */
export const watchSession = backend.watchSession;
export const signUp = backend.signUp;                 // (email, password, name)
export const signIn = backend.signIn;                 // (email, password)
export const signOutUser = backend.signOutUser;
export const chooseName = backend.chooseName;         // (name) for an account without a username
export const sendPasswordReset = backend.sendPasswordReset; // (email)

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
export const getProfile = backend.getProfile;         // (uid) -> profile or null
export const threadsByUser = backend.threadsByUser;   // (uid) -> their newest threads

// Writing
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
