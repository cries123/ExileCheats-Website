/* ============================================================
   Exile Cheats — fulfilling an order.

   fulfilOrder() is the one place a key leaves stock. The admin panel
   calls it today (through /api/admin-create-order); a payment webhook
   will call it later. It knows nothing about requests or responses.

   In ONE Firestore transaction it
     - picks an `available` key_stock doc for the product + plan,
     - marks it assigned,
     - creates orders/{EX-XXXXXXXX},
     - creates account_keys/{key} for the customer,
     - counts the use of the discount code, if one was applied.
   The stock doc is read inside the transaction, so when two orders
   reach for the same key Firestore makes one of them start again and
   pick another: two orders can never be given the same key.

   The email goes out after the transaction. If it fails the order
   still stands (the key is on the customer's dashboard); the order is
   flagged `emailError: true` and the caller is told.
   ============================================================ */
import { randomInt } from 'node:crypto';
import { ApiError, fail } from './errors.mjs';
import { getDb } from './admin.mjs';
import { toIso, maskKey } from './config.mjs';
import { getProduct, findPlan } from './catalog.mjs';
import { validKey } from './keys.mjs';
import { deliveryEmail } from './emails.mjs';
import { sendMail } from './mail.mjs';

/* No 0/O, 1/I/L: an order number has to survive being read out or retyped. */
export const ORDER_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const ORDER_ID = /^EX-[2-9A-HJKMNP-Z]{8}$/;
/* Any code the admin panel can create (letters, numbers, dashes, underscores),
   but never a Firestore-reserved id like __name__. */
export const CODE_SHAPE = /^(?!__.*__$)[A-Z0-9_-]{2,32}$/;

export function newOrderId() {
  let id = 'EX-';
  for (let i = 0; i < 8; i++) id += ORDER_ALPHABET[randomInt(ORDER_ALPHABET.length)];
  return id;
}

export const normaliseCode = (value) => (typeof value === 'string' ? value.trim().toUpperCase() : '');

const toCents = (amount) => Math.round(Number(amount) * 100);
const fromCents = (cents) => Math.round(cents) / 100;

/* Price after a percentage off, worked out in cents so 14.99 × 0.9 is 13.49, not 13.491. */
export function discountedPrice(price, percent) {
  return fromCents(Math.round(toCents(price) * (100 - percent) / 100));
}

const BAD_CODE = "That code isn't valid or has run out.";

/* Checks a discount_codes doc. Returns its percentage or throws `not-found`
   with one message for every reason, so codes can't be probed. */
export function discountPercent(data) {
  if (!data || typeof data !== 'object') fail('not-found', BAD_CODE);
  if (data.active !== true) fail('not-found', BAD_CODE);
  const percent = Number(data.percent);
  if (!Number.isInteger(percent) || percent < 1 || percent > 90) fail('not-found', BAD_CODE);
  const maxUses = Number(data.maxUses) || 0;
  const uses = Number(data.uses) || 0;
  if (maxUses > 0 && uses >= maxUses) fail('not-found', BAD_CODE);
  return percent;
}

/* The product and plan being bought. An unknown product is `not-found`;
   a plan that isn't on the product's list (never was, or the owner took
   it off) is `invalid`. */
export async function productAndPlan(db, productId, planId) {
  const product = await getProduct(db, productId);
  if (!product) fail('not-found', "That product doesn't exist.");
  const plan = findPlan(product, planId);
  if (!plan) fail('invalid', "That plan isn't available.");
  return { product, plan };
}

/* Reads a code outside any transaction (for /api/check-code). */
export async function quote(db, { productId, planId, code }) {
  const { product, plan } = await productAndPlan(db, productId, planId);

  let percent = 0;
  const cleanCode = normaliseCode(code);
  if (cleanCode) {
    if (!CODE_SHAPE.test(cleanCode)) fail('not-found', BAD_CODE);
    const snap = await db.collection('discount_codes').doc(cleanCode).get();
    percent = discountPercent(snap.exists ? snap.data() : null);
  }
  return {
    product,
    plan,
    code: cleanCode || null,
    percent,
    price: plan.price,
    finalPrice: percent ? discountedPrice(plan.price, percent) : plan.price
  };
}

