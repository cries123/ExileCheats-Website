import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import sendVerification, { config as verificationConfig } from '../send-verification.mjs';
import sendPasswordReset, { config as resetConfig } from '../send-password-reset.mjs';
import deleteAccount, { config as deleteConfig } from '../delete-account.mjs';
import checkout, { config as checkoutConfig } from '../checkout.mjs';
import checkCode, { config as checkCodeConfig } from '../check-code.mjs';
import { world, call, captureErrors, ADMIN } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

test('every endpoint is mounted at its contract path', () => {
  assert.equal(verificationConfig.path, '/api/send-verification');
  assert.equal(resetConfig.path, '/api/send-password-reset');
  assert.equal(deleteConfig.path, '/api/delete-account');
  assert.equal(checkoutConfig.path, '/api/checkout');
  assert.equal(checkCodeConfig.path, '/api/check-code');
});

/* ---- /api/send-verification ---- */
test('send-verification emails our own link, once a minute', async () => {
  w = world();
  const token = w.auth.addUser({ uid: 'new1', email: 'new1@example.test', emailVerified: false });
  const first = await call(sendVerification, '/api/send-verification', { token });
  assert.deepEqual(first.data, { ok: true });
  assert.equal(w.net.resend.sent.length, 1);
  const mail = w.net.resend.sent[0];
  assert.deepEqual(mail.to, ['new1@example.test']);
  assert.equal(mail.authorization, 'Bearer test-resend-key');
  const link = 'https://exilecheats.net/account.html?mode=verifyEmail&oobCode=VERIFY-CODE-123';
  assert.ok(mail.text.includes(link));
  assert.ok(mail.html.includes(link.replace(/&/g, '&amp;')));
  assert.ok(!mail.html.includes('firebaseapp.com'), "Firebase's own page is not linked");

  const second = await call(sendVerification, '/api/send-verification', { token });
  assert.equal(second.status, 429);
  assert.equal(second.data.code, 'rate-limited');
  assert.equal(w.net.resend.sent.length, 1);
});

test('send-verification: signed out, already confirmed, and email not set up', async () => {
  w = world();
  assert.equal((await call(sendVerification, '/api/send-verification')).data.code, 'unauthenticated');

  const done = w.auth.addUser({ uid: 'old1', email: 'old1@example.test', emailVerified: true });
  const already = await call(sendVerification, '/api/send-verification', { token: done });
  assert.equal(already.status, 409);
  assert.equal(already.data.code, 'conflict');

  delete process.env.RESEND_API_KEY;
  const token = w.auth.addUser({ uid: 'new2', email: 'new2@example.test', emailVerified: false });
  const off = await call(sendVerification, '/api/send-verification', { token });
  assert.equal(off.status, 503);
  assert.equal(off.data.code, 'not-configured');
  assert.equal(w.db.all('mail_log').length, 0, 'a refused call does not use up the limit');
});

test('send-verification reports upstream when Resend refuses, without leaking why', async () => {
  w = world({ resend: { fail: true } });
  const token = w.auth.addUser({ uid: 'new3', email: 'new3@example.test', emailVerified: false });
  const logged = captureErrors();
  try {
    const { status, data } = await call(sendVerification, '/api/send-verification', { token });
    assert.equal(status, 502);
    assert.equal(data.code, 'upstream');
    assert.ok(!JSON.stringify(data).includes('SECRET-UPSTREAM-DETAIL'));
    assert.ok(logged.lines.join('\n').includes('SECRET-UPSTREAM-DETAIL'));
    assert.ok(!logged.lines.join('\n').includes('test-resend-key'));
  } finally { logged.restore(); }
});

/* ---- /api/send-password-reset ---- */
test('send-password-reset answers {} whether or not the address has an account', async () => {
  w = world();
  w.auth.addUser({ uid: 'u1', email: 'known@example.test' });

  const known = await call(sendPasswordReset, '/api/send-password-reset', { body: { email: ' Known@Example.test ' } });
  assert.deepEqual(known.data, { ok: true });
  assert.equal(w.net.resend.sent.length, 1);
  assert.ok(w.net.resend.sent[0].text.includes('https://exilecheats.net/account.html?mode=resetPassword&oobCode=RESET-CODE-456'));

  const unknown = await call(sendPasswordReset, '/api/send-password-reset', { body: { email: 'nobody@example.test' } });
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.data, known.data);
  assert.equal(w.net.resend.sent.length, 1, 'nothing is sent to an address without an account');
});

