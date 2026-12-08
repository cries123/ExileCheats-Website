/* ============================================================
   Exile Cheats — the wrapper every endpoint goes through.

   handler(fn, { auth }) returns a Netlify Functions v2 handler that
     - accepts POST only, with a JSON object body of at most ~10 KB;
     - checks the caller's Firebase ID token (Authorization: Bearer …)
       unless auth is 'none';
     - enforces a confirmed email ('verified'), the admin UID ('admin',
       the owner), or a staff permission ('staff' with `permission`: an
       id, or a function of the body returning one);
     - answers { ok: true, ...payload } on success and
       { ok: false, code, message } on failure, always as JSON.

   Stack traces and the text of errors from Firebase, KeyAuth or Resend
   never reach the browser: they go to console.error (Netlify's function
   log) and the caller gets a plain message.
   ============================================================ */
import { ApiError, fail } from './errors.mjs';
import { getAuth, getDb } from './admin.mjs';
import { ADMIN_UID } from './config.mjs';
import { PERMISSIONS } from './permissions.mjs';

export { ApiError, STATUS, fail } from './errors.mjs';

export const MAX_BODY_BYTES = 10 * 1024;

const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff'
});

export function json(status, body, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: extraHeaders ? { ...JSON_HEADERS, ...extraHeaders } : JSON_HEADERS
  });
}

export const ok = (payload = {}) => json(200, { ok: true, ...payload });

export function errorResponse(error) {
  if (error instanceof ApiError) {
    return json(error.status, { ok: false, code: error.code, message: error.message });
  }
  return json(500, { ok: false, code: 'internal', message: 'Something went wrong on our side. Try again in a minute.' });
}

async function readBody(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_BODY_BYTES) fail('invalid', 'That request is too large.', 413);

  let text = '';
  try {
    text = await request.text();
  } catch {
    fail('invalid', 'The request could not be read.');
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) fail('invalid', 'That request is too large.', 413);
  if (!text.trim()) return {};

  let body;
  try {
    body = JSON.parse(text);
  } catch {
    fail('invalid', 'The request was not valid JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('invalid', 'The request was not valid JSON.');
  return body;
}

function bearerToken(request) {
  const header = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : '';
}

export function clientIp(request, context) {
  const fromContext = context && typeof context.ip === 'string' ? context.ip : '';
  return fromContext
    || request.headers.get('x-nf-client-connection-ip')
    || 'unknown';
}

async function identify(request, level) {
  const token = bearerToken(request);
  if (!token) fail('unauthenticated', 'Sign in to continue.');

  const auth = getAuth(); // throws not-configured when the service account is missing

  let decoded;
  try {
    // Admin calls also check that the session has not been revoked.
    decoded = await auth.verifyIdToken(token, level === 'admin' || level === 'staff');
  } catch (e) {
    const code = e && typeof e.code === 'string' ? e.code : '';
    if (code.startsWith('auth/')) {
      fail('unauthenticated', 'Your session has ended. Sign in again.');
    }
    throw e;
  }
  if (!decoded || !decoded.uid) fail('unauthenticated', 'Your session has ended. Sign in again.');

  const isAdmin = decoded.uid === ADMIN_UID;
  let verified = isAdmin || decoded.email_verified === true;

  if (level === 'admin' && !isAdmin) fail('forbidden', "You don't have access to this.");

  // Staff: the owner can do everything; anyone else needs the permission
  // in their staff_members record, read fresh on every call so a change
  // takes effect at once.
  let permissions = isAdmin ? [...PERMISSIONS] : [];
  if (level === 'staff' && !isAdmin) {
    const snap = await getDb().collection('staff_members').doc(decoded.uid).get();
    const list = snap.exists && Array.isArray(snap.data().permissions) ? snap.data().permissions : [];
    permissions = PERMISSIONS.filter(p => list.includes(p));
    if (!permissions.length) fail('forbidden', "You don't have access to this.");
  }

  if (level === 'verified' && !verified) {
    // The token is minted at sign-in and can be up to an hour old. Someone who
    // confirmed their email a moment ago still carries "not verified" in it,
    // so ask Firebase directly before turning them away.
    try {
      const record = await auth.getUser(decoded.uid);
      verified = Boolean(record && record.emailVerified);
    } catch (e) {
      console.error('[http] could not re-check email verification:', e && e.code ? e.code : e);
    }
    if (!verified) fail('unverified', 'Confirm your email address first. Check your inbox for the link we sent.');
  }

  return {
    uid: decoded.uid,
    email: typeof decoded.email === 'string' ? decoded.email : '',
    verified,
    isAdmin,
    permissions,
    authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time * 1000 : null
  };
}

/* auth: 'none' | 'user' | 'verified' | 'admin' | 'staff' (with permission) */
export function handler(fn, { auth = 'user', permission } = {}) {
  return async (request, context = {}) => {
    try {
      if (request.method !== 'POST') {
        return json(405, { ok: false, code: 'invalid', message: 'This address only accepts POST requests.' }, { allow: 'POST' });
      }
      const body = await readBody(request);
      const user = auth === 'none' ? null : await identify(request, auth);
      if (auth === 'staff') {
        const needed = typeof permission === 'function' ? permission(body) : permission;
        // A body naming no known action falls through to the endpoint's own "invalid".
        if (needed && !user.permissions.includes(needed)) fail('forbidden', "Your staff role doesn't allow this.");
      }
      const payload = await fn({ body, user, request, context, ip: clientIp(request, context) });
      return ok(payload && typeof payload === 'object' ? payload : {});
    } catch (error) {
      if (!(error instanceof ApiError)) {
        console.error('[http] unexpected error in', safePath(request), error);
      } else if (error.status >= 500 && error.code !== 'not-configured') {
        console.error('[http]', safePath(request), error.code, error.message);
      }
      return errorResponse(error);
    }
  };
}

function safePath(request) {
  try { return new URL(request.url).pathname; } catch { return '(unknown path)'; }
}

/* Small validators shared by the endpoints. */
export function requireString(value, { name, min = 1, max = 200, pattern } = {}) {
  if (typeof value !== 'string') fail('invalid', `${name} is missing.`);
  const text = value.trim();
  if (text.length < min || text.length > max) fail('invalid', `${name} isn't valid.`);
  if (pattern && !pattern.test(text)) fail('invalid', `${name} isn't valid.`);
  return text;
}

export const PRODUCT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const PLAN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/;
export const EMAIL = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[^\s@<>"'.]{2,}$/;
