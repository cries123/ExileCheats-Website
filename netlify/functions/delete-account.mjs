/* POST /api/delete-account — signed in, body {}.
   → {}
   Removes the forum profile and frees the username, unlinks the
   account's keys, takes the account id and email off its orders, then
   deletes the live chat transcript, wipes its Discord reviews (a stub
   stays so the order can't earn a second reward; the cards are deleted
   from Discord), then deletes the sign-in itself. Forum posts stay; with the profile gone
   the forum shows them as from a deleted member. Safe to run twice.

   forum_bans/{uid} is deliberately left alone. A ban is on the account
   id, and the id is gone for good once the account is deleted, but the
   record shows the admin that a banned member deleted their account
   rather than served the ban, and it keeps the ban in place should the
   deletion stop half-way and the account survive. */
import { handler, fail } from './lib/http.mjs';
import { getAuth, getDb } from './lib/admin.mjs';
import { ADMIN_UID } from './lib/config.mjs';
import { eraseAccount } from './lib/accounts.mjs';

const RECENT_SIGN_IN_MS = 15 * 60 * 1000;

export default handler(async ({ user }) => {
  // Deleting this account would lock the admin panel for good: the admin is
  // recognised by this exact id and it can never be created again.
  if (user.uid === ADMIN_UID) fail('forbidden', "The admin account can't be deleted from the site.");

  // The browser asks for the password again right before calling this, which
  // gives a fresh sign-in time. A token from an old session is not enough.
  if (user.authTime === null || Date.now() - user.authTime > RECENT_SIGN_IN_MS) {
    fail('unauthenticated', 'Enter your password again to delete your account.');
  }

  const db = getDb();
  const uid = user.uid;

  await eraseAccount(db, getAuth(), uid);
  return {};
}, { auth: 'user' });

export const config = { path: '/api/delete-account' };
