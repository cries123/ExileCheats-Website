import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import review, { config as reviewConfig } from '../bot-review.mjs';
import settings, { config as settingsConfig } from '../bot-settings.mjs';
import botStatus, { config as statusConfig } from '../bot-status.mjs';
import { world, call } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

const SECRET = 'test-bot-secret-0123456789';
const GUILD = '500000000000000005';
const MEMBER = '600000000000000006';
const ORDER = 'EX-AB23CD45';
const FREE = 'EX-FREE2345';
const PENDING = 'EX-PEND2345';

function setUp({ env = { CHAT_BOT_SECRET: SECRET }, seed = {} } = {}) {
  w = world({
    env,
    seed: {
      orders: {
        [ORDER]: { uid: 'cust-1', productId: 'exile-rr', planId: '30d', price: 29.99, status: 'delivered' },
        [FREE]: { uid: 'cust-1', productId: 'exile-rr', planId: '30d', price: 0, status: 'delivered' },
        [PENDING]: { uid: 'cust-1', productId: 'exile-rr', planId: '30d', price: 29.99, status: 'pending' }
      },
      ...seed
    }
  });
}
const post = (fn, path, body, secret = SECRET) =>
  call(fn, path, { body, headers: secret === null ? {} : { 'x-chat-bot-secret': secret } });
const submit = (extra = {}) => post(review, '/api/bot-review', {
  action: 'submit', guildId: GUILD, discordUserId: MEMBER, discordName: 'Raven',
  orderId: ORDER.toLowerCase(), stars: 5, text: 'Works great and support was quick.', ...extra
});
const codes = () => [...w.db._collection('discount_codes').keys()].filter(c => c.startsWith('REVIEW-'));

test('paths', () => {
  assert.equal(reviewConfig.path, '/api/bot-review');
  assert.equal(settingsConfig.path, '/api/bot-settings');
});

test('only the bot, with the right secret, gets in', async () => {
  setUp({ env: { CHAT_BOT_SECRET: null } });
  assert.equal((await submit()).status, 503);
  w.close();
  setUp();
  assert.equal((await post(review, '/api/bot-review', { action: 'stats', guildId: GUILD }, 'wrong')).status, 401);
  assert.equal((await post(settings, '/api/bot-settings', { action: 'get', guildId: GUILD }, null)).status, 401);
});

test('a paid, delivered order earns one review and one single-use code', async () => {
  setUp();
  const { status, data } = await submit();
  assert.equal(status, 200);
  assert.deepEqual(data.review, { orderId: ORDER, productName: 'Exile RR', stars: 5, text: 'Works great and support was quick.' });
  assert.match(data.code, /^REVIEW-[2-9A-HJKMNP-Z]{6}$/);
  assert.equal(data.percent, 10);
  assert.deepEqual(data.stats, { count: 1, average: 5, perStar: [0, 0, 0, 0, 1] });
  const code = w.db._read(`discount_codes/${data.code}`);
  assert.equal(code.percent, 10);
  assert.equal(code.maxUses, 1);
  assert.equal(code.active, true);
  assert.equal(w.db._read(`reviews/${ORDER}`).uid, 'cust-1');

  const again = await submit({ stars: 1 });
  assert.deepEqual(again.data, { ok: true, refused: 'already-reviewed' });
  assert.equal(codes().length, 1);
});

test('low ratings earn the code too', async () => {
  setUp();
  const { data } = await submit({ stars: 1, text: 'Did not work for me at all.' });
  assert.ok(data.code);
  assert.deepEqual(data.stats.perStar, [1, 0, 0, 0, 0]);
});

test('free, pending and unknown orders all get the same refusal', async () => {
  setUp();
  for (const orderId of [FREE, PENDING, 'EX-ZZZZ2345', 'not an order']) {
    const { data } = await submit({ orderId });
    assert.equal(data.refused, 'not-found', orderId);
  }
  assert.equal(codes().length, 0);
});

