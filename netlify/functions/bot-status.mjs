/* POST /api/bot-status — for the Discord bot only (header x-chat-bot-secret).
     { action: 'get' }
       → { status, products }
     { action: 'set', cheatStatus, from, by }
       → { changed, status }
   The one shared status of Exile RR: the site/status document the website's
   Status, home and Buy pages read and the dashboard's Status page writes.
   The bot's live status board shows it, and the game-update and deploy
   webhooks change it:
     'Game Updated' → { cheatStatus: 'updating', from: 'undetected' }
     'Update Live'  → { cheatStatus: 'undetected', from: 'updating' }
   from: the change is made only while the status is that one, so a webhook
   never overrides a status staff set by hand (Detected stays Detected).

   status: { cheatStatus, gameVersion, since, updatedAt, changedBy }
     since  when the current status began (undetectedSince while undetected)
   products: [{ id, name, game, released, stage }] in catalog order. */
import { handler, fail } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { toIso } from './lib/config.mjs';
import { requireBot } from './lib/bot.mjs';
import { getAllProducts } from './lib/catalog.mjs';

const STATUSES = new Set(['undetected', 'updating', 'detected']);

export function statusOut(data) {
  if (!data || !STATUSES.has(data.cheatStatus)) return null;
  const since = data.cheatStatus === 'undetected'
    ? (data.undetectedSince || data.statusSince || data.updatedAt)
    : (data.statusSince || data.updatedAt);
  return {
    cheatStatus: data.cheatStatus,
    gameVersion: typeof data.gameVersion === 'string' ? data.gameVersion : '',
    since: toIso(since),
    updatedAt: toIso(data.updatedAt),
    changedBy: typeof data.changedBy === 'string' ? data.changedBy : ''
  };
}

export default handler(async ({ body, request }) => {
  requireBot(request);
  const db = getDb();
  const ref = db.collection('site').doc('status');

  if (body.action === 'get') {
    const [snap, products] = await Promise.all([ref.get(), getAllProducts(db)]);
    return {
      status: statusOut(snap.exists ? snap.data() : null),
      products: Object.values(products).map(p => ({ id: p.id, name: p.name, game: p.game, released: p.released, stage: p.stage }))
    };
  }

  if (body.action === 'set') {
    const cheatStatus = String(body.cheatStatus ?? '');
    if (!STATUSES.has(cheatStatus)) fail('invalid', 'Unknown status.');
    const from = body.from === undefined || body.from === null ? null : String(body.from);
    if (from !== null && !STATUSES.has(from)) fail('invalid', 'Unknown status.');
    const by = String(body.by ?? 'Discord').slice(0, 80);

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists ? snap.data() : {};
      if (current.cheatStatus === cheatStatus || (from !== null && current.cheatStatus !== from)) {
        return { changed: false, data: current };
      }
      const now = new Date().toISOString();
      const data = {
        cheatStatus,
        statusSince: now,
        undetectedSince: cheatStatus === 'undetected' ? now : null,
        daysUndetected: 0,
        updatedAt: now,
        changedBy: by
      };
      tx.set(ref, data, { merge: true });
      return { changed: true, data: { ...current, ...data } };
    });
    return { changed: result.changed, status: statusOut(result.data) };
  }

  fail('invalid', 'Unknown action.');
}, { auth: 'none' });

export const config = { path: '/api/bot-status' };
