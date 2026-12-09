/* POST /api/bot-review — for the Discord bot only (header x-chat-bot-secret).
     { action: 'submit', guildId, discordUserId, discordName, orderId, stars, text }
       → { review: { orderId, productName, stars, text }, code, percent, stats }
       | { refused: 'not-found' | 'already-reviewed' }
     { action: 'attach', orderId, messageId }            → { attached: true }
     { action: 'remove', guildId, orderId | messageId, by } → { removed, messageId, stats }
     { action: 'stats', guildId }                        → { stats }
   Only a delivered, paid order can be reviewed, once ever. Every review,
   whatever its stars, earns a single-use discount code (the panel in
   Discord says so). A wrong order number and someone else's unknown one
   get the same answer, so nothing reveals which orders exist. */
import { randomInt } from 'node:crypto';
import { handler, fail, requireString } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { ORDER_ID, ORDER_ALPHABET } from './lib/orders.mjs';
import { getProduct } from './lib/catalog.mjs';
import { consume, HOUR } from './lib/ratelimit.mjs';
import { requireBot, discordId, readSettings, reviewStats, reviewStub as stub } from './lib/bot.mjs';

export const TEXT_MIN = 10;
export const TEXT_MAX = 500;
const ATTEMPTS_PER_HOUR = 5;

const rewardCode = () => {
  let code = 'REVIEW-';
  for (let i = 0; i < 6; i++) code += ORDER_ALPHABET[randomInt(ORDER_ALPHABET.length)];
  return code;
};
const orderIdOf = (value) => {
  const id = String(value ?? '').trim().toUpperCase();
  return ORDER_ID.test(id) ? id : '';
};

async function submit(db, body) {
  const guildId = discordId(body.guildId, 'The server');
  const discordUserId = discordId(body.discordUserId, 'The member');
  const discordName = String(body.discordName ?? '').trim().slice(0, 64) || 'A member';
  const stars = Number(body.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) fail('invalid', 'Pick 1 to 5 stars.');
  const text = requireString(String(body.text ?? '').trim(), { name: 'Your review', max: TEXT_MAX });
  if (text.length < TEXT_MIN) fail('invalid', `Write at least ${TEXT_MIN} characters.`);

  await consume(db, `review_${discordUserId}`, {
    kind: 'review', max: ATTEMPTS_PER_HOUR, windowMs: HOUR,
    message: (wait) => `Too many tries. Try again in ${wait}.`
  });

  const orderId = orderIdOf(body.orderId);
  if (!orderId) return { refused: 'not-found' };
  const settings = await readSettings(db, guildId);
  const percent = settings.discountPercent;
  const now = new Date();
  const reviewRef = db.collection('reviews').doc(orderId);
  const orderRef = db.collection('orders').doc(orderId);

  const result = await db.runTransaction(async (tx) => {
    const [orderSnap, reviewSnap] = await Promise.all([tx.get(orderRef), tx.get(reviewRef)]);
    const order = orderSnap.exists ? orderSnap.data() : null;
    if (!order || order.status !== 'delivered' || !(Number(order.price) > 0)) return { refused: 'not-found' };
    if (reviewSnap.exists) return { refused: 'already-reviewed' };

    let code = rewardCode();
    let codeRef = db.collection('discount_codes').doc(code);
    if ((await tx.get(codeRef)).exists) { code = rewardCode(); codeRef = db.collection('discount_codes').doc(code); }

    const review = {
      orderId, guildId, uid: order.uid ?? null, productId: order.productId || null, productName: null,
      stars, text, discordUserId, discordName, messageId: null, code, createdAt: now, removedAt: null, removedBy: null
    };
    tx.set(reviewRef, review);
    tx.set(codeRef, { percent, label: `Review reward · ${orderId}`, active: true, uses: 0, maxUses: 1, createdAt: now });
    return { review, code };
  });
  if (result.refused) return result;

  const product = result.review.productId ? await getProduct(db, result.review.productId) : null;
  const productName = product ? product.name : 'Exile';
  await reviewRef.update({ productName });
  return {
    review: { orderId, productName, stars, text },
    code: result.code,
    percent,
    stats: await reviewStats(db, guildId)
  };
}

async function remove(db, body) {
  const guildId = discordId(body.guildId, 'The server');
  let ref = null;
  const orderId = orderIdOf(body.orderId);
  if (orderId) ref = db.collection('reviews').doc(orderId);
  else {
    const messageId = discordId(body.messageId, 'The review');
    const found = await db.collection('reviews').where('messageId', '==', messageId).get();
    if (!found.empty) ref = found.docs[0].ref;
  }
  const snap = ref ? await ref.get() : null;
  const review = snap && snap.exists ? snap.data() : null;
  if (!review || review.guildId !== guildId || review.removedAt) return { removed: false };
  await ref.set(stub(review, String(body.by ?? '').slice(0, 64), new Date()));
  return { removed: true, messageId: review.messageId || null, stats: await reviewStats(db, guildId) };
}

export default handler(async ({ body, request }) => {
  requireBot(request);
  const db = getDb();
  switch (body.action) {
    case 'submit': return submit(db, body);
    case 'attach': {
      const orderId = orderIdOf(body.orderId);
      const messageId = discordId(body.messageId, 'The message');
      const ref = db.collection('reviews').doc(orderId || 'none');
      const snap = await ref.get();
      if (!orderId || !snap.exists || snap.data().removedAt) return { attached: false };
      await ref.update({ messageId });
      return { attached: true };
    }
    case 'remove': return remove(db, body);
    case 'stats': return { stats: await reviewStats(db, discordId(body.guildId, 'The server')) };
    default: fail('invalid', 'Unknown action.');
  }
}, { auth: 'none' });

export const config = { path: '/api/bot-review' };
