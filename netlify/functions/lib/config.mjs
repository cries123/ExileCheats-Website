/* ============================================================
   Exile Cheats — server settings read from the environment.
   Nothing secret lives in this file: keys come from Netlify's
   environment variables and are read at the moment they are used.
   ============================================================ */

export const ADMIN_UID = 'nG3q2yxpVUZ2JGOMlpQHyIDPA0A2';

export const DEFAULT_SITE_URL = 'https://exilecheats.net';
export const DEFAULT_MAIL_FROM = 'Exile Cheats <noreply@exilecheats.net>';
export const DEFAULT_BUCKET = 'exile-d3f11.firebasestorage.app';

export const RESET_WINDOW_DAYS = 30;
export const DAY_MS = 86400000;

export function env(name) {
  const value = process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

/* The public address of the site, without a trailing slash. Anything that
   isn't a plain http(s) address falls back to the live site. */
export function siteUrl() {
  const raw = env('SITE_URL');
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        return (url.origin + url.pathname).replace(/\/+$/, '');
      }
    } catch { /* fall through to the default */ }
  }
  return DEFAULT_SITE_URL;
}

/* Firestore hands back Timestamp objects, the tests hand back Dates, and
   the admin panel may have saved a number or a string. All become an ISO
   string, or null when there is nothing usable. */
export function toIso(value) {
  if (value === null || value === undefined || value === '') return null;
  let date;
  if (value instanceof Date) date = value;
  else if (typeof value.toDate === 'function') date = value.toDate();
  else if (typeof value === 'number') date = new Date(value);
  else if (typeof value === 'string') date = new Date(value);
  else if (typeof value.seconds === 'number') date = new Date(value.seconds * 1000);
  else if (typeof value._seconds === 'number') date = new Date(value._seconds * 1000);
  else return null;
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function toMillis(value) {
  const iso = toIso(value);
  return iso ? Date.parse(iso) : null;
}

/* For log lines: enough of a key to recognise it, never the whole thing. */
export function maskKey(key) {
  const text = String(key || '');
  return text.length <= 6 ? '***' : text.slice(0, 4) + '…' + text.slice(-2);
}
