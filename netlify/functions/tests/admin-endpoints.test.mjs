import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import createOrder, { config as createConfig } from '../admin-create-order.mjs';
import resendDelivery, { config as resendConfig } from '../admin-resend-delivery.mjs';
import testEmail, { config as testConfig } from '../admin-test-email.mjs';
import { world, call, captureErrors, ADMIN } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

const stockSeed = () => ({
  s1: { productId: 'exile-rr', planId: '7d', key: 'EXILE-STOCK-7D-000001', status: 'available' },
  s2: { productId: 'exile-rr', planId: '7d', key: 'EXILE-STOCK-7D-000002', status: 'available' }
});

function setUp(options = {}) {
  w = world(options);
  const admin = w.auth.addUser({ uid: ADMIN, email: 'owner@example.test' });
  const customer = w.auth.addUser({ uid: 'cust-1', email: 'buyer@example.test' });
  return { admin, customer };
}

test('paths', () => {
  assert.equal(createConfig.path, '/api/admin-create-order');
  assert.equal(resendConfig.path, '/api/admin-resend-delivery');
  assert.equal(testConfig.path, '/api/admin-test-email');
});

test('the admin endpoints are for the admin UID only', async () => {
  const { customer } = setUp({ seed: { key_stock: stockSeed() } });
  const attempts = [
    [createOrder, '/api/admin-create-order', { email: 'buyer@example.test', productId: 'exile-rr', planId: '7d' }],
    [resendDelivery, '/api/admin-resend-delivery', { orderId: 'EX-AAAAAAAA' }],
    [testEmail, '/api/admin-test-email', { template: 'verify' }]
  ];
  for (const [endpoint, path, body] of attempts) {
    const signedOut = await call(endpoint, path, { body });
    assert.equal(signedOut.status, 401, path);
    const notAdmin = await call(endpoint, path, { token: customer, body });
    assert.equal(notAdmin.status, 403, path);
    assert.equal(notAdmin.data.code, 'forbidden', path);
  }
  assert.equal(w.db.all('orders').length, 0);
  assert.equal(w.net.resend.sent.length, 0);
  assert.ok(w.db.all('key_stock').every(s => s.status === 'available'));
});

test('admin-create-order takes a key from stock, links it to the customer and emails it', async () => {
  const { admin } = setUp({ seed: { key_stock: stockSeed(), discount_codes: { SAVE10: { percent: 10, active: true, uses: 0, maxUses: 0 } } } });
  const { status, data } = await call(createOrder, '/api/admin-create-order', {
    token: admin,
    body: { email: ' Buyer@Example.test ', productId: 'exile-rr', planId: '7d', code: 'save10', note: 'paid in person' }
  });
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.emailSent, true);
  assert.match(data.order.id, /^EX-[2-9A-HJKMNP-Z]{8}$/);
  assert.equal(data.order.price, 13.49);
  assert.equal(data.order.discountCode, 'SAVE10');
  assert.equal(data.order.status, 'delivered');
  assert.match(data.order.key, /^EXILE-STOCK-7D-00000[12]$/);

  const saved = w.db.read('orders', data.order.id);
  assert.equal(saved.uid, 'cust-1');
  assert.equal(saved.email, 'buyer@example.test');
  assert.equal(saved.source, 'admin');
  assert.equal(saved.note, 'paid in person');
  assert.equal(w.db.read('account_keys', data.order.key).uid, 'cust-1');
  assert.deepEqual(w.net.resend.sent[0].to, ['buyer@example.test']);
  assert.ok(w.net.resend.sent[0].text.includes(data.order.key));
});

test('admin-create-order: no such customer, no stock, bad input', async () => {
  const { admin } = setUp({ seed: { key_stock: stockSeed() } });
  const create = (body) => call(createOrder, '/api/admin-create-order', { token: admin, body });

  const nobody = await create({ email: 'nobody@example.test', productId: 'exile-rr', planId: '7d' });
  assert.equal(nobody.status, 404);
  assert.equal(nobody.data.code, 'not-found');

  const empty = await create({ email: 'buyer@example.test', productId: 'exile-rr', planId: '30d' });
  assert.equal(empty.status, 409);
  assert.equal(empty.data.code, 'out-of-stock');

  assert.equal((await create({ email: 'buyer@example.test', productId: 'exile-rr', planId: '90d' })).data.code, 'invalid');
  assert.equal((await create({ email: 'not an email', productId: 'exile-rr', planId: '7d' })).data.code, 'invalid');
  assert.equal((await create({ productId: 'exile-rr', planId: '7d' })).data.code, 'invalid');
  assert.equal((await create({ email: 'buyer@example.test', planId: '7d' })).data.code, 'invalid');
  assert.equal((await create({ email: 'buyer@example.test', productId: 'exile-rr', planId: '7d', pricePaid: -5 })).data.code, 'invalid');
  assert.equal((await create({ email: 'buyer@example.test', productId: 'exile-rr', planId: '7d', code: 'NOPE' })).data.code, 'not-found');

  assert.equal(w.db.all('orders').length, 0);
  assert.equal(w.net.resend.sent.length, 0);
});