/* An orders doc → the contract's Order shape. */
export function toOrder(id, data) {
  const days = Number(data.planDays);
  const price = Number(data.price);
  return {
    id,
    productId: typeof data.productId === 'string' ? data.productId : '',
    planId: typeof data.planId === 'string' ? data.planId : '',
    planDays: Number.isFinite(days) && days > 0 ? days : null,
    price: Number.isFinite(price) ? price : 0,
    discountCode: data.discountCode || null,
    key: typeof data.key === 'string' ? data.key : '',
    status: data.status === 'delivered' ? 'delivered' : 'pending',
    createdAt: toIso(data.createdAt)
  };
}

/* Sends the "your key" email for an order. Throws what sendMail throws. */
export async function sendDeliveryEmail({ to, productName, planDays, key, orderId }) {
  const email = deliveryEmail({ productName, planDays, key, orderId });
  return sendMail({ to, subject: email.subject, html: email.html, text: email.text });
}

const STOCK_BATCH = 10;   // how many available keys to look at per pass
const MAX_PASSES = 6;
const ABORTED = 10;       // Firestore's code for "too much contention, transaction gave up"

const OUT_OF_STOCK = 'There are no keys in stock for that plan right now.';

function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/* Fulfils one order.
     uid, email   the customer's account
     productId, planId
     code         optional discount code
     pricePaid    optional: what was actually paid, when it differs from the
                  list price minus the discount (a manual order, a payment
                  provider's final amount)
     note         optional note for the admin
     source       'admin' | 'checkout'
   Resolves to { order, emailSent, message } where `order` is the contract's
   Order shape. Throws ApiError: `invalid` (bad amount, or a plan that
   isn't available), `not-found` (product or code), `out-of-stock`,
   or `conflict` if the shop is too busy to finish (safe to try again:
   nothing was written). */
