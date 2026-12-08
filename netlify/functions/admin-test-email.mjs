/* POST /api/admin-test-email — admin only,
   body { template: 'verify' | 'reset' | 'delivery' }.
   → {}
   Sends that template, filled with sample data, to the admin's own address. */
import { handler, fail } from './lib/http.mjs';
import { getAuth } from './lib/admin.mjs';
import { sampleEmail } from './lib/emails.mjs';
import { sendMail } from './lib/mail.mjs';

export default handler(async ({ body, user }) => {
  const email = typeof body.template === 'string' ? sampleEmail(body.template) : null;
  if (!email) fail('invalid', 'Choose which email to send: verify, reset or delivery.');

  let to = user.email;
  if (!to) {
    const record = await getAuth().getUser(user.uid);
    to = record.email || '';
  }
  if (!to) fail('invalid', 'The admin account has no email address to send to.');

  await sendMail({ to, subject: `[Test] ${email.subject}`, html: email.html, text: email.text });
  return {};
}, { auth: 'admin' });

export const config = { path: '/api/admin-test-email' };
