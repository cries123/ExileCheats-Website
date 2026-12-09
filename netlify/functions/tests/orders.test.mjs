import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fulfilOrder, newOrderId, ORDER_ID, discountedPrice, discountPercent } from '../lib/orders.mjs';
import { ApiError } from '../lib/errors.mjs';
import { world, captureErrors } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

function stock(count, { productId = 'exile-rr', planId = '7d', prefix = 'EXILE-STOCK-KEY-' } = {}) {
  const docs = {};
  for (let i = 1; i <= count; i++) {
    docs[`s-${planId}-${i}`] = { productId, planId, key: `${prefix}${planId}-${String(i).padStart(3, '0')}`, status: 'available', addedAt: new Date() };
  }
  return docs;
}

const customer = (n = 1) => ({ uid: `cust-${n}`, email: `cust${n}@example.test` });
const order = (extra = {}) => ({ ...customer(), productId: 'exile-rr', planId: '7d', source: 'admin', ...extra });

async function rejects(promise, code) {
  await assert.rejects(promise, (e) => {
    assert.ok(e instanceof ApiError, `expected an ApiError, got ${e}`);
    assert.equal(e.code, code);
    return true;
  });
}

test('an order takes exactly one key, links it, records the order and emails the key', async () => {
  w = world({ seed: { key_stock: stock(3) } });
  const result = await fulfilOrder(order({ note: '  paid by bank transfer  ' }));

  assert.match(result.order.id, ORDER_ID);
  assert.equal(result.emailSent, true);
  assert.equal(result.order.status, 'delivered');
  assert.equal(result.order.planDays, 7);
  assert.equal(result.order.price, 14.99);
  assert.equal(result.order.discountCode, null);
  assert.equal(typeof result.order.createdAt, 'string');
  assert.deepEqual(Object.keys(result.order).sort(),
    ['createdAt', 'discountCode', 'id', 'key', 'planDays', 'planId', 'price', 'productId', 'status']);

  const stockDocs = w.db.all('key_stock');
  const assigned = stockDocs.filter(d => d.status === 'assigned');
  assert.equal(assigned.length, 1);
  assert.equal(stockDocs.filter(d => d.status === 'available').length, 2);
  assert.equal(assigned[0].key, result.order.key);
  assert.equal(assigned[0].assignedTo, 'cust-1');
  assert.equal(assigned[0].orderId, result.order.id);

  const saved = w.db.read('orders', result.order.id);
  assert.equal(saved.uid, 'cust-1');
  assert.equal(saved.email, 'cust1@example.test');
  assert.equal(saved.key, result.order.key);
  assert.equal(saved.source, 'admin');
  assert.equal(saved.note, 'paid by bank transfer');
  assert.ok(saved.createdAt instanceof Date && saved.deliveredAt instanceof Date);

  const link = w.db.read('account_keys', result.order.key);
  assert.deepEqual({ ...link, linkedAt: null }, {
    uid: 'cust-1', productId: 'exile-rr', planId: '7d', planDays: 7, source: 'purchase',
    orderId: result.order.id, linkedAt: null, lastResetAt: null, resetCount: 0
  });

  assert.equal(w.net.resend.sent.length, 1);
  const mail = w.net.resend.sent[0];
  assert.deepEqual(mail.to, ['cust1@example.test']);
  assert.equal(mail.from, 'Exile Cheats <noreply@exilecheats.net>');
  assert.ok(mail.html.includes(result.order.key) && mail.text.includes(result.order.key));
  assert.ok(mail.subject.includes(result.order.id));
});

test('no stock for that plan is out-of-stock, and nothing is written or sent', async () => {
  w = world({ seed: { key_stock: stock(2, { planId: '30d' }) } });
  await rejects(fulfilOrder(order({ planId: '7d' })), 'out-of-stock');
  assert.equal(w.db.all('orders').length, 0);
  assert.equal(w.db.all('account_keys').length, 0);
  assert.equal(w.db.all('key_stock').filter(d => d.status === 'available').length, 2);
  assert.equal(w.net.resend.sent.length, 0);
});

