import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import lookup, { config as lookupConfig } from '../admin-key-lookup.mjs';
import action, { config as actionConfig } from '../admin-key-action.mjs';
import addAll, { config as addAllConfig } from '../admin-add-time-all.mjs';
import me from '../me.mjs';
import { world, call, captureErrors, ADMIN } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

const DAY = 86400000;
const secs = (ms) => Math.floor(ms / 1000);
const KEY = 'EXILE-STAFF-TEST-0001';
const UNUSED = 'EXILE-STAFF-UNUSED-01';
const LOOSE = 'EXILE-RESELLER-00001';

function setUp({ keyauth = {}, env } = {}) {
  const now = Date.now();
  w = world({
    env,
    seed: {
      account_keys: {
        [KEY]: { uid: 'cust-1', productId: 'exile-rr', planDays: 30, source: 'purchase', orderId: 'EX-AAAA1111', linkedAt: new Date(now - 5 * DAY), lastResetAt: null, resetCount: 1 },
        [UNUSED]: { uid: 'cust-1', productId: 'exile-rr', planDays: 7, source: 'purchase', orderId: 'EX-BBBB2222', linkedAt: new Date(now - DAY), lastResetAt: null, resetCount: 0 }
      },
      orders: {
        'EX-AAAA1111': { uid: 'cust-1', email: 'buyer@example.test', key: KEY, productId: 'exile-rr', planDays: 30, status: 'delivered' },
        'EX-BBBB2222': { uid: 'cust-1', email: 'buyer@example.test', key: UNUSED, productId: 'exile-rr', planDays: 7, status: 'delivered' }
      },
      forum_users: { 'cust-1': { name: 'Buyer', nameLower: 'buyer' } },
      forum_usernames: { buyer: { uid: 'cust-1' } }
    },
    keyauth: {
      licenses: {
        [KEY]: { status: 'Used', usedby: KEY, usedon: secs(now - 5 * DAY), duration: 30 * 86400 },
        [UNUSED]: { status: 'Not Used', duration: 7 * 86400 },
        [LOOSE]: { status: 'Used', usedby: LOOSE, usedon: secs(now - DAY), duration: 7 * 86400 }
      },
      users: {
        [KEY]: { hwid: 'S-1-5-21-abc', subscriptions: [{ subscription: 'exile', expiry: String(secs(now + 25 * DAY)) }] },
        [LOOSE]: { hwid: null, subscriptions: [{ subscription: 'exile', expiry: String(secs(now + 6 * DAY)) }] }
      },
      ...keyauth
    }
  });
  const admin = w.auth.addUser({ uid: ADMIN, email: 'owner@example.test' });
  const customer = w.auth.addUser({ uid: 'cust-1', email: 'buyer@example.test' });
  return { admin, customer, now };
}

const expiryOf = (username) => Number(w.net.keyauth.users[username].subscriptions[0].expiry);
const act = (token, body) => call(action, '/api/admin-key-action', { token, body });

test('paths', () => {
  assert.equal(lookupConfig.path, '/api/admin-key-lookup');
  assert.equal(actionConfig.path, '/api/admin-key-action');
  assert.equal(addAllConfig.path, '/api/admin-add-time-all');
});

test('only the admin can use the staff tools', async () => {
  const { customer } = setUp();
  for (const [endpoint, path, body] of [
    [lookup, '/api/admin-key-lookup', { query: KEY }],
    [action, '/api/admin-key-action', { key: KEY, action: 'reset-hwid', reason: 'help' }],
    [addAll, '/api/admin-add-time-all', { days: 1, reason: 'downtime' }]
  ]) {
    assert.equal((await call(endpoint, path, { body })).status, 401, path);
    assert.equal((await call(endpoint, path, { token: customer, body })).status, 403, path);
  }
});

test('lookup finds keys by order number, email, key, username, and unlinked keys KeyAuth knows', async () => {
  const { admin } = setUp();
  const find = async (query) => (await call(lookup, '/api/admin-key-lookup', { token: admin, body: { query } })).data;

  const byOrder = await find('ex-aaaa1111');
  assert.equal(byOrder.matches.length, 1);
  assert.equal(byOrder.matches[0].key.key, KEY);
  assert.deepEqual(byOrder.matches[0].customer, { uid: 'cust-1', email: 'buyer@example.test', name: 'Buyer' });
  assert.equal(byOrder.matches[0].key.state, 'active');
  assert.equal(byOrder.matches[0].key.hwidBound, true);
  assert.equal(byOrder.matches[0].key.resetCount, 1);
  assert.equal(byOrder.matches[0].key.orderId, 'EX-AAAA1111');
  assert.equal(byOrder.matches[0].key.linked, true);
  assert.equal(byOrder.keyauthConfigured, true);

  assert.equal((await find('BUYER@example.test')).matches.length, 2);
  assert.equal((await find('Buyer')).matches.length, 2);
  assert.equal((await find(KEY)).matches[0].key.keyauthUser, KEY);

  const loose = await find(LOOSE);
  assert.equal(loose.matches.length, 1);
  assert.equal(loose.matches[0].customer, null);
  assert.equal(loose.matches[0].key.linked, false);
  assert.equal(loose.matches[0].key.state, 'active');

  assert.deepEqual((await find('EXILE-NOBODY-KNOWS-01')).matches, []);
  assert.deepEqual((await find('nobody@example.test')).matches, []);
});

