/* POST /api/send-verification — signed in, body {}.
   Emails the branded "confirm your email" message. The link lands on
   account.html?mode=verifyEmail&oobCode=…  One a minute per account. */
import { handler, fail } from './lib/http.mjs';
import { getAuth, getDb } from './lib/admin.mjs';
import { siteUrl } from './lib/config.mjs';
import { mailConfigured, mailNotConfigured, sendMail } from './lib/mail.mjs';
import { verifyEmail } from './lib/emails.mjs';
import { limits } from './lib/ratelimit.mjs';
import { actionLink } from './lib/links.mjs';

export default handler(async ({ user }) => {
  // Answer not-configured before anything else so the browser can fall back
  // to Firebase's own email.
  if (!mailConfigured()) throw mailNotConfigured();

  const auth = getAuth();
  const record = await auth.getUser(user.uid);
  if (!record.email) fail('invalid', "This account has no email address to confirm.");
  if (record.emailVerified) fail('conflict', 'Your email address is already confirmed.');

  await limits.verification(getDb(), user.uid);

  const firebaseLink = await auth.generateEmailVerificationLink(record.email);
  const link = actionLink(siteUrl(), 'verifyEmail', firebaseLink);

  const email = verifyEmail({ link });
  await sendMail({ to: record.email, subject: email.subject, html: email.html, text: email.text });
  return {};
}, { auth: 'user' });

export const config = { path: '/api/send-verification' };