test('an unknown product is not-found; a plan that is not on the list is invalid', async () => {
  w = world({ seed: { key_stock: stock(1) } });
  await assert.rejects(fulfilOrder(order({ planId: '90d' })), { code: 'invalid', message: "That plan isn't available." });
  await rejects(fulfilOrder(order({ productId: 'exile-nothing' })), 'not-found');
  await rejects(fulfilOrder(order({ productId: 'exile-fn', planId: '7d' })), 'invalid');
  assert.equal(w.db.all('orders').length, 0);
});

test('orders placed at the same moment never share a key', async () => {
  w = world({ seed: { key_stock: stock(12) } });
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) => fulfilOrder(order(customer(i + 1))))
  );
  const keys = results.map(r => r.order.key);
  assert.equal(new Set(keys).size, 12, 'every order got a different key');
  assert.equal(new Set(results.map(r => r.order.id)).size, 12);
  assert.equal(w.db.all('key_stock').filter(d => d.status === 'available').length, 0);
  assert.equal(w.db.all('account_keys').length, 12);
  for (const r of results) assert.equal(w.db.read('account_keys', r.order.key).orderId, r.order.id);
  // The fake really did make the transactions collide and start again.
  assert.ok(w.db.transactionAttempts > 12, 'transactions were retried');
});

test('three orders for two keys: two succeed with different keys, one is out-of-stock', async () => {
  w = world({ seed: { key_stock: stock(2) } });
  const settled = await Promise.allSettled([1, 2, 3].map(n => fulfilOrder(order(customer(n)))));
  const done = settled.filter(s => s.status === 'fulfilled').map(s => s.value);
  const failed = settled.filter(s => s.status === 'rejected').map(s => s.reason);
  assert.equal(done.length, 2);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].code, 'out-of-stock');
  assert.notEqual(done[0].order.key, done[1].order.key);
  assert.equal(w.db.all('orders').length, 2);
});

test('a discount code takes its percentage off, in cents, and its use is counted', async () => {
  w = world({ seed: {
    key_stock: stock(2),
    discount_codes: { SAVE10: { percent: 10, label: 'reseller', active: true, uses: 4, maxUses: 0 } }
  } });
  const result = await fulfilOrder(order({ code: ' save10 ' }));
  assert.equal(result.order.price, 13.49);
  assert.equal(result.order.discountCode, 'SAVE10');
  assert.equal(w.db.read('discount_codes', 'SAVE10').uses, 5);
  const saved = w.db.read('orders', result.order.id);
  assert.equal(saved.listPrice, 14.99);
  assert.equal(saved.discountPercent, 10);
});

test('price maths', () => {
  assert.equal(discountedPrice(14.99, 10), 13.49);
  assert.equal(discountedPrice(5.99, 50), 3);      // 299.5 cents rounds to 300
  assert.equal(discountedPrice(29.99, 90), 3);
  assert.equal(discountedPrice(29.99, 1), 29.69);
  assert.equal(discountedPrice(0.1 + 0.2, 10), 0.27);
});

test('a code that is missing, off, used up or malformed is refused and no key is taken', async () => {
  w = world({ seed: {
    key_stock: stock(1),
    discount_codes: {
      OFF: { percent: 10, active: false, uses: 0, maxUses: 0 },
      USEDUP: { percent: 10, active: true, uses: 3, maxUses: 3 },
      TOOBIG: { percent: 95, active: true, uses: 0, maxUses: 0 },
      ONELEFT: { percent: 20, active: true, uses: 2, maxUses: 3 }
    }
  } });
  for (const code of ['NOPE', 'OFF', 'USEDUP', 'TOOBIG', 'bad code!']) {
    await rejects(fulfilOrder(order({ code })), 'not-found');
  }
  assert.equal(w.db.all('orders').length, 0);
  assert.equal(w.db.all('key_stock')[0].status, 'available');
  assert.equal(w.db.read('discount_codes', 'USEDUP').uses, 3);

  const ok = await fulfilOrder(order({ code: 'ONELEFT' }));
  assert.equal(ok.order.price, 11.99);
  assert.equal(w.db.read('discount_codes', 'ONELEFT').uses, 3);

  assert.throws(() => discountPercent({ percent: 0, active: true }), { code: 'not-found' });
  assert.throws(() => discountPercent({ percent: 12.5, active: true }), { code: 'not-found' });
  assert.throws(() => discountPercent(null), { code: 'not-found' });
  assert.equal(discountPercent({ percent: 90, active: true, uses: 100, maxUses: 0 }), 90);
});