test('admin-create-order tells the admin when the order stands but the email failed; resend then clears the flag', async () => {
  const { admin } = setUp({ seed: { key_stock: stockSeed() }, resend: { fail: true } });
  const logged = captureErrors();
  let created;
  try {
    created = await call(createOrder, '/api/admin-create-order', { token: admin, body: { email: 'buyer@example.test', productId: 'exile-rr', planId: '7d' } });
  } finally { logged.restore(); }
  assert.equal(created.status, 200);
  assert.equal(created.data.emailSent, false);
  assert.match(created.data.message, /email could not be sent/);
  const id = created.data.order.id;
  assert.equal(w.db.read('orders', id).emailError, true);

  // Still failing: the resend reports it.
  const logged2 = captureErrors();
  try {
    const failed = await call(resendDelivery, '/api/admin-resend-delivery', { token: admin, body: { orderId: id } });
    assert.equal(failed.status, 502);
    assert.equal(failed.data.code, 'upstream');
  } finally { logged2.restore(); }
  assert.equal(w.db.read('orders', id).emailError, true);

  // Email fixed: the resend goes out and the flag is cleared.
  w.net.resend.fail = false;
  const sent = await call(resendDelivery, '/api/admin-resend-delivery', { token: admin, body: { orderId: id } });
  assert.deepEqual(sent.data, { ok: true });
  assert.equal(w.db.read('orders', id).emailError, false);
  assert.equal(w.net.resend.sent.length, 1);
  assert.deepEqual(w.net.resend.sent[0].to, ['buyer@example.test']);
  assert.ok(w.net.resend.sent[0].text.includes(created.data.order.key));
  assert.ok(w.net.resend.sent[0].subject.includes(id));
});

test('admin-resend-delivery: unknown order, malformed number, deleted account', async () => {
  const { admin } = setUp({ seed: { orders: {
    'EX-DELETED1': { uid: null, email: 'deleted', productId: 'exile-rr', planId: '7d', planDays: 7, key: 'EXILE-STOCK-7D-000001', status: 'delivered' }
  } } });
  const resend = (orderId) => call(resendDelivery, '/api/admin-resend-delivery', { token: admin, body: { orderId } });
  assert.equal((await resend('EX-NOTTHERE')).data.code, 'not-found');
  assert.equal((await resend('../orders/x')).data.code, 'invalid');
  assert.equal((await resend(undefined)).data.code, 'invalid');
  const gone = await resend('EX-DELETED1');
  assert.equal(gone.status, 400);
  assert.equal(gone.data.code, 'invalid');
  assert.equal(w.net.resend.sent.length, 0);
});

test('admin-test-email sends the chosen template to the admin only', async () => {
  const { admin } = setUp();
  for (const template of ['verify', 'reset', 'delivery']) {
    const { data } = await call(testEmail, '/api/admin-test-email', { token: admin, body: { template } });
    assert.deepEqual(data, { ok: true }, template);
  }
  assert.equal(w.net.resend.sent.length, 3);
  for (const mail of w.net.resend.sent) {
    assert.deepEqual(mail.to, ['owner@example.test']);
    assert.ok(mail.subject.startsWith('[Test] '));
    assert.ok(mail.html.length > 500 && mail.text.length > 100);
  }
  assert.match(w.net.resend.sent[0].html, />Confirm email</);
  assert.match(w.net.resend.sent[1].html, />Choose a new password</);
  assert.match(w.net.resend.sent[2].html, />Open your dashboard</);
  assert.deepEqual(w.auth.linksMade, [], 'test emails carry a sample link, not a real one');

  for (const template of ['other', '', undefined, 7]) {
    assert.equal((await call(testEmail, '/api/admin-test-email', { token: admin, body: { template } })).data.code, 'invalid');
  }
  delete process.env.RESEND_API_KEY;
  const off = await call(testEmail, '/api/admin-test-email', { token: admin, body: { template: 'verify' } });
  assert.equal(off.status, 503);
  assert.equal(off.data.code, 'not-configured');
});

test('MAIL_FROM and MAIL_REPLY_TO are used when set', async () => {
  const { admin } = setUp({ env: { MAIL_FROM: 'Exile <hello@mail.example.test>', MAIL_REPLY_TO: 'help@mail.example.test' } });
  await call(testEmail, '/api/admin-test-email', { token: admin, body: { template: 'verify' } });
  assert.equal(w.net.resend.sent[0].from, 'Exile <hello@mail.example.test>');
  assert.equal(w.net.resend.sent[0].reply_to, 'help@mail.example.test');
});