test('stars and text are checked', async () => {
  setUp();
  assert.equal((await submit({ stars: 0 })).status, 400);
  assert.equal((await submit({ stars: 4.5 })).status, 400);
  assert.equal((await submit({ text: 'short' })).status, 400);
  assert.equal((await submit({ text: 'x'.repeat(501) })).status, 400);
});

test('five tries an hour per member', async () => {
  setUp();
  for (let i = 0; i < 5; i++) await submit({ orderId: 'EX-ZZZZ2345' });
  assert.equal((await submit()).status, 429);
});

test('the discount follows /setup', async () => {
  setUp();
  await post(settings, '/api/bot-settings', { action: 'save', guildId: GUILD, changes: { discountPercent: 15 } });
  const { data } = await submit();
  assert.equal(data.percent, 15);
  assert.equal(w.db._read(`discount_codes/${data.code}`).percent, 15);
});

test('attach, then remove by message or order: the order stays reviewed', async () => {
  setUp();
  await submit();
  assert.deepEqual((await post(review, '/api/bot-review', { action: 'attach', orderId: ORDER, messageId: '700000000000000007' })).data, { ok: true, attached: true });
  const removed = await post(review, '/api/bot-review', { action: 'remove', guildId: GUILD, messageId: '700000000000000007', by: 'Mod' });
  assert.equal(removed.data.removed, true);
  assert.equal(removed.data.messageId, '700000000000000007');
  assert.deepEqual(removed.data.stats, { count: 0, average: 0, perStar: [0, 0, 0, 0, 0] });
  const left = w.db._read(`reviews/${ORDER}`);
  assert.equal(left.text, null);
  assert.equal(left.discordUserId, null);
  assert.ok(left.removedAt);
  assert.equal((await submit()).data.refused, 'already-reviewed');
  assert.equal((await post(review, '/api/bot-review', { action: 'remove', guildId: GUILD, orderId: ORDER })).data.removed, false);
});

test('settings: defaults, validated saves, clearing', async () => {
  setUp();
  const get = async () => (await post(settings, '/api/bot-settings', { action: 'get', guildId: GUILD })).data;
  assert.deepEqual((await get()).settings, {
    reviewChannelId: null, panelMessageId: null, discountPercent: 10, autoRoleId: null, logChannelId: null, defaultLockMinutes: 60,
    statusChannelId: null, statusMessageId: null, statusWatchChannelId: null, deployWebhookId: null, toolWebhookId: null
  });
  const save = (changes) => post(settings, '/api/bot-settings', { action: 'save', guildId: GUILD, changes });
  assert.equal((await save({ autoRoleId: '800000000000000008', defaultLockMinutes: 30 })).status, 200);
  assert.equal((await get()).settings.autoRoleId, '800000000000000008');
  assert.equal((await save({ autoRoleId: null })).status, 200);
  assert.equal((await get()).settings.autoRoleId, null);
  assert.equal((await get()).settings.defaultLockMinutes, 30);
  for (const bad of [{ discountPercent: 0 }, { discountPercent: 91 }, { defaultLockMinutes: 0 }, { defaultLockMinutes: 40321 }, { logChannelId: 'abc' }, {}]) {
    assert.equal((await save(bad)).status, 400, JSON.stringify(bad));
  }
});

test('locks are saved, listed and removed', async () => {
  setUp();
  const until = new Date(Date.now() + 3600000).toISOString();
  const lock = await post(settings, '/api/bot-settings', {
    action: 'lock', guildId: GUILD, channelId: '900000000000000009', until, reason: 'Raid', by: 'Mod',
    previous: { [GUILD]: { send: 'neutral', threads: 'allow', publicThreads: 'bogus', privateThreads: 'deny' } }
  });
  assert.equal(lock.status, 200);
  const { data } = await post(settings, '/api/bot-settings', { action: 'get', guildId: GUILD });
  assert.equal(data.locks.length, 1);
  assert.equal(data.locks[0].until, until);
  assert.deepEqual(data.locks[0].previous[GUILD], { send: 'neutral', threads: 'allow', publicThreads: 'neutral', privateThreads: 'deny' });
  await post(settings, '/api/bot-settings', { action: 'unlock', guildId: GUILD, channelId: '900000000000000009' });
  assert.equal((await post(settings, '/api/bot-settings', { action: 'get', guildId: GUILD })).data.locks.length, 0);
});