test('codes the admin panel can create are accepted, reserved ids are not', async () => {
  w = world({ seed: {
    key_stock: stock(2),
    discount_codes: { '-VIP_24': { percent: 25, active: true, uses: 0, maxUses: 0 } }
  } });
  assert.equal((await fulfilOrder(order({ code: '-vip_24' }))).order.price, 11.24);
  await rejects(fulfilOrder(order({ code: '__name__' })), 'not-found');
});

test('a code with one use left cannot be used by two orders at once', async () => {
  w = world({ seed: {
    key_stock: stock(4),
    discount_codes: { ONCE: { percent: 50, active: true, uses: 0, maxUses: 1 } }
  } });
  const settled = await Promise.allSettled([1, 2, 3].map(n => fulfilOrder(order({ ...customer(n), code: 'ONCE' }))));
  assert.equal(settled.filter(s => s.status === 'fulfilled').length, 1);
  assert.ok(settled.filter(s => s.status === 'rejected').every(s => s.reason.code === 'not-found'));
  assert.equal(w.db.read('discount_codes', 'ONCE').uses, 1);
  assert.equal(w.db.all('key_stock').filter(d => d.status === 'assigned').length, 1);
});

test('prices come from the catalog doc, and a plan the owner removed is not sold', async () => {
  w = world({ seed: {
    key_stock: { ...stock(1), ...stock(1, { planId: '30d' }), ...stock(1, { planId: '1d' }) },
    catalog: { 'exile-rr': { name: 'Exile RR', released: true, plans: [{ id: '7d', days: 7, price: 19.5 }, { id: '30d', days: 30, price: 39 }] } }
  } });
  assert.equal((await fulfilOrder(order({ planId: '7d' }))).order.price, 19.5);
  assert.equal((await fulfilOrder(order({ planId: '30d' }))).order.price, 39);
  // '1d' is a default plan, but the saved list does not have it: it must not
  // come back at the default price, even though a key for it sits in stock.
  await assert.rejects(fulfilOrder(order({ planId: '1d' })), { code: 'invalid', message: "That plan isn't available." });
  assert.equal(w.db.read('key_stock', 's-1d-1').status, 'available');
  assert.equal(w.db.all('orders').length, 2);
});

test('a catalog doc with an empty plans list sells nothing; one with no plans list uses the defaults', async () => {
  w = world({ seed: {
    key_stock: stock(2),
    catalog: { 'exile-rr': { name: 'Exile RR', released: true, plans: [] } }
  } });
  await rejects(fulfilOrder(order({ planId: '7d' })), 'invalid');

  w.db.seed('catalog', 'exile-rr', { name: 'Exile RR (renamed)', released: true });
  const result = await fulfilOrder(order({ planId: '7d' }));
  assert.equal(result.order.price, 14.99);
  assert.ok(w.net.resend.sent[0].subject.includes('Exile RR (renamed)'));
});

test('default prices are 5.99, 14.99 and 29.99 when there is no catalog doc', async () => {
  w = world({ seed: { key_stock: { ...stock(1), ...stock(1, { planId: '30d' }), ...stock(1, { planId: '1d' }) } } });
  const prices = [];
  for (const planId of ['1d', '7d', '30d']) prices.push((await fulfilOrder(order({ planId }))).order.price);
  assert.deepEqual(prices, [5.99, 14.99, 29.99]);
});

test('pricePaid overrides the worked-out price and must be a sane amount', async () => {
  w = world({ seed: { key_stock: stock(2) } });
  assert.equal((await fulfilOrder(order({ pricePaid: 10 }))).order.price, 10);
  assert.equal((await fulfilOrder(order({ pricePaid: '0' }))).order.price, 0);
  await rejects(fulfilOrder(order({ pricePaid: -1 })), 'invalid');
  await rejects(fulfilOrder(order({ pricePaid: 'lots' })), 'invalid');
});

test('if the email fails the order still stands, flagged, and the caller is told', async () => {
  w = world({ seed: { key_stock: stock(1) }, resend: { fail: true } });
  const logged = captureErrors();
  let result;
  try { result = await fulfilOrder(order()); } finally { logged.restore(); }
  assert.equal(result.emailSent, false);
  assert.match(result.message, /email could not be sent/);
  assert.equal(result.order.status, 'delivered');
  const saved = w.db.read('orders', result.order.id);
  assert.equal(saved.status, 'delivered');
  assert.equal(saved.emailError, true);
  assert.equal(w.db.read('account_keys', result.order.key).uid, 'cust-1');
});

