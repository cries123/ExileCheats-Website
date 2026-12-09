import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import version, { config as versionConfig } from '../version.mjs';
import updateDownload, { config as downloadConfig } from '../update-download.mjs';
import { world, call, captureErrors } from '../lib/testing/fakes.mjs';
import { ACTIVE, UNUSED, EXPIRED, BANNED, keyauthState, linked } from './fixtures.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

const EXE = 'downloads/exile-rr/program-1.1.0.exe';
const HASH = 'a'.repeat(64);
const withUpdate = (update = {}) => ({
  'exile-rr': {
    name: 'Exile RR', released: true,
    update: { path: EXE, fileName: 'ExileRR.exe', version: '1.1.0', hash: HASH, size: 1201664, changelog: 'Fixed offsets for the Dec 8 game patch', updatedAt: new Date('2026-12-08T10:00:00Z'), ...update }
  }
});
const getVersion = (method = 'GET') => version(new Request('https://exilecheats.net/api/version.json', { method }));
const ask = (key) => call(updateDownload, '/api/update-download', { body: { key } });

test('paths', () => {
  assert.equal(versionConfig.path, '/api/version.json');
  assert.equal(downloadConfig.path, '/api/update-download');
});

test('version.json: the published update, never cached, with the download address', async () => {
  w = world({ seed: { catalog: withUpdate() } });
  const res = await getVersion();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control'), /no-cache/);
  assert.deepEqual(await res.json(), {
    version: '1.1.0', url: 'https://exilecheats.net/api/update-download', hash: HASH,
    changelog: 'Fixed offsets for the Dec 8 game patch', size: 1201664, updatedAt: '2026-12-08T10:00:00.000Z'
  });
  assert.ok(!JSON.stringify(await (await getVersion()).json()).includes(EXE), 'the storage path is never shown');
  assert.equal((await getVersion('POST')).status, 405);
});

test('version.json: nothing published (or a broken entry) is a 404', async () => {
  w = world({ seed: {} });
  assert.equal((await getVersion()).status, 404);
  w.close();
  w = world({ seed: { catalog: withUpdate({ hash: 'not-a-hash' }) } });
  assert.equal((await getVersion()).status, 404);
  w.close();
  w = world({ seed: { catalog: withUpdate({ fileName: 'ExileRR.zip' }) } });
  assert.equal((await getVersion()).status, 404);
});

test('update-download: an active or unused key on an account gets a five-minute link', async () => {
  w = world({ keyauth: keyauthState(), files: [EXE], seed: { catalog: withUpdate(), account_keys: { [ACTIVE]: linked('u1'), [UNUSED]: linked('u2') } } });
  for (const key of [ACTIVE, ` ${UNUSED} `]) {
    const { status, data } = await ask(key);
    assert.equal(status, 200, key);
    assert.equal(data.version, '1.1.0');
    assert.equal(data.hash, HASH);
    assert.equal(data.fileName, 'ExileRR.exe');
    assert.match(data.url, /^https:\/\/storage\.example\.test\//);
    const ms = Date.parse(data.expiresAt) - Date.now();
    assert.ok(ms > 4 * 60000 && ms <= 5 * 60000);
  }
  assert.equal(w.bucket.signed[0].path, EXE);
  assert.match(w.bucket.signed[0].options.responseDisposition, /filename="ExileRR\.exe"/);
});

test('update-download: expired, banned, made-up and other-product keys are refused', async () => {
  w = world({ keyauth: keyauthState(), files: [EXE], seed: { catalog: withUpdate(), account_keys: { [EXPIRED]: linked('u1'), [BANNED]: linked('u1'), 'EXILE-FN-KEY-0000-0009': linked('u1', { productId: 'exile-fn' }) } } });
  for (const key of [EXPIRED, BANNED, 'EXILE-NOTREAL-0000-0000', 'EXILE-FN-KEY-0000-0009']) {
    const { status } = await ask(key);
    assert.equal(status, 403, key);
  }
  assert.equal((await ask('short')).status, 400);
  assert.equal((await ask(undefined)).status, 400);
  assert.equal(w.bucket.signed.length, 0);
});

test('update-download: a key on no account works only if KeyAuth vouches for it', async () => {
  w = world({ keyauth: keyauthState(), files: [EXE], seed: { catalog: withUpdate() } });
  assert.equal((await ask(UNUSED)).status, 200);
  assert.equal((await ask(EXPIRED)).status, 403);
  w.close();
  // KeyAuth not set up: an account's key still works, a loose key does not.
  w = world({ env: { KEYAUTH_SELLER_KEY: '' }, files: [EXE], seed: { catalog: withUpdate(), account_keys: { [ACTIVE]: linked('u1') } } });
  assert.equal((await ask(ACTIVE)).status, 200);
  assert.equal((await ask(UNUSED)).status, 403);
});

test('update-download: KeyAuth down, no update, missing file', async () => {
  const state = keyauthState();
  state.down = true;
  w = world({ keyauth: state, files: [EXE], seed: { catalog: withUpdate(), account_keys: { [ACTIVE]: linked('u1') } } });
  assert.equal((await ask(ACTIVE)).status, 502);
  w.close();
  w = world({ keyauth: keyauthState(), files: [EXE], seed: { account_keys: { [ACTIVE]: linked('u1') } } });
  assert.equal((await ask(ACTIVE)).status, 404);
  w.close();
  const errors = captureErrors();
  try {
    w = world({ keyauth: keyauthState(), files: [], seed: { catalog: withUpdate(), account_keys: { [ACTIVE]: linked('u1') } } });
    assert.equal((await ask(ACTIVE)).status, 404);
  } finally { errors.restore(); }
});

test('update-download: limited per key, so keys can not be guessed through it', async () => {
  w = world({ keyauth: keyauthState(), files: [EXE], seed: { catalog: withUpdate(), account_keys: { [ACTIVE]: linked('u1') } } });
  for (let i = 0; i < 20; i++) assert.equal((await ask(ACTIVE)).status, 200, `try ${i + 1}`);
  const { status, data } = await ask(ACTIVE);
  assert.equal(status, 429);
  assert.match(data.message, /Too many update requests for this key/);
});

test('the Downloads page lists the loader, and its button downloads the published update', async () => {
  const { default: me } = await import('../me.mjs');
  const { default: download } = await import('../download.mjs');
  w = world({ keyauth: keyauthState(), files: [EXE], seed: { catalog: withUpdate(), account_keys: { [ACTIVE]: linked('u1') } } });
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const { data } = await call(me, '/api/me', { token });
  assert.deepEqual(data.downloads, [{ productId: 'exile-rr', kind: 'loader', version: '1.1.0', fileName: 'ExileRR.exe', size: 1201664, updatedAt: '2026-12-08T10:00:00.000Z', allowed: true }]);
  const res = await call(download, '/api/download', { token, body: { productId: 'exile-rr', kind: 'loader' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.fileName, 'ExileRR.exe');
  assert.equal(w.bucket.signed.at(-1).path, EXE);
  // No zip uploaded: asking for the zip finds nothing.
  assert.equal((await call(download, '/api/download', { token, body: { productId: 'exile-rr' } })).status, 404);
  // Someone without a key sees the loader listed but can't download it.
  const other = w.auth.addUser({ uid: 'u2', email: 'u2@example.test' });
  assert.equal((await call(me, '/api/me', { token: other })).data.downloads[0].allowed, false);
  assert.equal((await call(download, '/api/download', { token: other, body: { productId: 'exile-rr', kind: 'loader' } })).status, 403);
});
