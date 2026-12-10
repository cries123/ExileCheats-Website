import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import discordLink, { config as linkConfig } from '../discord-link.mjs';
import botLink, { config as botConfig } from '../bot-link.mjs';
import { newLinkCode, redeemLinkCode, readDiscord, LINK_CODE, LINK_CODE_MS } from '../lib/discord-link.mjs';
import { world, call } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });
const SECRET = 'bot-secret-for-tests-0123456789';
const D1 = '123456789012345678';

function setUp() {
  w = world({ env: { CHAT_BOT_SECRET: SECRET }, seed: { forum_users: { 'cust-a': { name: 'Alpha' }, 'cust-b': { name: 'Bravo' } } } });
  return {
    a: w.auth.addUser({ uid: 'cust-a', email: 'a@example.test' }),
    b: w.auth.addUser({ uid: 'cust-b', email: 'b@example.test' })
  };
}
const bot = (body, secret = SECRET) => call(botLink, '/api/bot-link', { body, headers: secret ? { 'x-chat-bot-secret': secret } : {} });

test('paths', () => {
  assert.equal(linkConfig.path, '/api/discord-link');
  assert.equal(botConfig.path, '/api/bot-link');
});

test('a customer gets an 8-character code that lasts 10 minutes', async () => {
  const { a } = setUp();
  const { status, data } = await call(discordLink, '/api/discord-link', { token: a, body: { action: 'code' } });
  assert.equal(status, 200);
  assert.match(data.code, LINK_CODE);
  assert.equal(data.code.length, 8);
  const left = Date.parse(data.expiresAt) - Date.now();
  assert.ok(left > LINK_CODE_MS - 5000 && left <= LINK_CODE_MS);
});

test('/link with the code links the account, once', async () => {
  const { a } = setUp();
  const { code } = (await call(discordLink, '/api/discord-link', { token: a, body: { action: 'code' } })).data;
  const first = await bot({ code: code.toLowerCase(), discordUserId: D1, discordName: 'alpha#1' });
  assert.equal(first.status, 200);
  assert.deepEqual({ linked: first.data.linked, name: first.data.name }, { linked: true, name: 'Alpha' });
  assert.equal((await readDiscord(w.db, 'cust-a')).name, 'alpha#1');
  const again = await bot({ code, discordUserId: D1, discordName: 'alpha#1' });
  assert.equal(again.data.refused, 'expired', 'a code works once');
});

test('an old code, a wrong code, and a replaced code are all refused', async () => {
  setUp();
  const old = await newLinkCode(w.db, 'cust-a', Date.now() - LINK_CODE_MS - 1000);
  assert.deepEqual(await redeemLinkCode(w.db, { code: old.code, discordUserId: D1, discordName: 'x' }), { refused: 'expired' });
  assert.deepEqual(await redeemLinkCode(w.db, { code: 'ZZZZZZZZ', discordUserId: D1, discordName: 'x' }), { refused: 'expired' });
  const first = await newLinkCode(w.db, 'cust-a');
  await newLinkCode(w.db, 'cust-a');
  assert.deepEqual(await redeemLinkCode(w.db, { code: first.code, discordUserId: D1, discordName: 'x' }), { refused: 'expired' }, 'a new code replaces the old one');
});

test('one Discord account is linked to one site account: linking again moves it', async () => {
  setUp();
  const ca = await newLinkCode(w.db, 'cust-a');
  await redeemLinkCode(w.db, { code: ca.code, discordUserId: D1, discordName: 'same' });
  const cb = await newLinkCode(w.db, 'cust-b');
  await redeemLinkCode(w.db, { code: cb.code, discordUserId: D1, discordName: 'same' });
  assert.equal(await readDiscord(w.db, 'cust-a'), null);
  assert.equal((await readDiscord(w.db, 'cust-b')).id, D1);
});

test('unlink removes the link', async () => {
  const { a } = setUp();
  const { code } = await newLinkCode(w.db, 'cust-a');
  await redeemLinkCode(w.db, { code, discordUserId: D1, discordName: 'alpha' });
  const res = await call(discordLink, '/api/discord-link', { token: a, body: { action: 'unlink' } });
  assert.deepEqual(res.data.unlinked, true);
  assert.equal(await readDiscord(w.db, 'cust-a'), null);
});

test('the bot endpoint needs the bot secret', async () => {
  setUp();
  assert.equal((await bot({ code: 'AAAAAAAA', discordUserId: D1, discordName: 'x' }, 'wrong-secret')).status, 401);
});

test('at most 5 codes an hour per account', async () => {
  const { a } = setUp();
  for (let i = 0; i < 5; i++) assert.equal((await call(discordLink, '/api/discord-link', { token: a, body: { action: 'code' } })).status, 200);
  const sixth = await call(discordLink, '/api/discord-link', { token: a, body: { action: 'code' } });
  assert.equal(sixth.status, 429);
});
