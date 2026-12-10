import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import me, { config as meConfig } from '../me.mjs';
import download, { config as downloadConfig } from '../download.mjs';
import { world, call, captureErrors } from '../lib/testing/fakes.mjs';
import { ACTIVE, UNUSED, EXPIRED, BANNED, DAY, KEY_FIELDS, FILE, keyauthState, catalogWithFile, linked } from './fixtures.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

test('paths', () => {
  assert.equal(meConfig.path, '/api/me');
  assert.equal(downloadConfig.path, '/api/download');
});

/* ---- /api/me ---- */
test("me returns the caller's keys, orders (newest first) and downloads, in the contract shapes", async () => {
  w = world({
    keyauth: keyauthState(),
    seed: {
      catalog: catalogWithFile,
      account_keys: {
        [ACTIVE]: linked('u1'),
        [EXPIRED]: linked('u1', { source: 'linked', planId: null, planDays: null, linkedAt: new Date(Date.now() - 20 * DAY), lastResetAt: new Date(Date.now() - 5 * DAY) }),
        [UNUSED]: linked('someone-else')
      },
      orders: {
        'EX-OLDER222': { uid: 'u1', email: 'u1@example.test', productId: 'exile-rr', planId: '7d', planDays: 7, price: 13.49, discountCode: 'SAVE10', key: EXPIRED, status: 'delivered', source: 'admin', note: 'secret admin note', createdAt: new Date(Date.now() - 20 * DAY) },
        'EX-NEWER333': { uid: 'u1', email: 'u1@example.test', productId: 'exile-rr', planId: '30d', planDays: 30, price: 29.99, discountCode: null, key: ACTIVE, status: 'delivered', source: 'admin', note: '', createdAt: new Date(Date.now() - 3 * DAY) },
        'EX-OTHERS44': { uid: 'someone-else', email: 'x@example.test', productId: 'exile-rr', planId: '7d', planDays: 7, price: 14.99, key: UNUSED, status: 'delivered', createdAt: new Date() }
      }
    }
  });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const { status, data } = await call(me, '/api/me', { token });
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(data).sort(), ['downloads', 'keys', 'ok', 'orders', 'profile', 'staff']);
  assert.equal(data.staff, null);

  assert.deepEqual(data.keys.map(k => k.key), [ACTIVE, EXPIRED]);
  for (const key of data.keys) assert.deepEqual(Object.keys(key).sort(), KEY_FIELDS);
  const [active, expired] = data.keys;
  assert.equal(active.state, 'active');
  assert.equal(active.hwidBound, true);
  assert.equal(active.source, 'purchase');
  assert.equal(active.planDays, 30);
  assert.equal(active.nextResetAt, null);
  assert.ok(Date.parse(active.expiresAt) > Date.now());
  assert.match(active.linkedAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal(expired.state, 'expired');
  assert.equal(expired.source, 'linked');
  assert.equal(expired.planDays, null);
  assert.ok(Date.parse(expired.nextResetAt) > Date.now() + 24 * DAY);

  assert.deepEqual(data.orders.map(o => o.id), ['EX-NEWER333', 'EX-OLDER222']);
  assert.deepEqual(Object.keys(data.orders[0]).sort(),
    ['createdAt', 'discountCode', 'id', 'key', 'planDays', 'planId', 'price', 'productId', 'status']);
  assert.ok(!JSON.stringify(data).includes('secret admin note'));
  assert.ok(!JSON.stringify(data).includes(UNUSED), "another account's key is not shown");

  assert.deepEqual(data.downloads, [{
    productId: 'exile-rr', kind: 'zip', version: '1.4', fileName: 'ExileRR-1.4.zip', size: 18874368,
    updatedAt: '2026-12-01T10:00:00.000Z', allowed: true
  }]);
  assert.ok(!JSON.stringify(data).includes('downloads/exile-rr'), 'the storage path is not exposed');
});

