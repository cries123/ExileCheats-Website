/* ============================================================
   Exile Cheats — KeyAuth Seller API client.

   Needs KEYAUTH_SELLER_KEY (KeyAuth dashboard → your application →
   Seller settings). The Seller API is only available on KeyAuth's
   Seller subscription: https://docs.keyauth.cc/folder-819595 says
   "You must have the seller subscription in order to use the seller api."

   Every call is a GET to https://keyauth.win/api/seller/ with the
   seller key, a `type` and the arguments in the query string. The
   published reference pages give the request only (their response
   schemas are empty objects), so the response fields below come from
   KeyAuth's own open-source code and are read defensively:

   1. License info
      docs:   https://docs.keyauth.cc/sellerapi/licenses/retrieve-license-information
      call:   ?sellerkey=…&type=info&key=<license>
      found:  { "success": true, "duration": "<seconds>", "hwid": "", "note": "",
                "status": "Not Used" | "Used" | "Banned", "level": "1",
                "createdby": "…", "usedby": "<username>", "usedon": "<unix seconds>",
                "creationdate": "<unix seconds>" }
      absent: { "success": false, "message": "Key Not Found" }
      source: api/seller/index.php `case 'info'` in a 2022 copy of
              github.com/KeyAuth/KeyAuth-Source-Code; status/level/createdby/
              creationdate are also read by the current official Discord bot
              (github.com/KeyAuth/KeyAuth-Discord-Bot commands/Licenses/LicenseInfo.js).

   2. User data (subscription expiry, HWID)
      docs:   https://docs.keyauth.cc/sellerapi/users/retrieve-user-data
      call:   ?sellerkey=…&type=userdata&user=<username>
      found:  { "success": true, "username": "…",
                "subscriptions": [ { "subscription": "default", "expiry": "<unix seconds>", "timeleft": 123 } ],
                "ip": "…", "hwid": "<string or null>", "createdate": "…",
                "lastlogin": "…", "cooldown": "…", "token": "…" }
              (the old source lists only subscriptions that have not expired)
      absent: { "success": false, "message": "User not found" }
      source: same file `case 'userdata'`; hwid/lastlogin/subscriptions[0].expiry
              are read by the Discord bot's commands/Users/UserData.js.

   3. Reset a user's HWID
      docs:   https://docs.keyauth.cc/sellerapi/users/reset-users-hwid
      call:   ?sellerkey=…&type=resetuser&user=<username>
      ok:     { "success": true, "message": "Successfully reset user!" }
      fail:   { "success": false, "message": "Failed to reset user!" }
              KeyAuth answers "failed" both when the user does not exist and
              when the HWID was already empty (includes/misc/user.php
              resetSingular: UPDATE … SET hwid = NULL, failure when no row
              changed), so the caller checks the HWID first.

   4. Staff changes (admin panel only)
      extend:    ?type=extend&user=<username>&sub=<subscription>&expiry=<DAYS>&activeOnly=<0|1>
                 docs: https://docs.keyauth.cc/sellerapi/users/extend-users-subscription
                 user "all" extends every user; expiry is in days.
      subtract:  ?type=subtract&user=<username>&sub=<subscription>&seconds=<SECONDS>
                 docs: https://docs.keyauth.cc/sellerapi/users/subtract-time-from-users-subscription
      banuser:   ?type=banuser&user=<username>&reason=<text>
                 docs: https://docs.keyauth.cc/sellerapi/users/ban-user
      unbanuser: ?type=unbanuser&user=<username>
                 docs: https://docs.keyauth.cc/sellerapi/users/unban-user
      KeyAuth has no "set this exact end date"; time is only added or taken away.
      The docs leave the response bodies empty, so only `success` is trusted.
      The subscription name comes from the user's own userdata; when none is
      listed (an expired user), KEYAUTH_SUBSCRIPTION or 'default' is used.

   Which user a license belongs to: with license-only login KeyAuth
   registers a user whose username AND password are the license key
   (api/1.2/index.php `case 'license'` calls
   register($checkkey, $checkkey, $checkkey, …) in the current source;
   https://docs.keyauth.cc/api/getting-started/license/license-login says the
   first use "will 'register' the user, and then turn the license into a
   user"). The license row's `usedby` holds that username, so it is used
   when present and the key itself is the fallback. A license deleted
   from KeyAuth after use leaves its user behind, so a missing license
   is double-checked against a user of the same name.

   An invalid seller key answers with a non-JSON body and HTTP 404
   ("Invalid seller key length…") or { success:false, message:"No
   application with specified seller key found" }. Both count as an
   upstream failure here, never as "key not found".
   ============================================================ */
