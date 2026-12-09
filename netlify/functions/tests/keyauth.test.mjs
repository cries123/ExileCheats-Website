import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createKeyAuth } from '../lib/keyauth.mjs';
import { world, captureErrors } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

const NOW = Date.parse('2026-12-07T12:00:00Z');
const secs = (ms) => Math.floor(ms / 1000);
const DAY = 86400000;
const client = () => createKeyAuth({ now: () => NOW });

test('a key KeyAuth has never seen does not exist', async () => {
  w = world();
  assert.deepEqual(await client().lookupKey('EXILE-NOT-THERE-0001'), { exists: false });
});

test('an unused key', async () => {
  w = world({ keyauth: { licenses: { 'EXILE-UNUSED-00001': { status: 'Not Used', duration: 7 * 86400 } } } });
  assert.deepEqual(await client().lookupKey('EXILE-UNUSED-00001'), {
    exists: true, state: 'unused', expiresAt: null, hwidBound: false, username: '', durationDays: 7
  });
});

test('a used key is active until its subscription ends; the user is named after the key', async () => {
  const key = 'EXILE-ACTIVE-00001';
  w = world({ keyauth: {
    licenses: { [key]: { status: 'Used', usedby: key, usedon: secs(NOW - DAY), duration: 30 * 86400 } },
    users: { [key]: { hwid: 'S-1-5-21-abc', subscriptions: [{ subscription: 'default', expiry: String(secs(NOW + 29 * DAY)) }] } }
  } });
  const info = await client().lookupKey(key);
  assert.equal(info.state, 'active');
  assert.equal(info.expiresAt, new Date(secs(NOW + 29 * DAY) * 1000).toISOString());
  assert.equal(info.hwidBound, true);
  assert.equal(info.username, key);
  assert.equal(info.durationDays, 30);
});

test('when usedby is empty or wrong, the key itself is tried as the username', async () => {
  const key = 'EXILE-ACTIVE-00002';
  w = world({ keyauth: {
    licenses: { [key]: { status: 'Used', usedby: 'renamed-user', usedon: secs(NOW - DAY) } },
    users: { [key]: { hwid: null, subscriptions: [{ subscription: 'default', expiry: secs(NOW + DAY) }] } }
  } });
  const info = await client().lookupKey(key);
  assert.equal(info.state, 'active');
  assert.equal(info.username, key);
  assert.equal(info.hwidBound, false);
});

test('a used key with no live subscription is expired, with the end worked out from first use', async () => {
  const key = 'EXILE-EXPIRED-0001';
  w = world({ keyauth: {
    licenses: { [key]: { status: 'Used', usedby: key, usedon: secs(NOW - 10 * DAY), duration: 7 * 86400 } },
    users: { [key]: { hwid: 'abc', subscriptions: [] } }
  } });
  const info = await client().lookupKey(key);
  assert.equal(info.state, 'expired');
  assert.equal(info.expiresAt, new Date(secs(NOW - 10 * DAY) * 1000 + 7 * DAY).toISOString());
  assert.equal(info.hwidBound, true);
});

test('a used key whose user was removed is expired', async () => {
  const key = 'EXILE-EXPIRED-0002';
  w = world({ keyauth: { licenses: { [key]: { status: 'Used', usedby: key, usedon: secs(NOW - 40 * DAY), duration: 86400 } } } });
  const info = await client().lookupKey(key);
  assert.equal(info.state, 'expired');
  assert.equal(info.hwidBound, false);
  assert.equal(info.username, '');
});

test('a banned license and a banned user are both banned', async () => {
  const a = 'EXILE-BANNED-00001';
  const b = 'EXILE-BANNED-00002';
  w = world({ keyauth: {
    licenses: { [a]: { status: 'Banned', usedby: a }, [b]: { status: 'Used', usedby: b } },
    users: { [b]: { hwid: 'abc', banned: 'cheating the cheat', subscriptions: [{ expiry: secs(NOW + DAY) }] } }
  } });
  assert.equal((await client().lookupKey(a)).state, 'banned');
  assert.equal((await client().lookupKey(b)).state, 'banned');
});

test('a license deleted from KeyAuth after use is still found through its user', async () => {
  const key = 'EXILE-DELETED-0001';
  w = world({ keyauth: { users: { [key]: { hwid: 'abc', subscriptions: [{ expiry: secs(NOW + 3 * DAY) }] } } } });
  const info = await client().lookupKey(key);
  assert.equal(info.exists, true);
  assert.equal(info.state, 'active');
  assert.equal(info.username, key);
});

test('odd field types do not break the mapping', async () => {
  const key = 'EXILE-WEIRD-000001';
  w = world({ keyauth: {
    licenses: { [key]: { status: 'Used', usedby: key, duration: 'forever' } },
    users: { [key]: { hwid: '', subscriptions: [null, 'x', { expiry: 'soon' }, { expiry: secs(NOW + DAY) }] } }
  } });
  const info = await client().lookupKey(key);
  assert.equal(info.state, 'active');
  assert.equal(info.hwidBound, false);
  assert.equal(info.durationDays, null);
});

test('answers are remembered for the life of one client only', async () => {
  const key = 'EXILE-UNUSED-00002';
  w = world({ keyauth: { licenses: { [key]: { status: 'Not Used' } } } });
  const one = client();
  await Promise.all([one.lookupKey(key), one.lookupKey(key), one.lookupKey(key)]);
  assert.equal(w.net.keyauth.calls.length, 1);
  await client().lookupKey(key);
  assert.equal(w.net.keyauth.calls.length, 2);
  assert.equal(w.net.keyauth.calls[0].sellerkey, 'test-seller-key-0123456789abcdef');
});

test('KeyAuth being unreachable is an upstream error, and the seller key is never logged', async () => {
  w = world({ keyauth: { down: true } });
  const logged = captureErrors();
  try {
    await assert.rejects(client().lookupKey('EXILE-ANY-KEY-00001'), { code: 'upstream' });
  } finally { logged.restore(); }
  assert.ok(logged.lines.length > 0);
  assert.ok(!logged.lines.join('\n').includes('test-seller-key'));
});

test('a refused seller key is an upstream error, not "key not found"', async () => {
  w = world();
  const original = globalThis.fetch;
  const logged = captureErrors();
  try {
    globalThis.fetch = async () => new Response('Invalid seller key length. Seller key is located in seller settings of dashboard.', { status: 404 });
    await assert.rejects(client().lookupKey('EXILE-ANY-KEY-00001'), { code: 'upstream' });
    globalThis.fetch = async () => Response.json({ success: false, message: 'No application with specified seller key found' });
    await assert.rejects(client().lookupKey('EXILE-ANY-KEY-00002'), { code: 'upstream' });
  } finally { globalThis.fetch = original; logged.restore(); }
});

test('without the seller key the client says not-configured', async () => {
  w = world({ env: { KEYAUTH_SELLER_KEY: null } });
  await assert.rejects(client().lookupKey('EXILE-ANY-KEY-00001'), { code: 'not-configured' });
  assert.equal(w.net.keyauth.calls.length, 0);
});

test('resetting a HWID clears it; KeyAuth refusing is an upstream error', async () => {
  const key = 'EXILE-ACTIVE-00003';
  w = world({ keyauth: { users: { [key]: { hwid: 'abc', subscriptions: [] } } } });
  const one = client();
  assert.equal(await one.resetHwid(key), true);
  assert.equal(w.net.keyauth.users[key].hwid, null);
  const logged = captureErrors();
  try { await assert.rejects(one.resetHwid(key), { code: 'upstream' }); } finally { logged.restore(); }
});
