import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import linkKey, { config as linkConfig } from '../link-key.mjs';
import hwidReset, { config as hwidConfig } from '../hwid-reset.mjs';
import { world, call, captureErrors } from '../lib/testing/fakes.mjs';
import { ACTIVE, UNUSED, EXPIRED, BANNED, DAY, KEY_FIELDS, keyauthState, catalogWithFile, linked } from './fixtures.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

test('paths', () => {
  assert.equal(linkConfig.path, '/api/link-key');
  assert.equal(hwidConfig.path, '/api/hwid-reset');
});

/* ---- /api/link-key ---- */
test('link-key links a key that exists in KeyAuth and returns it', async () => {
  w = world({ keyauth: keyauthState() });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const { status, data } = await call(linkKey, '/api/link-key', { token, body: { key: `  ${UNUSED}  ` } });
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(data.key).sort(), KEY_FIELDS);
  assert.equal(data.key.key, UNUSED);
  assert.equal(data.key.state, 'unused');
  assert.equal(data.key.source, 'linked');
  assert.equal(data.key.productId, 'exile-rr');
  assert.equal(data.key.planDays, 7, "the plan length comes from KeyAuth's duration");
  assert.equal(data.key.nextResetAt, null);

  const stored = w.db.read('account_keys', UNUSED);
  assert.equal(stored.uid, 'u1');
  assert.equal(stored.source, 'linked');
  assert.equal(stored.orderId, null);
  assert.equal(stored.resetCount, 0);
});

test('link-key: same account gets the key back, another account gets a conflict', async () => {
  w = world({ keyauth: keyauthState() });
  const one = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const two = w.auth.addUser({ uid: 'u2', email: 'u2@example.test' });

  assert.equal((await call(linkKey, '/api/link-key', { token: one, body: { key: ACTIVE } })).status, 200);
  const again = await call(linkKey, '/api/link-key', { token: one, body: { key: ACTIVE } });
  assert.equal(again.status, 200);
  assert.equal(again.data.key.key, ACTIVE);
  assert.equal(again.data.key.state, 'active');

  const other = await call(linkKey, '/api/link-key', { token: two, body: { key: ACTIVE } });
  assert.equal(other.status, 409);
  assert.deepEqual(other.data, { ok: false, code: 'conflict', message: 'That key is already linked to another account.' });
  assert.equal(w.db.read('account_keys', ACTIVE).uid, 'u1');
  assert.equal(w.db.all('account_keys').length, 1);
});

test('link-key: accounts linking the same key at the same moment — only one gets it', async () => {
  w = world({ keyauth: keyauthState() });
  const tokens = ['a', 'b', 'c'].map(n => w.auth.addUser({ uid: `race-${n}`, email: `${n}@example.test` }));
  const results = await Promise.all(tokens.map(token => call(linkKey, '/api/link-key', { token, body: { key: UNUSED } })));
  assert.equal(results.filter(r => r.status === 200).length, 1);
  assert.equal(results.filter(r => r.status === 409 && r.data.code === 'conflict').length, 2);
  assert.equal(w.db.all('account_keys').length, 1);
});

test('link-key: unknown, banned, malformed keys and case', async () => {
  w = world({ keyauth: keyauthState() });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const link = (key, extra = {}) => call(linkKey, '/api/link-key', { token, body: { key, ...extra } });

  const missing = await link('EXILE-NOBODY-HAS-THIS-1');
  assert.equal(missing.status, 404);
  assert.equal(missing.data.code, 'not-found');

  const lower = await link(UNUSED.toLowerCase());
  assert.equal(lower.status, 404, 'case is kept: a different case is a different key');

  const banned = await link(BANNED);
  assert.equal(banned.status, 403);
  assert.equal(banned.data.code, 'forbidden');

  w.db.seed('mail_log', 'link_u1', { count: 0, windowStart: new Date() });   // keep this test about shapes, not the limit
  for (const bad of ['', 'short', 'has a space in it', 'x'.repeat(81), 'slash/in-the-key-here', 'line\nbreak-in-the-key', undefined, 12345678901, { a: 1 }]) {
    const { status, data } = await link(bad);
    assert.equal(status, 400, String(bad));
    assert.equal(data.code, 'invalid');
  }
  assert.equal(w.db.all('account_keys').length, 0);
});