test('add time extends the KeyAuth subscription by whole days and shows on the dashboard without the reason', async () => {
  const { admin, customer } = setUp();
  const before = expiryOf(KEY);
  const { status, data } = await act(admin, { key: KEY, action: 'add-time', amount: 2, unit: 'days', reason: 'Downtime on 5 Dec' });
  assert.equal(status, 200);
  assert.equal(expiryOf(KEY), before + 2 * 86400);
  const extend = w.net.keyauth.calls.find(c => c.type === 'extend');
  assert.deepEqual(extend.params, { type: 'extend', user: KEY, sub: 'exile', expiry: '2', activeOnly: '0' });
  assert.equal(data.key.log[0].action, 'add-time');
  assert.equal(data.key.log[0].reason, 'Downtime on 5 Dec');
  assert.equal(data.key.log[0].by, 'owner@example.test');
  assert.equal(Date.parse(data.key.expiresAt) / 1000, before + 2 * 86400);

  const mine = (await call(me, '/api/me', { token: customer })).data.keys.find(k => k.key === KEY);
  assert.equal(mine.staffChanges.length, 1);
  assert.deepEqual(Object.keys(mine.staffChanges[0]).sort(), ['amount', 'at', 'kind', 'unit']);
  assert.equal(mine.staffChanges[0].kind, 'time-added');
  assert.equal(mine.staffChanges[0].amount, 2);
  assert.ok(!JSON.stringify(mine).includes('Downtime on 5 Dec'), 'the reason stays internal');
});

test('remove time takes seconds off, in days or hours', async () => {
  const { admin } = setUp();
  const before = expiryOf(KEY);
  assert.equal((await act(admin, { key: KEY, action: 'remove-time', amount: 5, unit: 'hours', reason: 'Wrong plan' })).status, 200);
  assert.equal(expiryOf(KEY), before - 5 * 3600);
  assert.equal((await act(admin, { key: KEY, action: 'remove-time', amount: 1, unit: 'days', reason: 'Wrong plan' })).status, 200);
  assert.equal(expiryOf(KEY), before - 5 * 3600 - 86400);
  assert.equal(w.net.keyauth.calls.filter(c => c.type === 'subtract')[0].params.seconds, String(5 * 3600));
});

