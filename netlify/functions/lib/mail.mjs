/* ============================================================
   Exile Cheats — sending email through Resend.

   API used (checked against https://resend.com/docs/api-reference/emails/send-email
   and https://resend.com/docs/api-reference/errors, December 2026):

     POST https://api.resend.com/emails
     Authorization: Bearer <RESEND_API_KEY>
     Content-Type: application/json
     Idempotency-Key: <optional, up to 256 chars, remembered for 24 hours>
     { "from": "Name <address>", "to": ["address"], "subject": "…",
       "html": "…", "text": "…", "reply_to": "address" (optional) }

     success → 200 { "id": "<uuid>" }
     failure → 4xx/5xx { "statusCode": 422, "name": "validation_error", "message": "…" }
       401 missing_api_key / restricted_api_key, 403 validation_error
       (sending domain not verified, or a test key sending to someone
       else), 422 invalid fields, 429 rate_limit_exceeded /
       daily_quota_exceeded / monthly_quota_exceeded, 5xx on their side.

   The `from` address must be on a domain verified in Resend, or every
   send is refused with 403.
   ============================================================ */
import { ApiError, notConfigured } from './errors.mjs';
import { env, DEFAULT_MAIL_FROM } from './config.mjs';

const ENDPOINT = 'https://api.resend.com/emails';
const TIMEOUT_MS = 8000;

export const mailConfigured = () => Boolean(env('RESEND_API_KEY'));

export const mailNotConfigured = () => notConfigured("Email isn't set up on the site yet.");

const sendFailed = () => new ApiError('upstream', "We couldn't send the email just now. Try again in a minute.");

/* Sends one message. Resolves to { id } (Resend's id for the message).
   Throws `not-configured` without RESEND_API_KEY and `upstream` when
   Resend refuses or cannot be reached. */
export async function sendMail({ to, subject, html, text, idempotencyKey }) {
  const apiKey = env('RESEND_API_KEY');
  if (!apiKey) throw mailNotConfigured();

  const recipient = String(to || '').trim();
  if (!recipient || !subject || !html) {
    console.error('[mail] refused to send: missing recipient, subject or body');
    throw sendFailed();
  }

  const message = {
    from: env('MAIL_FROM') || DEFAULT_MAIL_FROM,
    to: [recipient],
    subject: String(subject),
    html: String(html)
  };
  if (text) message.text = String(text);
  const replyTo = env('MAIL_REPLY_TO');
  if (replyTo) message.reply_to = replyTo;

  const headers = {
    authorization: `Bearer ${apiKey}`,
    'content-type': 'application/json'
  };
  if (idempotencyKey) headers['idempotency-key'] = String(idempotencyKey).slice(0, 256);

  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (e) {
    console.error('[mail] could not reach Resend:', e && e.name ? e.name : 'error');
    throw sendFailed();
  }

  let data = null;
  try { data = await response.json(); } catch { /* not JSON */ }

  if (!response.ok) {
    const name = data && typeof data.name === 'string' ? data.name : 'unknown';
    const detail = data && typeof data.message === 'string' ? data.message.slice(0, 300) : '';
    console.error(`[mail] Resend refused the message: HTTP ${response.status} ${name} ${detail}`);
    if (response.status === 401 || response.status === 403) {
      console.error('[mail] check RESEND_API_KEY and that the MAIL_FROM domain is verified in Resend.');
    }
    throw sendFailed();
  }

  return { id: data && typeof data.id === 'string' ? data.id : null };
}