test('link-key: product comes from stock when the key was sold here, else from the request', async () => {
  w = world({
    keyauth: keyauthState(),
    seed: {
      catalog: { ...catalogWithFile, 'exile-fn': { name: 'Exile FN', released: true, plans: [{ id: '30d', days: 30, price: 20 }] } },
      key_stock: {
        s1: { productId: 'exile-fn', planId: '30d', key: ACTIVE, status: 'assigned', assignedTo: 'deleted-account' },
        s2: { productId: 'exile-rr', planId: '7d', key: UNUSED, status: 'available' }
      }
    }
  });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });

  const fromStock = await call(linkKey, '/api/link-key', { token, body: { key: ACTIVE, productId: 'exile-rr' } });
  assert.equal(fromStock.data.key.productId, 'exile-fn');
  assert.equal(fromStock.data.key.planDays, 30);

  // A key still waiting to be sold can't be claimed by guessing it.
  const unsold = await call(linkKey, '/api/link-key', { token, body: { key: UNUSED } });
  assert.equal(unsold.status, 404);
  assert.equal(unsold.data.code, 'not-found');
  assert.equal(w.db.read('account_keys', UNUSED), undefined);

  const chosen = await call(linkKey, '/api/link-key', { token, body: { key: EXPIRED, productId: 'exile-fn' } });
  assert.equal(chosen.data.key.productId, 'exile-fn');
  const nonsense = await call(linkKey, '/api/link-key', { token, body: { key: BANNED, productId: '../etc' } });
  assert.equal(nonsense.data.code, 'invalid');
});

test('link-key: ten attempts an hour, failed or not', async () => {
  w = world({ keyauth: keyauthState() });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  for (let i = 0; i < 10; i++) {
    const { status } = await call(linkKey, '/api/link-key', { token, body: { key: `EXILE-GUESS-${String(i).padStart(6, '0')}` } });
    assert.equal(status, 404);
  }
  const blocked = await call(linkKey, '/api/link-key', { token, body: { key: UNUSED } });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.data.code, 'rate-limited');
  assert.equal(w.db.all('account_keys').length, 0, 'a real key is refused too once the limit is hit');
  assert.equal(w.net.keyauth.calls.filter(c => c.key === UNUSED).length, 0, 'KeyAuth is not asked once the limit is hit');

  // Another account has its own allowance.
  const other = w.auth.addUser({ uid: 'u2', email: 'u2@example.test' });
  assert.equal((await call(linkKey, '/api/link-key', { token: other, body: { key: UNUSED } })).status, 200);
});

test('link-key: malformed attempts count towards the limit too', async () => {
  w = world({ keyauth: keyauthState() });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  for (let i = 0; i < 10; i++) {
    assert.equal((await call(linkKey, '/api/link-key', { token, body: { key: 'nope' } })).status, 400);
  }
  assert.equal((await call(linkKey, '/api/link-key', { token, body: { key: UNUSED } })).status, 429);
});

test('link-key: the limit window reopens after an hour', async () => {
  w = world({ keyauth: keyauthState() });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  w.db.seed('mail_log', 'link_u1', { kind: 'link-key', count: 10, windowStart: new Date(Date.now() - 61 * 60 * 1000) });
  assert.equal((await call(linkKey, '/api/link-key', { token, body: { key: UNUSED } })).status, 200);
  assert.equal(w.db.read('mail_log', 'link_u1').count, 1);
});

test('link-key: KeyAuth not set up is not-configured; KeyAuth down is upstream; nothing is linked', async () => {
  w = world({ keyauth: keyauthState(), env: { KEYAUTH_SELLER_KEY: null } });
  let token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const off = await call(linkKey, '/api/link-key', { token, body: { key: UNUSED } });
  assert.equal(off.status, 503);
  assert.equal(off.data.code, 'not-configured');
  assert.equal(w.db.all('account_keys').length, 0);
  w.close();

  w = world({ keyauth: { ...keyauthState(), down: true } });
  token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const logged = captureErrors();
  try {
    const down = await call(linkKey, '/api/link-key', { token, body: { key: UNUSED } });
    assert.equal(down.status, 502);
    assert.equal(down.data.code, 'upstream');
  } finally { logged.restore(); }
  assert.equal(w.db.all('account_keys').length, 0);
});

test('link-key needs a verified account', async () => {
  w = world({ keyauth: keyauthState() });
  assert.equal((await call(linkKey, '/api/link-key', { body: { key: UNUSED } })).data.code, 'unauthenticated');
  const token = w.auth.addUser({ uid: 'u2', email: 'u2@example.test', emailVerified: false });
  assert.equal((await call(linkKey, '/api/link-key', { token, body: { key: UNUSED } })).data.code, 'unverified');
});