test('status: the bot reads and changes the one shared status', async () => {
  setUp({ seed: { site: { status: { cheatStatus: 'undetected', undetectedSince: '2026-11-14T00:00:00.000Z', daysUndetected: 24, gameVersion: 'v1.2', updatedAt: '2026-11-14T00:00:00.000Z' } } } });
  assert.equal(statusConfig.path, '/api/bot-status');
  assert.equal((await post(botStatus, '/api/bot-status', { action: 'get' }, null)).status, 401);
  assert.equal((await post(botStatus, '/api/bot-status', { action: 'get' }, 'wrong')).status, 401);

  const got = (await post(botStatus, '/api/bot-status', { action: 'get' })).data;
  assert.deepEqual(got.status, { cheatStatus: 'undetected', gameVersion: 'v1.2', since: '2026-11-14T00:00:00.000Z', updatedAt: '2026-11-14T00:00:00.000Z', changedBy: '' });
  assert.deepEqual(got.products.map(p => [p.id, p.game, p.released, p.stage]), [
    ['exile-rr', 'ROB RUN', true, ''], ['exile-fn', 'Fortnite', false, 'In development'], ['exile-apex', 'Apex Legends', false, 'Planned']
  ]);

  const set = (body) => post(botStatus, '/api/bot-status', { action: 'set', ...body });
  // Game Updated: undetected → updating
  let r = (await set({ cheatStatus: 'updating', from: 'undetected', by: 'Discord: Game Updated' })).data;
  assert.equal(r.changed, true);
  assert.equal(r.status.cheatStatus, 'updating');
  assert.equal(r.status.changedBy, 'Discord: Game Updated');
  const saved = w.db._read('site/status');
  assert.equal(saved.cheatStatus, 'updating');
  assert.equal(saved.undetectedSince, null);
  assert.equal(saved.gameVersion, 'v1.2');
  assert.equal(r.status.since, saved.statusSince);
  // A second tool reporting the same update changes nothing.
  assert.equal((await set({ cheatStatus: 'updating', from: 'undetected' })).data.changed, false);
  // Update Live: updating → undetected, counting from now.
  r = (await set({ cheatStatus: 'undetected', from: 'updating', by: 'Discord: Update Live' })).data;
  assert.equal(r.changed, true);
  assert.equal(w.db._read('site/status').undetectedSince, r.status.since);
  assert.ok(Date.now() - Date.parse(r.status.since) < 5000);
  // A webhook never overrides Detected, which staff set by hand.
  w.db._write('site/status', { ...w.db._read('site/status'), cheatStatus: 'detected' });
  assert.equal((await set({ cheatStatus: 'updating', from: 'undetected' })).data.changed, false);
  assert.equal((await set({ cheatStatus: 'undetected', from: 'updating' })).data.changed, false);
  assert.equal(w.db._read('site/status').cheatStatus, 'detected');

  for (const bad of [{ cheatStatus: 'broken' }, { cheatStatus: 'updating', from: 'nope' }]) assert.equal((await set(bad)).status, 400);
  assert.equal((await post(botStatus, '/api/bot-status', { action: 'nope' })).status, 400);
});

test('status settings: board, watched channel and webhook IDs are saved', async () => {
  setUp();
  const save = (changes) => post(settings, '/api/bot-settings', { action: 'save', guildId: GUILD, changes });
  const ids = { statusChannelId: '900000000000000001', statusWatchChannelId: '900000000000000002', deployWebhookId: '900000000000000003', toolWebhookId: '900000000000000004', statusMessageId: '900000000000000005' };
  const { data } = await save(ids);
  for (const [k, v] of Object.entries(ids)) assert.equal(data.settings[k], v);
  assert.equal((await save({ deployWebhookId: 'https://discord.com/api/webhooks/1/x' })).status, 400);
});
