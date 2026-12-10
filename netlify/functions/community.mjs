/* GET /api/community — public, for the home page, the footer and the menu.
     → { ok, reviews: { count, average, perStar, latest: [review] }, discord }
   review:  { stars, text, name, product, createdAt }   newest first, at most 6
   discord: { url, members, online } | null
     null when Discord can't be reached or the invite is dead;
     the pages then leave every Discord number out rather than guess one.

   Reviews are the ones customers left with the Discord bot (/api/bot-review):
   only paid, delivered orders can be reviewed, and removed reviews are left
   out of both the numbers and the list. Only what the review card in Discord
   already shows publicly is sent here: never the order, email or account.

   The answer is cached for a few minutes by the browser and the CDN, so a
   busy page costs one Firestore read and one Discord call per few minutes. */
import { json } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { env, toIso } from './lib/config.mjs';

export const LATEST = 6;
/* The server's public invite. DISCORD_INVITE in Netlify overrides it. */
export const DEFAULT_INVITE = 'https://discord.gg/FyayAb8FSV';
export const inviteSetting = () => env('DISCORD_INVITE') || DEFAULT_INVITE;
const DISCORD_TIMEOUT_MS = 4000;
const CACHE = {
  'cache-control': 'public, max-age=120',
  'netlify-cdn-cache-control': 'public, durable, s-maxage=300, stale-while-revalidate=3600'
};

/* "https://discord.gg/abc", "discord.com/invite/abc" or just "abc" → "abc". */
export function inviteCode(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]{2,64})\/?$/.exec(raw);
  if (m) return m[1];
  return /^[A-Za-z0-9-]{2,64}$/.test(raw) ? raw : '';
}

export async function reviewSummary(db) {
  const snap = await db.collection('reviews').get();
  const perStar = [0, 0, 0, 0, 0];
  const kept = [];
  for (const doc of snap.docs) {
    const r = doc.data();
    if (!r || r.removedAt) continue;
    const stars = Number(r.stars);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) continue;
    perStar[stars - 1] += 1;
    kept.push({ ...r, stars });
  }
  const count = kept.length;
  const sum = kept.reduce((n, r) => n + r.stars, 0);
  const latest = kept
    .map(r => ({ r, at: toIso(r.createdAt) }))
    .filter(x => x.at && typeof x.r.text === 'string' && x.r.text.trim())
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, LATEST)
    .map(({ r, at }) => ({
      stars: r.stars,
      text: r.text.trim().slice(0, 500),
      name: String(r.discordName || 'A customer').slice(0, 64),
      product: String(r.productName || 'Exile').slice(0, 64),
      createdAt: at
    }));
  return { count, average: count ? Math.round((sum / count) * 100) / 100 : 0, perStar, latest };
}

export async function discordSummary() {
  const code = inviteCode(inviteSetting());
  if (!code) return null;
  try {
    const response = await fetch(`https://discord.com/api/v10/invites/${encodeURIComponent(code)}?with_counts=true`, {
      headers: { 'user-agent': 'ExileCheatsSite (https://exilecheats.net, 1.0)' },
      signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS)
    });
    if (!response.ok) {
      console.error(`[community] Discord answered ${response.status} for the invite`);
      return null;
    }
    const data = await response.json();
    const members = Number(data.approximate_member_count);
    const online = Number(data.approximate_presence_count);
    return {
      url: `https://discord.gg/${code}`,
      members: Number.isFinite(members) ? members : null,
      online: Number.isFinite(online) ? online : null
    };
  } catch (e) {
    console.error('[community] could not reach Discord:', e && e.name ? e.name : e);
    return null;
  }
}

export default async (request) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json(405, { ok: false, code: 'invalid', message: 'This address only accepts GET requests.' }, { allow: 'GET' });
  }
  const [reviews, discord] = await Promise.all([
    reviewSummary(getDb()).catch(e => {
      console.error('[community] could not read the reviews:', e && e.message ? e.message : e);
      return null;
    }),
    discordSummary()
  ]);
  return json(200, { ok: true, reviews, discord }, reviews ? CACHE : { 'cache-control': 'no-store' });
};

export const config = { path: '/api/community' };
