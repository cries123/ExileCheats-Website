/* ============================================================
   Exile Cheats — rate limits, kept in `mail_log` docs.
   One doc per thing being limited (an account, a hashed email
   address, a hashed IP address). Each holds a counter for the
   current window: { kind, count, windowStart, lastAt, expireAt }.
   Email addresses and IPs are stored only as SHA-256 hashes.
   `expireAt` is there so a Firestore TTL policy on that field can
   clear old docs; nothing breaks if no policy is set.
   ============================================================ */
import { createHash } from 'node:crypto';
import { ApiError } from './errors.mjs';
import { toMillis } from './config.mjs';

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const hashId = (value) =>
  createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex').slice(0, 40);

function waitText(ms) {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 90) return `${Math.max(seconds, 1)} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) return `${minutes} minutes`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

/* Counts one attempt against `mail_log/{id}`. Throws `rate-limited` when
   the window is already full; otherwise records the attempt and returns.
   `message` may be a string or a function of the wait in plain words. */
export async function consume(db, id, { kind, max, windowMs, message }, now = Date.now()) {
  const ref = db.collection('mail_log').doc(id);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : null;
    const startedMs = data ? toMillis(data.windowStart) : null;
    const inWindow = startedMs !== null && now - startedMs < windowMs;
    const count = inWindow ? Number(data.count) || 0 : 0;

    if (count >= max) {
      const wait = waitText(startedMs + windowMs - now);
      const text = typeof message === 'function' ? message(wait) : (message || `Too many attempts. Try again in ${wait}.`);
      throw new ApiError('rate-limited', text);
    }

    const windowStart = inWindow ? new Date(startedMs) : new Date(now);
    tx.set(ref, {
      kind: kind || 'limit',
      count: count + 1,
      windowStart,
      lastAt: new Date(now),
      expireAt: new Date(windowStart.getTime() + windowMs + DAY)
    });
  });
}

/* The limits the endpoints use. */
export const limits = {
  /* Confirmation email: one a minute, twenty a day, per account. */
  async verification(db, uid, now) {
    await consume(db, `verify_min_${uid}`, {
      kind: 'verify', max: 1, windowMs: MINUTE,
      message: (wait) => `We just sent you an email. You can ask for another in ${wait}.`
    }, now);
    await consume(db, `verify_day_${uid}`, {
      kind: 'verify', max: 20, windowMs: DAY,
      message: () => "You've asked for a lot of confirmation emails today. Try again tomorrow."
    }, now);
  },

  /* Password reset: per address (hashed) and per IP (hashed). The same
     answer comes back whether or not the address has an account. */
  async passwordReset(db, email, ip, now) {
    await consume(db, `pwreset_ip_${hashId(ip)}`, {
      kind: 'pwreset-ip', max: 10, windowMs: HOUR,
      message: (wait) => `Too many reset requests from this connection. Try again in ${wait}.`
    }, now);
    await consume(db, `pwreset_min_${hashId(email)}`, {
      kind: 'pwreset-email', max: 1, windowMs: MINUTE,
      message: (wait) => `A reset email was just requested for that address. You can ask again in ${wait}.`
    }, now);
    await consume(db, `pwreset_hour_${hashId(email)}`, {
      kind: 'pwreset-email', max: 5, windowMs: HOUR,
      message: (wait) => `Too many reset requests for that address. Try again in ${wait}.`
    }, now);
  },

  /* Linking a key: ten attempts an hour per account, successful or not. */
  async linkKey(db, uid, now) {
    await consume(db, `link_${uid}`, {
      kind: 'link-key', max: 10, windowMs: HOUR,
      message: (wait) => `Too many attempts to link a key. Try again in ${wait}.`
    }, now);
  },

  /* Trying discount codes: thirty an hour per account. */
  async checkCode(db, uid, now) {
    await consume(db, `code_${uid}`, {
      kind: 'check-code', max: 30, windowMs: HOUR,
      message: (wait) => `Too many codes tried. Try again in ${wait}.`
    }, now);
  }
};

/* Docs this module may have created for one account (used when the account is deleted). */
export const accountLimitIds = (uid) => [`verify_min_${uid}`, `verify_day_${uid}`, `link_${uid}`, `code_${uid}`];
