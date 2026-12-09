/* POST /api/send-password-reset — anyone, body { email }.
   Always answers {} for a well-formed address, whether or not an account
   uses it. The link lands on account.html?mode=resetPassword&oobCode=…
   Limited per address and per IP (both stored only as hashes). */
import { handler, fail, EMAIL } from './lib/http.mjs';
import { getAuth, getDb } from './lib/admin.mjs';
import { siteUrl } from './lib/config.mjs';
import { mailConfigured, mailNotConfigured, sendMail } from './lib/mail.mjs';
import { resetPasswordEmail } from './lib/emails.mjs';
import { limits } from './lib/ratelimit.mjs';
import { actionLink } from './lib/links.mjs';

const NO_ACCOUNT = new Set(['auth/user-not-found', 'auth/email-not-found']);

async function sendReset(auth, address) {
  let firebaseLink;
  try {
    firebaseLink = await auth.generatePasswordResetLink(address);
  } catch (e) {
    const code = e && typeof e.code === 'string' ? e.code : '';
    // No account with that address: say nothing, send nothing.
    if (!NO_ACCOUNT.has(code)) console.error('[send-password-reset] could not make a reset link:', code || e);
    return;
  }
  try {
    const email = resetPasswordEmail({ link: actionLink(siteUrl(), 'resetPassword', firebaseLink) });
    await sendMail({ to: address, subject: email.subject, html: email.html, text: email.text });
  } catch (e) {
    // Already logged by sendMail. The caller still gets {}: an error here
    // would reveal that the address has an account.
    console.error('[send-password-reset] the reset email was not sent');
  }
}

export default handler(async ({ body, ip, context }) => {
  if (typeof body.email !== 'string') fail('invalid', 'Enter your email address.');
  const address = body.email.trim().toLowerCase();
  if (address.length > 254 || !EMAIL.test(address)) fail('invalid', "That doesn't look like an email address.");

  // Before anything else, so the browser can fall back to Firebase's own email.
  if (!mailConfigured()) throw mailNotConfigured();

  const auth = getAuth();
  await limits.passwordReset(getDb(), address, ip);

  // Looking the account up and sending takes longer than finding nothing.
  // Where Netlify lets the work finish after the response, do that, so the
  // time the answer takes says nothing about whether the address is known.
  const work = sendReset(auth, address);
  if (context && typeof context.waitUntil === 'function') context.waitUntil(work);
  else await work;
  return {};
}, { auth: 'none' });

export const config = { path: '/api/send-password-reset' };