test('a staff HWID reset clears the lock without using the customer\'s own reset', async () => {
  const { admin } = setUp();
  const { status, data } = await act(admin, { key: KEY, action: 'reset-hwid', reason: 'New PC, reset used last week' });
  assert.equal(status, 200);
  assert.equal(w.net.keyauth.users[KEY].hwid, null);
  assert.equal(data.key.hwidBound, false);
  const stored = w.db._read(`account_keys/${KEY}`);
  assert.equal(stored.lastResetAt, null);
  assert.equal(stored.resetCount, 1);

  const again = await act(admin, { key: KEY, action: 'reset-hwid', reason: 'again' });
  assert.equal(again.status, 400);
  assert.match(again.data.message, /isn't locked/);
});

test('ban and unban', async () => {
  const { admin } = setUp();
  const banned = await act(admin, { key: KEY, action: 'ban', reason: 'Chargeback' });
  assert.equal(banned.status, 200);
  assert.equal(banned.data.key.state, 'banned');
  assert.equal(w.net.keyauth.calls.find(c => c.type === 'banuser').params.reason, 'Chargeback');
  assert.equal((await act(admin, { key: KEY, action: 'ban', reason: 'twice' })).status, 400);

  const unbanned = await act(admin, { key: KEY, action: 'unban', reason: 'Chargeback withdrawn' });
  assert.equal(unbanned.status, 200);
  assert.equal(unbanned.data.key.state, 'active');
  assert.deepEqual(unbanned.data.key.staffChanges.map(c => c.kind), ['unbanned', 'banned']);
});

test('bad input and keys that can\'t be changed are refused before KeyAuth is touched', async () => {
  const { admin } = setUp();
  const cases = [
    [{ key: KEY, action: 'add-time', amount: 2, unit: 'days' }, /reason/i],
    [{ key: KEY, action: 'add-time', amount: 2, unit: 'days', reason: 'x' }, /reason/i],
    [{ key: KEY, action: 'add-time', amount: 0, unit: 'days', reason: 'ok reason' }, /1 to 365/],
    [{ key: KEY, action: 'add-time', amount: 1.5, unit: 'days', reason: 'ok reason' }, /whole number/],
    [{ key: KEY, action: 'add-time', amount: 2, unit: 'hours', reason: 'ok reason' }, /whole days/],
    [{ key: KEY, action: 'remove-time', amount: 9000, unit: 'hours', reason: 'ok reason' }, /1 to 8760/],
    [{ key: KEY, action: 'remove-time', amount: 1, reason: 'ok reason' }, /days or hours/],
    [{ key: KEY, action: 'explode', reason: 'ok reason' }, /what to do/],
    [{ key: '', action: 'ban', reason: 'ok reason' }, /Choose a key/]
  ];
  for (const [body, message] of cases) {
    const { status, data } = await act(admin, body);
    assert.equal(status, 400, JSON.stringify(body));
    assert.match(data.message, message, JSON.stringify(body));
  }
  assert.equal(w.net.keyauth.calls.length, 0);

  const unused = await act(admin, { key: UNUSED, action: 'add-time', amount: 1, unit: 'days', reason: 'ok reason' });
  assert.equal(unused.status, 400);
  assert.match(unused.data.message, /hasn't been used yet/);
  const missing = await act(admin, { key: 'EXILE-NOBODY-KNOWS-01', action: 'ban', reason: 'ok reason' });
  assert.equal(missing.status, 404);
});

test('without the seller key the actions say KeyAuth isn\'t connected, and lookup still works', async () => {
  const { admin } = setUp({ env: { KEYAUTH_SELLER_KEY: null } });
  const { status, data } = await act(admin, { key: KEY, action: 'reset-hwid', reason: 'help' });
  assert.equal(status, 503);
  assert.equal(data.code, 'not-configured');
  const found = (await call(lookup, '/api/admin-key-lookup', { token: admin, body: { query: KEY } })).data;
  assert.equal(found.keyauthConfigured, false);
  assert.equal(found.matches[0].key.state, 'unknown');
});

test('when KeyAuth refuses, nothing is logged and the admin sees why', async () => {
  const { admin } = setUp({ keyauth: { refuse: ['extend'] } });
  const logged = captureErrors();
  try {
    const { status, data } = await act(admin, { key: KEY, action: 'add-time', amount: 1, unit: 'days', reason: 'ok reason' });
    assert.equal(status, 502);
    assert.equal(data.code, 'upstream');
  } finally { logged.restore(); }
  assert.equal(w.db._read(`account_keys/${KEY}`).staffChanges, undefined);
});

test('add time to everyone extends only running subscriptions and is logged once', async () => {
  const now = Date.now();
  const { admin } = setUp({ keyauth: { users: {
    [KEY]: { hwid: null, subscriptions: [{ subscription: 'default', expiry: String(secs(now + 25 * DAY)) }] },
    'OLD-USER-KEY-000001': { hwid: null, subscriptions: [{ subscription: 'default', expiry: String(secs(now - DAY)) }] }
  } } });
  const before = expiryOf(KEY);
  const oldBefore = expiryOf('OLD-USER-KEY-000001');
  const { status } = await call(addAll, '/api/admin-add-time-all', { token: admin, body: { days: 2, reason: 'Detected 5–7 Dec' } });
  assert.equal(status, 200);
  assert.equal(expiryOf(KEY), before + 2 * 86400);
  assert.equal(expiryOf('OLD-USER-KEY-000001'), oldBefore);
  assert.deepEqual(w.net.keyauth.calls.find(c => c.type === 'extend').params,
    { type: 'extend', user: 'all', sub: 'default', expiry: '2', activeOnly: '1' });
  const bad = await call(addAll, '/api/admin-add-time-all', { token: admin, body: { days: 31, reason: 'too much' } });
  assert.equal(bad.status, 400);
});

test('an unused key can\'t be banned, and an expired key can\'t lose time', async () => {
  const { admin } = setUp();
  const banUnused = await act(admin, { key: UNUSED, action: 'ban', reason: 'ok reason' });
  assert.equal(banUnused.status, 400);
  assert.match(banUnused.data.message, /no user to ban/);
  w.net.keyauth.users[KEY].subscriptions[0].expiry = String(secs(Date.now() - DAY));
  const fromExpired = await act(admin, { key: KEY, action: 'remove-time', amount: 1, unit: 'days', reason: 'ok reason' });
  assert.equal(fromExpired.status, 400);
  assert.match(fromExpired.data.message, /already run out/);
  assert.equal(w.net.keyauth.calls.some(c => c.type === 'subtract' || c.type === 'banuser'), false);
});