test('the order also stands when email is not set up at all', async () => {
  w = world({ seed: { key_stock: stock(1) }, env: { RESEND_API_KEY: null } });
  const logged = captureErrors();
  let result;
  try { result = await fulfilOrder(order()); } finally { logged.restore(); }
  assert.equal(result.emailSent, false);
  assert.equal(w.db.read('orders', result.order.id).emailError, true);
  assert.equal(w.net.resend.sent.length, 0);
});

test('a stock key that already belongs to an account is never handed out', async () => {
  const docs = stock(2);
  w = world({ seed: {
    key_stock: docs,
    account_keys: { [docs['s-7d-1'].key]: { uid: 'someone-else', productId: 'exile-rr', source: 'linked' } }
  } });
  const logged = captureErrors();
  let result;
  try { result = await fulfilOrder(order()); } finally { logged.restore(); }
  assert.equal(result.order.key, docs['s-7d-2'].key);
  assert.equal(w.db.read('account_keys', docs['s-7d-1'].key).uid, 'someone-else');
  // Keys are tried in a random order, so the bad one may not have been looked at yet.
  const stale = w.db.read('key_stock', 's-7d-1');
  if (stale.status !== 'available') assert.equal(stale.problem, 'linked before sale');
  assert.equal(w.db.all('account_keys').length, 2);
});

test('when every stock key is already taken the answer is out-of-stock', async () => {
  const docs = stock(7);
  const linked = {};
  for (const d of Object.values(docs)) linked[d.key] = { uid: 'someone-else', productId: 'exile-rr', source: 'linked' };
  w = world({ seed: { key_stock: docs, account_keys: linked } });
  const logged = captureErrors();
  try { await rejects(fulfilOrder(order()), 'out-of-stock'); } finally { logged.restore(); }
  assert.equal(w.db.all('orders').length, 0);
  assert.ok(w.db.all('account_keys').every(d => d.uid === 'someone-else'));
  // The bad keys were taken out of stock so they stop getting in the way.
  for (const doc of w.db.all('key_stock')) {
    assert.equal(doc.status, 'assigned');
    assert.equal(doc.problem, 'linked before sale');
    assert.equal(doc.assignedTo, 'someone-else');
  }
});

test('a stock entry holding something that is not a usable key is skipped and flagged', async () => {
  w = world({ seed: { key_stock: {
    bad: { productId: 'exile-rr', planId: '7d', key: 'has spaces / slash', status: 'available' },
    good: { productId: 'exile-rr', planId: '7d', key: 'EXILE-GOOD-KEY-0001', status: 'available' }
  } } });
  const logged = captureErrors();
  let result;
  try { result = await fulfilOrder(order()); } finally { logged.restore(); }
  assert.equal(result.order.key, 'EXILE-GOOD-KEY-0001');
  assert.equal(w.db.read('account_keys', 'has spaces / slash'), undefined);
});

test('when Firestore keeps giving up on contention the caller gets a clear, retryable answer', async () => {
  w = world({ seed: { key_stock: stock(3) } });
  w.db.runTransaction = async () => { throw Object.assign(new Error('aborted'), { code: 10 }); };
  await rejects(fulfilOrder(order()), 'conflict');
  assert.equal(w.db.all('orders').length, 0);
  assert.equal(w.db.all('key_stock').filter(s => s.status === 'available').length, 3);
});

test('order numbers are EX- plus 8 unambiguous characters and do not repeat', () => {
  const seen = new Set();
  for (let i = 0; i < 5000; i++) {
    const id = newOrderId();
    assert.match(id, /^EX-[2-9A-HJKMNP-Z]{8}$/);
    assert.ok(!/[01ILO]/.test(id.slice(3)));
    seen.add(id);
  }
  assert.equal(seen.size, 5000);
});

test('order numbers come from crypto, not Math.random', async () => {
  const original = Math.random;
  Math.random = () => { throw new Error('Math.random was used'); };
  try {
    w = world({ seed: { key_stock: stock(1) } });
    assert.match((await fulfilOrder(order())).order.id, ORDER_ID);
  } finally { Math.random = original; }
});