export async function fulfilOrder(
  { uid, email, productId, planId, code, pricePaid, note, source },
  { db = getDb(), now = () => new Date() } = {}
) {
  if (!uid || typeof uid !== 'string') fail('invalid', 'The order has no customer account.');
  if (!email || typeof email !== 'string') fail('invalid', 'The order has no email address.');

  const { product, plan } = await productAndPlan(db, productId, planId);

  const cleanCode = normaliseCode(code);
  if (cleanCode && !CODE_SHAPE.test(cleanCode)) fail('not-found', BAD_CODE);

  let paidCents = null;
  if (pricePaid !== undefined && pricePaid !== null && pricePaid !== '') {
    const paid = Number(pricePaid);
    if (!Number.isFinite(paid) || paid < 0 || paid > 100000) fail('invalid', "The price paid isn't a valid amount.");
    paidCents = toCents(paid);
  }

  const cleanNote = typeof note === 'string' ? note.trim().slice(0, 500) : '';
  const orderSource = source === 'checkout' ? 'checkout' : 'admin';

  const stock = db.collection('key_stock');
  const accountKeys = db.collection('account_keys');
  const orders = db.collection('orders');
  const codeRef = cleanCode ? db.collection('discount_codes').doc(cleanCode) : null;

  /* Tries to sell one particular stock doc. Everything that decides the
     outcome is read inside the transaction, so if another order takes the
     same key first, Firestore runs this again and it sees the key is gone.
     Resolves to { id, order } when the sale went through, or { skipped }
     when this key can't be sold (already taken, already linked, unusable).
     The function may run more than once, so it has no side effects of its
     own: nothing is logged or sent from inside it. */
  const sell = (stockRef) => db.runTransaction(async (tx) => {
    // ---- reads (Firestore wants every read before the first write) ----
    const stockSnap = await tx.get(stockRef);
    const entry = stockSnap.exists ? stockSnap.data() : null;
    if (!entry || entry.status !== 'available' || entry.productId !== productId || entry.planId !== planId) {
      return { skipped: 'gone' };
    }

    const key = entry.key;
    const usable = typeof key === 'string' && validKey(key);
    // A key in stock should not already belong to an account. If one does
    // (it was pasted into stock after someone linked it), it is never handed
    // out; it is taken out of stock instead.
    const linked = usable ? await tx.get(accountKeys.doc(key)) : null;
    const takenBy = linked && linked.exists ? linked.data().uid || 'unknown' : null;

    let percent = 0;
    let codeData = null;
    let orderRef = null;
    if (usable && !takenBy) {
      if (codeRef) {
        const codeSnap = await tx.get(codeRef);
        codeData = codeSnap.exists ? codeSnap.data() : null;
        percent = discountPercent(codeData);   // throws `not-found`: nothing is written
      }
      for (let i = 0; i < 5 && !orderRef; i++) {
        const ref = orders.doc(newOrderId());
        const existing = await tx.get(ref);
        if (!existing.exists) orderRef = ref;   // order numbers are never reused
      }
      if (!orderRef) throw new Error('could not find a free order number');
    }

    // ---- writes ----
    const when = now();
    if (!usable) {
      tx.update(stockRef, { status: 'assigned', assignedTo: null, assignedAt: when, problem: 'unusable key' });
      return { skipped: 'unusable', key };
    }
    if (takenBy) {
      tx.update(stockRef, { status: 'assigned', assignedTo: takenBy, assignedAt: when, problem: 'linked before sale' });
      return { skipped: 'linked', key };
    }

    const listPrice = plan.price;
    const price = paidCents !== null
      ? fromCents(paidCents)
      : (percent ? discountedPrice(listPrice, percent) : listPrice);

    const order = {
      uid,
      email,
      productId,
      planId,
      planDays: plan.days,
      price,
      listPrice,
      discountCode: codeRef ? cleanCode : null,
      discountPercent: percent,
      key,
      status: 'delivered',
      source: orderSource,
      note: cleanNote,
      createdAt: when,
      deliveredAt: when
    };

    tx.update(stockRef, { status: 'assigned', assignedTo: uid, orderId: orderRef.id, assignedAt: when });
    tx.set(orderRef, order);
    tx.set(accountKeys.doc(key), {
      uid,
      productId,
      planId,
      planDays: plan.days,
      source: 'purchase',
      orderId: orderRef.id,
      linkedAt: when,
      lastResetAt: null,
      resetCount: 0
    });
    if (codeRef) tx.update(codeRef, { uses: (Number(codeData.uses) || 0) + 1 });

    return { id: orderRef.id, order };
  });

  // Look at a handful of available keys and try them in a random order, so
  // orders arriving together mostly reach for different keys. The list is
  // only a hint: sell() re-reads the key inside its transaction.
  let saved = null;
  let busy = false;
  for (let pass = 0; pass < MAX_PASSES && !saved; pass++) {
    const available = await stock
      .where('productId', '==', productId)
      .where('planId', '==', planId)
      .where('status', '==', 'available')
      .limit(STOCK_BATCH)
      .get();
    if (available.empty) fail('out-of-stock', OUT_OF_STOCK);

    busy = false;
    for (const doc of shuffled(available.docs)) {
      let outcome;
      try {
        outcome = await sell(doc.ref);
      } catch (e) {
        if (!e || e.code !== ABORTED) throw e;
        busy = true;                      // Firestore gave up on contention
        await pause(20 + randomInt(100));
        break;                            // look at the stock afresh
      }
      if (outcome.skipped === 'unusable') {
        console.error(`[orders] stock doc ${doc.id} holds a key that can't be used (${maskKey(outcome.key)}); taken out of stock.`);
      } else if (outcome.skipped === 'linked') {
        console.error(`[orders] stock key ${maskKey(outcome.key)} already belongs to an account; taken out of stock.`);
      } else if (!outcome.skipped) {
        saved = outcome;
        break;
      }
    }
  }
  if (!saved) {
    if (busy) fail('conflict', 'Too many orders arrived at once. Nothing was charged or assigned; try again in a moment.');
    fail('out-of-stock', OUT_OF_STOCK);
  }

  // ---- after the transaction: the email ----
  let emailSent = true;
  try {
    await sendDeliveryEmail({
      to: email,
      productName: product.name,
      planDays: plan.days,
      key: saved.order.key,
      orderId: saved.id
    });
  } catch (e) {
    emailSent = false;
    console.error(`[orders] ${saved.id}: the delivery email was not sent (${e instanceof ApiError ? e.code : 'error'})`);
    try {
      await orders.doc(saved.id).update({ emailError: true });
    } catch (flagError) {
      console.error(`[orders] ${saved.id}: could not flag the email failure`, flagError);
    }
  }

  return {
    order: toOrder(saved.id, saved.order),
    emailSent,
    message: emailSent
      ? `Order ${saved.id} created and the key was emailed to the customer.`
      : `Order ${saved.id} created and the key is on the customer's dashboard, but the email could not be sent. Use "Resend email" once email is working.`
  };
}