test('send-password-reset still answers {} when the email cannot be sent', async () => {
  w = world({ resend: { fail: true } });
  w.auth.addUser({ uid: 'u1', email: 'known@example.test' });
  const logged = captureErrors();
  try {
    const { data } = await call(sendPasswordReset, '/api/send-password-reset', { body: { email: 'known@example.test' } });
    assert.deepEqual(data, { ok: true });
  } finally { logged.restore(); }
});

test('send-password-reset is limited per address and per connection, and stores neither', async () => {
  w = world();
  w.auth.addUser({ uid: 'u1', email: 'known@example.test' });
  const ask = (email, ip) => call(sendPasswordReset, '/api/send-password-reset', { body: { email } }, { ip });

  assert.equal((await ask('known@example.test', '198.51.100.1')).status, 200);
  const again = await ask('known@example.test', '198.51.100.2');
  assert.equal(again.status, 429);
  assert.equal(again.data.code, 'rate-limited');
  // The same limit applies to an address with no account, so it gives nothing away.
  assert.equal((await ask('nobody@example.test', '198.51.100.3')).status, 200);
  assert.equal((await ask('nobody@example.test', '198.51.100.4')).status, 429);

  for (let i = 0; i < 9; i++) assert.equal((await ask(`person${i}@example.test`, '198.51.100.99')).status, 200);
  assert.equal((await ask('person-x@example.test', '198.51.100.99')).status, 200);
  assert.equal((await ask('person-y@example.test', '198.51.100.99')).status, 429);

  const stored = JSON.stringify(w.db.all('mail_log'));
  assert.ok(!stored.includes('example.test'));
  assert.ok(!stored.includes('198.51.100'));
});

test('send-password-reset: bad input and email not set up', async () => {
  w = world();
  for (const email of [undefined, '', 'not-an-email', 'a@b', 'x'.repeat(300) + '@example.test', { $ne: 1 }]) {
    const { status, data } = await call(sendPasswordReset, '/api/send-password-reset', { body: { email } });
    assert.equal(status, 400);
    assert.equal(data.code, 'invalid');
  }
  delete process.env.RESEND_API_KEY;
  const off = await call(sendPasswordReset, '/api/send-password-reset', { body: { email: 'known@example.test' } });
  assert.equal(off.status, 503);
  assert.equal(off.data.code, 'not-configured');
});

/* ---- /api/checkout ---- */
test('checkout is not open yet', async () => {
  w = world();
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const { status, data } = await call(checkout, '/api/checkout', { token, body: { productId: 'exile-rr', planId: '7d' } });
  assert.equal(status, 503);
  assert.deepEqual(data, { ok: false, code: 'not-configured', message: "Online checkout isn't open yet." });
  assert.equal((await call(checkout, '/api/checkout')).data.code, 'unauthenticated');
  const unverified = w.auth.addUser({ uid: 'u2', email: 'u2@example.test', emailVerified: false });
  assert.equal((await call(checkout, '/api/checkout', { token: unverified })).data.code, 'unverified');
});