/* ---- /api/hwid-reset ---- */
test('hwid-reset really resets in KeyAuth, then records it and starts the 30-day wait', async () => {
  w = world({ keyauth: keyauthState(), seed: { account_keys: { [ACTIVE]: linked('u1') } } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const before = Date.now();
  const { status, data } = await call(hwidReset, '/api/hwid-reset', { token, body: { key: ACTIVE } });
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(data.key).sort(), KEY_FIELDS);
  assert.equal(data.key.hwidBound, false);
  assert.equal(data.key.state, 'active');
  const next = Date.parse(data.key.nextResetAt);
  assert.ok(next >= before + 30 * DAY && next <= Date.now() + 30 * DAY);

  assert.equal(w.net.keyauth.users[ACTIVE].hwid, null, 'KeyAuth was told');
  const resetCall = w.net.keyauth.calls.find(c => c.type === 'resetuser');
  assert.equal(resetCall.user, ACTIVE);
  const stored = w.db.read('account_keys', ACTIVE);
  assert.equal(stored.resetCount, 1);
  assert.ok(stored.lastResetAt instanceof Date);

  // Straight away again: refused, and KeyAuth is not called a second time.
  w.net.keyauth.users[ACTIVE].hwid = 'PC-TWO';
  const again = await call(hwidReset, '/api/hwid-reset', { token, body: { key: ACTIVE } });
  assert.equal(again.status, 429);
  assert.equal(again.data.code, 'rate-limited');
  assert.match(again.data.message, /You can reset it again on \d{1,2} \w+ \d{4}\./);
  assert.equal(w.net.keyauth.calls.filter(c => c.type === 'resetuser').length, 1);
  assert.equal(w.net.keyauth.users[ACTIVE].hwid, 'PC-TWO');
});

test('hwid-reset: the window is 30 days from the last reset', async () => {
  w = world({ keyauth: keyauthState(), seed: { account_keys: {
    [ACTIVE]: linked('u1', { lastResetAt: new Date(Date.now() - 29 * DAY - 23 * 3600000), resetCount: 1 })
  } } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const early = await call(hwidReset, '/api/hwid-reset', { token, body: { key: ACTIVE } });
  assert.equal(early.status, 429);
  assert.equal(w.net.keyauth.calls.filter(c => c.type === 'resetuser').length, 0);

  w.db.seed('account_keys', ACTIVE, linked('u1', { lastResetAt: new Date(Date.now() - 30 * DAY - 60000), resetCount: 1 }));
  const late = await call(hwidReset, '/api/hwid-reset', { token, body: { key: ACTIVE } });
  assert.equal(late.status, 200);
  assert.equal(w.db.read('account_keys', ACTIVE).resetCount, 2);
});

test('hwid-reset is for the owner of the key only', async () => {
  w = world({ keyauth: keyauthState(), seed: { account_keys: { [ACTIVE]: linked('u1') } } });
  const thief = w.auth.addUser({ uid: 'u2', email: 'u2@example.test' });
  const theirs = await call(hwidReset, '/api/hwid-reset', { token: thief, body: { key: ACTIVE } });
  const nobodys = await call(hwidReset, '/api/hwid-reset', { token: thief, body: { key: 'EXILE-NOT-LINKED-00001' } });
  assert.equal(theirs.status, 404);
  assert.deepEqual(theirs.data, nobodys.data, "someone else's key and no key look the same");
  assert.equal(w.net.keyauth.calls.length, 0);
  assert.equal(w.net.keyauth.users[ACTIVE].hwid, 'PC-ONE');
});

test('hwid-reset: nothing to reset, banned, KeyAuth down or not set up — the 30 days are not used up', async () => {
  w = world({ keyauth: keyauthState(), seed: { account_keys: {
    [UNUSED]: linked('u1'), [BANNED]: linked('u1'), [ACTIVE]: linked('u1')
  } } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const reset = (key) => call(hwidReset, '/api/hwid-reset', { token, body: { key } });

  const unused = await reset(UNUSED);
  assert.equal(unused.status, 400);
  assert.equal(unused.data.code, 'invalid');
  assert.equal((await reset(BANNED)).data.code, 'forbidden');

  w.net.keyauth.users[ACTIVE].hwid = null;
  const unbound = await reset(ACTIVE);
  assert.equal(unbound.status, 400);
  assert.equal(unbound.data.code, 'invalid');

  w.net.keyauth.users[ACTIVE].hwid = 'PC-ONE';
  w.net.keyauth.down = true;
  const logged = captureErrors();
  try { assert.equal((await reset(ACTIVE)).data.code, 'upstream'); } finally { logged.restore(); }
  w.net.keyauth.down = false;

  delete process.env.KEYAUTH_SELLER_KEY;
  const off = await reset(ACTIVE);
  assert.equal(off.status, 503);
  assert.equal(off.data.code, 'not-configured');

  for (const key of [UNUSED, BANNED, ACTIVE]) {
    assert.equal(w.db.read('account_keys', key).lastResetAt, null);
    assert.equal(w.db.read('account_keys', key).resetCount, 0);
  }
  assert.equal((await call(hwidReset, '/api/hwid-reset', { token, body: {} })).data.code, 'invalid');
  assert.equal(w.net.keyauth.calls.filter(c => c.type === 'resetuser').length, 0);
});

test('hwid-reset needs a verified account', async () => {
  w = world({ keyauth: keyauthState(), seed: { account_keys: { [ACTIVE]: linked('u2') } } });
  assert.equal((await call(hwidReset, '/api/hwid-reset', { body: { key: ACTIVE } })).data.code, 'unauthenticated');
  const token = w.auth.addUser({ uid: 'u2', email: 'u2@example.test', emailVerified: false });
  assert.equal((await call(hwidReset, '/api/hwid-reset', { token, body: { key: ACTIVE } })).data.code, 'unverified');
});