import { ApiError, notConfigured } from './errors.mjs';
import { env, maskKey } from './config.mjs';

const ENDPOINT = 'https://keyauth.win/api/seller/';
const TIMEOUT_MS = 5000;

export const keyauthConfigured = () => Boolean(env('KEYAUTH_SELLER_KEY'));

export const keyauthNotConfigured = () => notConfigured("Key checks aren't set up on the site yet.");

const upstream = (message = "We couldn't reach the license server just now. Try again in a minute.") =>
  new ApiError('upstream', message);

const text = (value) => (value === null || value === undefined ? '' : String(value).trim());

/* Unix seconds (number or numeric string) → milliseconds, or null. */
function secondsToMs(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : null;
}

async function call(params) {
  const sellerKey = env('KEYAUTH_SELLER_KEY');
  if (!sellerKey) throw keyauthNotConfigured();

  // The seller key travels in the query string (KeyAuth's design), so the
  // address is never logged.
  const query = new URLSearchParams({ sellerkey: sellerKey, ...params });

  let response;
  try {
    response = await fetch(`${ENDPOINT}?${query.toString()}`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (e) {
    console.error(`[keyauth] ${params.type}: request failed (${e && e.name ? e.name : 'error'})`);
    throw upstream();
  }

  let data = null;
  try { data = await response.json(); } catch { /* not JSON */ }

  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.success !== 'boolean') {
    console.error(`[keyauth] ${params.type}: unexpected answer, HTTP ${response.status}`);
    throw upstream();
  }
  return data;
}

const messageOf = (data) => text(data.message).toLowerCase();

/* The KeyAuth subscription that keys unlock. Users carry their own name in
   userdata; this is the fallback and the one "add to everyone" extends. */
export const defaultSubscription = () => env('KEYAUTH_SUBSCRIPTION') || 'default';

function interpretUser(data) {
  const subscriptions = Array.isArray(data.subscriptions) ? data.subscriptions : [];
  let expiresMs = null;
  let subscription = '';
  for (const sub of subscriptions) {
    const ms = sub && typeof sub === 'object' ? secondsToMs(sub.expiry) : null;
    if (ms && (!expiresMs || ms > expiresMs)) { expiresMs = ms; subscription = text(sub.subscription); }
  }
  const banned = text(data.banned);
  return {
    found: true,
    username: text(data.username),
    hwidBound: text(data.hwid) !== '' && text(data.hwid).toLowerCase() !== 'null',
    banned: banned !== '' && banned !== '0' && banned.toLowerCase() !== 'false' && banned.toLowerCase() !== 'null',
    expiresMs,
    subscription
  };
}

/* One client per request: answers are remembered for that request only. */
export function createKeyAuth({ now = () => Date.now() } = {}) {
  const cache = new Map();

  const remember = (id, load) => {
    if (!cache.has(id)) {
      const pending = load();
      cache.set(id, pending);
      pending.catch(() => cache.delete(id));
    }
    return cache.get(id);
  };

  /* (a) Does this license exist, and what state is it in? */
  function fetchLicense(key) {
    return remember('license:' + key, async () => {
      const data = await call({ type: 'info', key });
      if (data.success !== true) {
        const message = messageOf(data);
        if (message.includes('key not found') && !message.includes('seller')) return { found: false };
        console.error(`[keyauth] info ${maskKey(key)}: refused (${message.slice(0, 120)})`);
        throw upstream();
      }
      return {
        found: true,
        status: text(data.status).toLowerCase(),   // 'not used' | 'used' | 'banned'
        usedBy: text(data.usedby),
        usedOnMs: secondsToMs(data.usedon),
        durationSeconds: Number.isFinite(Number(data.duration)) ? Number(data.duration) : null
      };
    });
  }

  /* (c) A user's subscription expiry, HWID and ban flag. */
  function fetchUser(username) {
    return remember('user:' + username, async () => {
      const data = await call({ type: 'userdata', user: username });
      if (data.success !== true) {
        const message = messageOf(data);
        if (message.includes('user not found')) return { found: false };
        console.error(`[keyauth] userdata ${maskKey(username)}: refused (${message.slice(0, 120)})`);
        throw upstream();
      }
      return interpretUser(data);
    });
  }

  function fromUser(user, { username, durationDays = null }) {
    const base = { exists: true, username, durationDays };
    if (user.banned) return { ...base, state: 'banned', expiresAt: iso(user.expiresMs), hwidBound: user.hwidBound };
    if (user.expiresMs && user.expiresMs > now()) {
      return { ...base, state: 'active', expiresAt: iso(user.expiresMs), hwidBound: user.hwidBound };
    }
    return { ...base, state: 'expired', expiresAt: iso(user.expiresMs), hwidBound: user.hwidBound };
  }

  /* Everything the site needs to know about one key, in the contract's terms:
       { exists: false }
       { exists: true, state: 'unused' | 'active' | 'expired' | 'banned',
         expiresAt: ISO string or null, hwidBound: boolean,
         username: KeyAuth user the key belongs to ('' while unused),
         durationDays: plan length KeyAuth holds for the key, or null }
     Throws `not-configured` without the seller key and `upstream` when
     KeyAuth cannot be reached or answers something unexpected. */
  async function lookupKey(key) {
    const license = await fetchLicense(key);

    if (!license.found) {
      // A used license can be deleted in KeyAuth while its user lives on.
      const user = await fetchUser(key);
      if (!user.found) return { exists: false };
      return fromUser(user, { username: key });
    }

    const durationDays = license.durationSeconds && license.durationSeconds >= 86400
      ? Math.round(license.durationSeconds / 86400)
      : null;

    if (license.status === 'banned') {
      return { exists: true, state: 'banned', expiresAt: null, hwidBound: false, username: license.usedBy, durationDays };
    }

    const used = license.status === 'used' || (license.status !== 'not used' && license.usedBy !== '');
    if (!used) {
      return { exists: true, state: 'unused', expiresAt: null, hwidBound: false, username: '', durationDays };
    }

    // `usedby` is the documented-by-source owner; the key itself is the
    // username under license-only login. Try both before giving up.
    let username = license.usedBy || key;
    let user = await fetchUser(username);
    if (!user.found && username !== key) {
      const byKey = await fetchUser(key);
      if (byKey.found) { user = byKey; username = key; }
    }
    if (!user.found) {
      // Used, but the user has been removed (KeyAuth can delete expired users).
      const endedMs = license.usedOnMs && license.durationSeconds
        ? license.usedOnMs + license.durationSeconds * 1000
        : null;
      return {
        exists: true,
        state: 'expired',
        expiresAt: endedMs && endedMs <= now() ? iso(endedMs) : null,
        hwidBound: false,
        username: '',
        durationDays
      };
    }

    const result = fromUser(user, { username, durationDays });
    if (result.state === 'expired' && !result.expiresAt && license.usedOnMs && license.durationSeconds) {
      // No live subscription is listed for an expired user; estimate when it
      // ended from first use + plan length (only shown if that is in the past).
      const endedMs = license.usedOnMs + license.durationSeconds * 1000;
      if (endedMs <= now()) result.expiresAt = iso(endedMs);
    }
    return result;
  }

  /* (b) Clear the HWID lock of a KeyAuth user. */
  async function resetHwid(username) {
    const data = await call({ type: 'resetuser', user: username });
    cache.delete('user:' + username);
    if (data.success !== true) {
      console.error(`[keyauth] resetuser ${maskKey(username)}: refused (${messageOf(data).slice(0, 120)})`);
      throw upstream("The license server didn't accept the reset. Try again in a minute.");
    }
    return true;
  }

  /* (d) Staff changes. Each throws `upstream` when KeyAuth refuses. */
  async function change(params, refusal) {
    const data = await call(params);
    if (params.user) cache.delete('user:' + params.user);
    if (params.key) cache.delete('license:' + params.key);
    if (data.success !== true) {
      console.error(`[keyauth] ${params.type} ${params.user === 'all' ? 'all' : maskKey(params.user || '')}: refused (${messageOf(data).slice(0, 120)})`);
      throw upstream(refusal);
    }
    return true;
  }

  async function subscriptionOf(username) {
    const user = await fetchUser(username);
    if (!user.found) throw upstream("The license server doesn't have a user for this key any more.");
    return user.subscription || defaultSubscription();
  }

  async function addDays(username, days) {
    const sub = await subscriptionOf(username);
    return change({ type: 'extend', user: username, sub, expiry: String(days), activeOnly: '0' },
      "The license server didn't accept the extra time. Try again in a minute.");
  }

  async function removeSeconds(username, seconds) {
    const sub = await subscriptionOf(username);
    return change({ type: 'subtract', user: username, sub, seconds: String(seconds) },
      "The license server didn't accept the change. Try again in a minute.");
  }

  /* Adds days to every user whose subscription is still running. */
  function addDaysToAllActive(days) {
    return change({ type: 'extend', user: 'all', sub: defaultSubscription(), expiry: String(days), activeOnly: '1' },
      "The license server didn't accept the extra time. Try again in a minute.");
  }

  function ban(username, reason) {
    return change({ type: 'banuser', user: username, reason },
      "The license server didn't accept the ban. Try again in a minute.");
  }

  function unban(username) {
    return change({ type: 'unbanuser', user: username },
      "The license server didn't accept the unban. Try again in a minute.");
  }

  /* (e) Licenses themselves (docs.keyauth.cc/sellerapi/licenses).
     A license ban works on unused keys too; userToo=0 leaves the user to
     banuser, which reports its own result. */
  function banLicense(key, reason) {
    return change({ type: 'ban', key, reason, userToo: '0' },
      "The license server didn't accept the ban. Try again in a minute.");
  }
  function unbanLicense(key) {
    return change({ type: 'unban', key },
      "The license server didn't accept the unban. Try again in a minute.");
  }

  /* Makes new licenses. expiry is in days; in the mask, * is a random
     character; character 1 = mixed case, 2 = upper, 3 = lower. → [key] */
  async function generate({ amount, mask, character, level, days, note, owner }) {
    const params = {
      type: 'add', format: 'json', expiry: String(days), mask, amount: String(amount),
      character: String(character), level: String(level)
    };
    if (note) params.note = note;
    if (owner) params.owner = owner;
    const data = await call(params);
    if (data.success !== true) {
      console.error(`[keyauth] add: refused (${messageOf(data).slice(0, 120)})`);
      throw upstream(text(data.message) ? `The license server said: ${text(data.message).slice(0, 200)}` : "The license server didn't make the keys. Try again in a minute.");
    }
    const keys = Array.isArray(data.keys) ? data.keys : (data.key ? [data.key] : []);
    const clean = keys.map(k => (typeof k === 'string' ? k : k && k.key)).map(text).filter(Boolean);
    if (clean.length !== amount) {
      console.error(`[keyauth] add: asked for ${amount}, got ${clean.length}`);
      if (!clean.length) throw upstream("The license server said it made the keys but sent none back. Check KeyAuth's Licenses page before trying again.");
    }
    return clean;
  }

  return { fetchLicense, fetchUser, lookupKey, resetHwid, addDays, removeSeconds, addDaysToAllActive, ban, unban, banLicense, unbanLicense, generate };
}

function iso(ms) {
  return ms ? new Date(ms).toISOString() : null;
}