test('me marks the download as not allowed when the only key is expired, and for an account with no keys', async () => {
  w = world({ keyauth: keyauthState(), seed: { catalog: catalogWithFile, account_keys: { [EXPIRED]: linked('u1') } } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  assert.equal((await call(me, '/api/me', { token })).data.downloads[0].allowed, false);
  const empty = w.auth.addUser({ uid: 'u9', email: 'u9@example.test' });
  const { data } = await call(me, '/api/me', { token: empty });
  assert.deepEqual(data.keys, []);
  assert.deepEqual(data.orders, []);
  assert.equal(data.downloads[0].allowed, false);
});

test('me still answers when KeyAuth is not set up or is down: keys come back as unknown', async () => {
  for (const variant of ['not-configured', 'down']) {
    w = world({
      keyauth: variant === 'down' ? { ...keyauthState(), down: true } : keyauthState(),
      env: variant === 'not-configured' ? { KEYAUTH_SELLER_KEY: null } : {},
      seed: { catalog: catalogWithFile, account_keys: { [ACTIVE]: linked('u1') } }
    });
    const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
    const logged = captureErrors();
    let result;
    try { result = await call(me, '/api/me', { token }); } finally { logged.restore(); }
    assert.equal(result.status, 200, variant);
    assert.equal(result.data.keys[0].state, 'unknown');
    assert.equal(result.data.keys[0].expiresAt, null);
    assert.equal(result.data.keys[0].hwidBound, false);
    assert.equal(result.data.downloads[0].allowed, true);
    if (variant === 'not-configured') assert.equal(w.net.keyauth.calls.length, 0);
    w.close(); w = null;
  }
});

test('me: one key failing in KeyAuth does not take the others down with it', async () => {
  const state = keyauthState();
  w = world({ keyauth: state, seed: { catalog: catalogWithFile, account_keys: { [ACTIVE]: linked('u1'), [UNUSED]: linked('u1') } } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes(encodeURIComponent(UNUSED))) return new Response('<html>502 Bad Gateway</html>', { status: 502 });
    return realFetch(url, init);
  };
  const logged = captureErrors();
  let result;
  try { result = await call(me, '/api/me', { token }); } finally { logged.restore(); globalThis.fetch = realFetch; }
  const states = Object.fromEntries(result.data.keys.map(k => [k.key, k.state]));
  assert.deepEqual(states, { [ACTIVE]: 'active', [UNUSED]: 'unknown' });
});

test('me needs a signed-in, verified account', async () => {
  w = world();
  assert.equal((await call(me, '/api/me')).data.code, 'unauthenticated');
  const token = w.auth.addUser({ uid: 'u2', email: 'u2@example.test', emailVerified: false });
  assert.equal((await call(me, '/api/me', { token })).data.code, 'unverified');
});

/* ---- /api/download ---- */
test('download gives a five-minute signed link to an account with an active or unused key', async () => {
  for (const key of [ACTIVE, UNUSED]) {
    w = world({ keyauth: keyauthState(), files: [FILE], seed: { catalog: catalogWithFile, account_keys: { [key]: linked('u1') } } });
    const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
    const before = Date.now();
    const { status, data } = await call(download, '/api/download', { token, body: { productId: 'exile-rr' } });
    assert.equal(status, 200, key);
    assert.deepEqual(Object.keys(data).sort(), ['fileName', 'ok', 'url']);
    assert.equal(data.fileName, 'ExileRR-1.4.zip');
    assert.match(data.url, /^https:\/\//);
    assert.equal(w.bucket.signed.length, 1);
    const { path, options } = w.bucket.signed[0];
    assert.equal(path, FILE);
    assert.equal(options.version, 'v4');
    assert.equal(options.action, 'read');
    assert.ok(options.expires >= before + 5 * 60000 && options.expires <= Date.now() + 5 * 60000);
    assert.equal(options.responseDisposition, 'attachment; filename="ExileRR-1.4.zip"');
    w.close(); w = null;
  }
});

test('download is refused without a key, with only an expired or banned key, or with a key for another product', async () => {
  const cases = [
    { name: 'no key', keys: {} },
    { name: 'expired', keys: { [EXPIRED]: linked('u1') } },
    { name: 'banned', keys: { [BANNED]: linked('u1') } },
    { name: 'other product', keys: { [ACTIVE]: linked('u1', { productId: 'exile-fn' }) } },
    { name: "someone else's key", keys: { [ACTIVE]: linked('u2') } }
  ];
  for (const c of cases) {
    w = world({ keyauth: keyauthState(), files: [FILE], seed: { catalog: catalogWithFile, account_keys: c.keys } });
    const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
    const { status, data } = await call(download, '/api/download', { token, body: { productId: 'exile-rr' } });
    assert.equal(status, 403, c.name);
    assert.equal(data.code, 'forbidden', c.name);
    assert.equal(data.url, undefined);
    assert.equal(w.bucket.signed.length, 0, c.name);
    w.close(); w = null;
  }
});

test('download: one usable key among several is enough', async () => {
  w = world({ keyauth: keyauthState(), files: [FILE], seed: { catalog: catalogWithFile, account_keys: { [EXPIRED]: linked('u1'), [BANNED]: linked('u1'), [UNUSED]: linked('u1') } } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  assert.equal((await call(download, '/api/download', { token, body: { productId: 'exile-rr' } })).status, 200);
});

test('download when the key cannot be checked: allowed if KeyAuth is not set up, refused if it is down', async () => {
  w = world({ keyauth: keyauthState(), env: { KEYAUTH_SELLER_KEY: null }, files: [FILE], seed: { catalog: catalogWithFile, account_keys: { [EXPIRED]: linked('u1') } } });
  let token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  assert.equal((await call(download, '/api/download', { token, body: { productId: 'exile-rr' } })).status, 200);
  // ...but still not without any key at all.
  const none = w.auth.addUser({ uid: 'u3', email: 'u3@example.test' });
  assert.equal((await call(download, '/api/download', { token: none, body: { productId: 'exile-rr' } })).status, 403);
  w.close();

  w = world({ keyauth: { ...keyauthState(), down: true }, files: [FILE], seed: { catalog: catalogWithFile, account_keys: { [ACTIVE]: linked('u1') } } });
  token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const logged = captureErrors();
  try {
    const { status, data } = await call(download, '/api/download', { token, body: { productId: 'exile-rr' } });
    assert.equal(status, 502);
    assert.equal(data.code, 'upstream');
  } finally { logged.restore(); }
  assert.equal(w.bucket.signed.length, 0);
});

test('download: no file, unreleased product, missing file, path outside downloads/, bad input', async () => {
  w = world({ keyauth: keyauthState(), files: [], seed: {
    catalog: {
      ...catalogWithFile,
      'exile-apex': { name: 'Exile Apex', released: true, download: { path: 'secrets/service-account.json', fileName: 'x.zip' } },
      'exile-up': { name: 'Exile Up', released: true, download: { path: 'downloads/../secrets/x.zip', fileName: 'x.zip' } }
    },
    account_keys: {
      [ACTIVE]: linked('u1'),
      [UNUSED]: linked('u1', { productId: 'exile-fn' }),
      'EXILE-APEX-KEY-00001': linked('u1', { productId: 'exile-apex' }),
      'EXILE-UP-KEY-0000001': linked('u1', { productId: 'exile-up' })
    }
  } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const get = (productId) => call(download, '/api/download', { token, body: { productId } });
  const logged = captureErrors();
  try {
    assert.equal((await get('exile-rr')).data.code, 'not-found', 'in the catalog but not in Storage');
    assert.equal((await get('exile-fn')).data.code, 'not-found', 'not released');
    assert.equal((await get('exile-apex')).data.code, 'not-found', 'path outside downloads/');
    assert.equal((await get('exile-up')).data.code, 'not-found', 'path with ..');
    assert.equal((await get('exile-nothing')).data.code, 'not-found');
    assert.equal((await get('Exile RR')).data.code, 'invalid');
    assert.equal((await get(undefined)).data.code, 'invalid');
  } finally { logged.restore(); }
  assert.equal(w.bucket.signed.length, 0);
});

test('download: Storage failing is reported as upstream without leaking the reason', async () => {
  w = world({ keyauth: keyauthState(), files: [FILE], seed: { catalog: catalogWithFile, account_keys: { [ACTIVE]: linked('u1') } } });
  w.bucket.file = () => ({ exists: async () => { throw new Error('bucket exile-private does not exist'); } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const logged = captureErrors();
  try {
    const { status, data } = await call(download, '/api/download', { token, body: { productId: 'exile-rr' } });
    assert.equal(status, 502);
    assert.equal(data.code, 'upstream');
    assert.ok(!JSON.stringify(data).includes('exile-private'));
  } finally { logged.restore(); }
});

test('download: a file name cannot inject into the header', async () => {
  const catalog = { 'exile-rr': { ...catalogWithFile['exile-rr'], download: { path: FILE, fileName: 'Exile"RR\r\nX-Evil: 1.zip' } } };
  w = world({ keyauth: keyauthState(), files: [FILE], seed: { catalog, account_keys: { [ACTIVE]: linked('u1') } } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const { status } = await call(download, '/api/download', { token, body: { productId: 'exile-rr' } });
  assert.equal(status, 200);
  const header = w.bucket.signed[0].options.responseDisposition;
  assert.ok(!/[\r\n]/.test(header));
  assert.equal((header.match(/"/g) || []).length, 2);
});

test('download needs a verified account', async () => {
  w = world({ files: [FILE], seed: { catalog: catalogWithFile } });
  assert.equal((await call(download, '/api/download', { body: { productId: 'exile-rr' } })).data.code, 'unauthenticated');
  const token = w.auth.addUser({ uid: 'u2', email: 'u2@example.test', emailVerified: false });
  assert.equal((await call(download, '/api/download', { token, body: { productId: 'exile-rr' } })).data.code, 'unverified');
});