/* ---- /api/check-code ---- */
test('check-code prices a plan with a valid code', async () => {
  w = world({ seed: { discount_codes: {
    SAVE10: { percent: 10, label: 'reseller', active: true, uses: 0, maxUses: 0 },
    OFF: { percent: 10, active: false, uses: 0, maxUses: 0 },
    USEDUP: { percent: 10, active: true, uses: 5, maxUses: 5 }
  } } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const check = (body) => call(checkCode, '/api/check-code', { token, body });

  const good = await check({ code: 'save10', productId: 'exile-rr', planId: '7d' });
  assert.deepEqual(good.data, { ok: true, code: 'SAVE10', percent: 10, price: 14.99, finalPrice: 13.49 });
  assert.equal(w.db.read('discount_codes', 'SAVE10').uses, 0, 'checking a code does not use it');

  const month = await check({ code: 'SAVE10', productId: 'exile-rr', planId: '30d' });
  assert.equal(month.data.finalPrice, 26.99);

  const messages = new Set();
  for (const code of ['NOPE', 'OFF', 'USEDUP', 'bad code', '../SAVE10']) {
    const { status, data } = await check({ code, productId: 'exile-rr', planId: '7d' });
    assert.equal(status, 404, code);
    assert.equal(data.code, 'not-found');
    messages.add(data.message);
  }
  assert.equal(messages.size, 1, 'every bad code gets the same answer');

  const noPlan = await check({ code: 'SAVE10', productId: 'exile-rr', planId: '90d' });
  assert.equal(noPlan.status, 400);
  assert.deepEqual(noPlan.data, { ok: false, code: 'invalid', message: "That plan isn't available." });
  assert.equal((await check({ code: 'SAVE10', productId: 'exile-fn', planId: '7d' })).data.code, 'invalid');
  assert.equal((await check({ code: 'SAVE10', productId: 'exile-nothing', planId: '7d' })).data.code, 'not-found');

  // A plan the owner took off the saved list is not priced at the default.
  w.db.seed('catalog', 'exile-rr', { name: 'Exile RR', released: true, plans: [{ id: '30d', days: 30, price: 25 }] });
  assert.equal((await check({ code: 'SAVE10', productId: 'exile-rr', planId: '7d' })).data.code, 'invalid');
  assert.equal((await check({ code: 'SAVE10', productId: 'exile-rr', planId: '30d' })).data.finalPrice, 22.5);
  assert.equal((await check({ code: '', productId: 'exile-rr', planId: '7d' })).data.code, 'invalid');
  assert.equal((await check({ code: 'SAVE10', productId: 'Exile RR', planId: '7d' })).data.code, 'invalid');
  assert.equal((await check({ code: 'SAVE10', planId: '7d' })).data.code, 'invalid');
});

test('check-code needs a verified account and cannot be hammered', async () => {
  w = world({ seed: { discount_codes: { SAVE10: { percent: 10, active: true, uses: 0, maxUses: 0 } } } });
  assert.equal((await call(checkCode, '/api/check-code', { body: {} })).data.code, 'unauthenticated');
  const unverified = w.auth.addUser({ uid: 'u2', email: 'u2@example.test', emailVerified: false });
  assert.equal((await call(checkCode, '/api/check-code', { token: unverified })).data.code, 'unverified');

  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const body = { code: 'GUESS', productId: 'exile-rr', planId: '7d' };
  for (let i = 0; i < 30; i++) assert.equal((await call(checkCode, '/api/check-code', { token, body })).status, 404);
  const blocked = await call(checkCode, '/api/check-code', { token, body: { ...body, code: 'SAVE10' } });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.data.code, 'rate-limited');
});

/* ---- /api/delete-account ---- */
function accountSeed() {
  return {
    forum_users: { gone1: { name: 'Raven', nameLower: 'raven', postCount: 3 }, other: { name: 'Other', nameLower: 'other' } },
    forum_usernames: { raven: { uid: 'gone1' }, other: { uid: 'other' } },
    forum_bans: { gone1: { reason: 'spam' } },
    account_keys: {
      'EXILE-GONE-KEY-0001': { uid: 'gone1', productId: 'exile-rr', source: 'purchase', orderId: 'EX-AAAAAAAA' },
      'EXILE-OTHER-KEY-001': { uid: 'other', productId: 'exile-rr', source: 'linked' }
    },
    orders: {
      'EX-AAAAAAAA': { uid: 'gone1', email: 'gone1@example.test', productId: 'exile-rr', planId: '7d', planDays: 7, price: 14.99, key: 'EXILE-GONE-KEY-0001', status: 'delivered' },
      'EX-BBBBBBBB': { uid: 'other', email: 'other@example.test', productId: 'exile-rr', planId: '7d', planDays: 7, price: 14.99, key: 'EXILE-OTHER-KEY-001', status: 'delivered' }
    },
    mail_log: { verify_min_gone1: { count: 1 }, link_gone1: { count: 2 }, link_other: { count: 1 } },
    chats: { gone1: { status: 'closed', ticket: 1 }, other: { status: 'open', ticket: 2 } },
    chat_messages: { m1: { chatId: 'gone1', ticket: 1, from: 'customer', body: 'Help' }, m2: { chatId: 'other', ticket: 2, from: 'customer', body: 'Hi' } },
    bot_settings: { '500000000000000005': { reviewChannelId: '510000000000000005' } },
    reviews: {
      'EX-AAAAAAAA': { orderId: 'EX-AAAAAAAA', guildId: '500000000000000005', uid: 'gone1', stars: 4, text: 'Solid product overall.', discordUserId: '600000000000000006', discordName: 'Raven', messageId: '700000000000000007', code: 'REVIEW-ABCDEF', removedAt: null },
      'EX-BBBBBBBB': { orderId: 'EX-BBBBBBBB', guildId: '500000000000000005', uid: 'other', stars: 5, text: 'Great.......', discordUserId: '600000000000000008', messageId: '700000000000000008', removedAt: null }
    }
  };
}

test('delete-account removes the profile, username, keys and personal data, and keeps the rest', async () => {
  w = world({ seed: accountSeed() });
  const token = w.auth.addUser({ uid: 'gone1', email: 'gone1@example.test', emailVerified: false });
  w.auth.addUser({ uid: 'other', email: 'other@example.test' });

  const { status, data } = await call(deleteAccount, '/api/delete-account', { token });
  assert.equal(status, 200);
  assert.deepEqual(data, { ok: true });

  assert.equal(w.db.read('forum_users', 'gone1'), undefined);
  assert.equal(w.db.read('forum_usernames', 'raven'), undefined);
  assert.equal(w.db.read('account_keys', 'EXILE-GONE-KEY-0001'), undefined);
  assert.equal(w.db.read('mail_log', 'verify_min_gone1'), undefined);
  assert.equal(w.db.read('mail_log', 'link_gone1'), undefined);
  assert.equal(w.db.read('chats', 'gone1'), undefined);
  assert.equal(w.db.read('chat_messages', 'm1'), undefined);
  const review = w.db.read('reviews', 'EX-AAAAAAAA');
  assert.equal(review.uid, null);
  assert.equal(review.text, null);
  assert.equal(review.discordUserId, null);
  assert.equal(review.code, 'REVIEW-ABCDEF', 'the order stays reviewed');
  assert.ok(review.removedAt);
  assert.equal(w.db.read('reviews', 'EX-BBBBBBBB').text, 'Great.......');
  const order = w.db.read('orders', 'EX-AAAAAAAA');
  assert.equal(order.uid, null);
  assert.equal(order.email, 'deleted');
  assert.equal(order.key, 'EXILE-GONE-KEY-0001', 'the order itself is kept for the books');
  assert.deepEqual(w.auth.deleted, ['gone1']);
  assert.ok(!JSON.stringify(w.db.all('orders').filter(o => o.id === 'EX-AAAAAAAA')).includes('gone1@example.test'));

  // A ban is not wiped by deleting the account.
  assert.deepEqual(w.db.read('forum_bans', 'gone1'), { reason: 'spam' });
  // Nobody else is touched.
  assert.ok(w.db.read('forum_users', 'other'));
  assert.ok(w.db.read('forum_usernames', 'other'));
  assert.ok(w.db.read('account_keys', 'EXILE-OTHER-KEY-001'));
  assert.equal(w.db.read('orders', 'EX-BBBBBBBB').email, 'other@example.test');
  assert.ok(w.db.read('mail_log', 'link_other'));
  assert.ok(w.db.read('chats', 'other'));
  assert.ok(w.db.read('chat_messages', 'm2'));
  assert.ok(w.auth.users.has('other'));

  // Running it again (the token is still valid for a while) is harmless.
  const again = await call(deleteAccount, '/api/delete-account', { token });
  assert.equal(again.status, 200);
  assert.deepEqual(w.auth.deleted, ['gone1']);
});

test('delete-account never frees a username that belongs to someone else', async () => {
  const seed = accountSeed();
  seed.forum_users.gone1.nameLower = 'other';   // a profile pointing at another member's name
  w = world({ seed });
  const token = w.auth.addUser({ uid: 'gone1', email: 'gone1@example.test' });
  await call(deleteAccount, '/api/delete-account', { token });
  assert.deepEqual(w.db.read('forum_usernames', 'other'), { uid: 'other' });
  assert.equal(w.db.read('forum_usernames', 'raven'), undefined, 'their real claim is found by uid and removed');
});

test('delete-account needs a fresh sign-in and refuses the admin', async () => {
  w = world({ seed: accountSeed() });
  assert.equal((await call(deleteAccount, '/api/delete-account')).data.code, 'unauthenticated');

  const stale = w.auth.addUser({ uid: 'gone1', email: 'gone1@example.test', authTime: Date.now() - 60 * 60 * 1000 });
  const old = await call(deleteAccount, '/api/delete-account', { token: stale });
  assert.equal(old.status, 401);
  assert.equal(old.data.code, 'unauthenticated');
  assert.ok(w.db.read('forum_users', 'gone1'), 'nothing was deleted');
  assert.deepEqual(w.auth.deleted, []);

  const admin = w.auth.addUser({ uid: ADMIN, email: 'owner@example.test' });
  const refused = await call(deleteAccount, '/api/delete-account', { token: admin });
  assert.equal(refused.status, 403);
  assert.equal(refused.data.code, 'forbidden');
  assert.deepEqual(w.auth.deleted, []);
});

test('delete-account takes the account\'s review cards down in Discord', async () => {
  w = world({ seed: accountSeed(), env: { DISCORD_BOT_TOKEN: 'test-bot-token' } });
  const token = w.auth.addUser({ uid: 'gone1', email: 'gone1@example.test' });
  assert.equal((await call(deleteAccount, '/api/delete-account', { token })).status, 200);
  assert.deepEqual(w.net.discord.deleted.map(d => [d.channel, d.id]), [['510000000000000005', '700000000000000007']]);
  assert.equal(w.net.discord.deleted[0].auth, 'Bot test-bot-token');
});
