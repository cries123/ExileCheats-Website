import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handler, ApiError, MAX_BODY_BYTES } from '../lib/http.mjs';
import { parseServiceAccount, setServicesForTests, firebaseConfigured } from '../lib/admin.mjs';
import { world, call, captureErrors, ADMIN } from '../lib/testing/fakes.mjs';

let w;
beforeEach(() => { w = world(); });
afterEach(() => { if (w) w.close(); w = null; });

const echo = (auth) => handler(async ({ body, user }) => ({ uid: user ? user.uid : null, got: body }), { auth });

test('only POST is accepted', async () => {
  const { status, data } = await call(echo('none'), '/api/x', { method: 'GET' });
  assert.equal(status, 405);
  assert.deepEqual(data, { ok: false, code: 'invalid', message: 'This address only accepts POST requests.' });
});

test('a missing token is unauthenticated', async () => {
  const { status, data } = await call(echo('user'), '/api/x');
  assert.equal(status, 401);
  assert.equal(data.ok, false);
  assert.equal(data.code, 'unauthenticated');
});

test('a token Firebase rejects is unauthenticated', async () => {
  const { status, data } = await call(echo('user'), '/api/x', { token: 'made-up' });
  assert.equal(status, 401);
  assert.equal(data.code, 'unauthenticated');
});

test('a signed-in caller gets through and the payload is merged into { ok: true }', async () => {
  const token = w.auth.addUser({ uid: 'u1', email: 'u1@example.test' });
  const { status, data, response } = await call(echo('user'), '/api/x', { token, body: { a: 1 } });
  assert.equal(status, 200);
  assert.deepEqual(data, { ok: true, uid: 'u1', got: { a: 1 } });
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('an unverified email is refused on a verified route, allowed on a signed-in route', async () => {
  const token = w.auth.addUser({ uid: 'u2', email: 'u2@example.test', emailVerified: false });
  const refused = await call(echo('verified'), '/api/x', { token });
  assert.equal(refused.status, 403);
  assert.equal(refused.data.code, 'unverified');
  const allowed = await call(echo('user'), '/api/x', { token });
  assert.equal(allowed.status, 200);
});

test('someone who confirmed a moment ago gets through on an older token', async () => {
  const token = w.auth.addUser({ uid: 'u3', email: 'u3@example.test', emailVerified: true, tokenVerified: false });
  const { status } = await call(echo('verified'), '/api/x', { token });
  assert.equal(status, 200);
});

test('the admin counts as verified', async () => {
  const token = w.auth.addUser({ uid: ADMIN, email: 'owner@example.test', emailVerified: false });
  const { status } = await call(echo('verified'), '/api/x', { token });
  assert.equal(status, 200);
});

test('a non-admin is forbidden on an admin route, even when verified', async () => {
  const token = w.auth.addUser({ uid: 'u4', email: 'u4@example.test' });
  const { status, data } = await call(echo('admin'), '/api/x', { token });
  assert.equal(status, 403);
  assert.equal(data.code, 'forbidden');
  const adminToken = w.auth.addUser({ uid: ADMIN, email: 'owner@example.test' });
  assert.equal((await call(echo('admin'), '/api/x', { token: adminToken })).status, 200);
});

test('without the service account the answer is 503 not-configured', async () => {
  setServicesForTests(null);
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  const { status, data } = await call(echo('user'), '/api/x', { token: 'anything' });
  assert.equal(status, 503);
  assert.equal(data.code, 'not-configured');
});

test('an unreadable service account is also not-configured', async () => {
  setServicesForTests(null);
  process.env.FIREBASE_SERVICE_ACCOUNT = 'this is not json';
  const logged = captureErrors();
  try {
    const { status, data } = await call(echo('user'), '/api/x', { token: 'anything' });
    assert.equal(status, 503);
    assert.equal(data.code, 'not-configured');
  } finally { logged.restore(); }
});

test('the service account is also read from FIREBASE_SERVICE_ACCOUNT_KEY', async () => {
  setServicesForTests(null);
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  process.env.FIREBASE_SERVICE_ACCOUNT_KEY = 'this is not json';
  const logged = captureErrors();
  try {
    assert.equal(firebaseConfigured(), true);
    const { status } = await call(echo('user'), '/api/x', { token: 'anything' });
    assert.equal(status, 503);
    assert.ok(logged.lines.some(l => l.includes('service account is set but')), 'the _KEY value was read');
  } finally { logged.restore(); delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY; }
});

test('bodies over the limit, bad JSON and non-object JSON are invalid', async () => {
  const big = await call(echo('none'), '/api/x', { rawBody: JSON.stringify({ pad: 'x'.repeat(MAX_BODY_BYTES) }) });
  assert.equal(big.status, 413);
  assert.equal(big.data.code, 'invalid');
  const bad = await call(echo('none'), '/api/x', { rawBody: '{nope' });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.code, 'invalid');
  const list = await call(echo('none'), '/api/x', { rawBody: '[1,2]' });
  assert.equal(list.status, 400);
  const empty = await call(echo('none'), '/api/x', { rawBody: '' });
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data.got, {});
});

test('an ApiError keeps its code, message and status', async () => {
  const endpoint = handler(async () => { throw new ApiError('out-of-stock', 'None left.'); }, { auth: 'none' });
  const { status, data } = await call(endpoint, '/api/x');
  assert.equal(status, 409);
  assert.deepEqual(data, { ok: false, code: 'out-of-stock', message: 'None left.' });
});

test('an unexpected error is logged, and nothing about it reaches the caller', async () => {
  const endpoint = handler(async () => { throw new Error('database password is hunter2'); }, { auth: 'none' });
  const logged = captureErrors();
  try {
    const { status, data, response } = await call(endpoint, '/api/x');
    assert.equal(status, 500);
    assert.equal(data.ok, false);
    assert.equal(data.code, 'internal');
    assert.ok(!JSON.stringify(data).includes('hunter2'));
    assert.ok(!JSON.stringify(data).includes('at '));
    assert.ok(logged.lines.some(line => line.includes('hunter2')));
    assert.match(response.headers.get('content-type'), /application\/json/);
  } finally { logged.restore(); }
});

test('the service account is read as raw JSON or base64', () => {
  const account = { project_id: 'p', client_email: 'x@p.example.test', private_key: 'line1\\nline2' };
  const raw = JSON.stringify(account);
  assert.equal(parseServiceAccount(raw).project_id, 'p');
  assert.equal(parseServiceAccount(Buffer.from(raw).toString('base64')).client_email, 'x@p.example.test');
  assert.equal(parseServiceAccount(raw).private_key, 'line1\nline2');
  assert.equal(parseServiceAccount('nonsense'), null);
  assert.equal(parseServiceAccount('{"project_id":"p"}'), null);
  assert.equal(parseServiceAccount(''), null);
});
