import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import community, { config, inviteCode, LATEST, DEFAULT_INVITE } from '../community.mjs';
import discordInvite, { config as discordConfig } from '../discord-invite.mjs';
import { world, call, post, captureErrors } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });
const DAY = 86400000;
const get = (path) => call(community, path, { method: 'GET' });

const review = (stars, daysAgo, extra = {}) => ({
  orderId: 'X', guildId: '123456789012345678', uid: 'u-secret', productId: 'exile-rr', productName: 'Exile RR',
  stars, text: `Review with ${stars} stars`, discordUserId: '223456789012345678', discordName: 'nova',
  messageId: null, code: 'REVIEW-SECRET', createdAt: new Date(Date.now() - daysAgo * DAY), removedAt: null, removedBy: null, ...extra
});

test('paths', () => {
  assert.equal(config.path, '/api/community');
  assert.equal(discordConfig.path, '/discord');
});

test('inviteCode reads every way an invite is written, and nothing else', () => {
  assert.equal(inviteCode('https://discord.gg/exile'), 'exile');
  assert.equal(inviteCode('discord.gg/Ab-12/'), 'Ab-12');
  assert.equal(inviteCode('https://discord.com/invite/exile'), 'exile');
  assert.equal(inviteCode('exile'), 'exile');
  assert.equal(inviteCode(''), '');
  assert.equal(inviteCode('https://evil.example/invite/x'), '');
  assert.equal(inviteCode('a/../b'), '');
});

test('reviews: removed ones left out, newest first, only public fields', async () => {
  w = world({ seed: { reviews: {
    A1: review(5, 3), A2: review(4, 1), A3: review(1, 2, { removedAt: new Date() }), A4: review(3, 5),
    ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['B' + i, review(5, 10 + i)]))
  } } });
  const { status, data, response } = await get('/api/community');
  assert.equal(status, 200);
  assert.equal(data.reviews.count, 11);
  assert.deepEqual(data.reviews.perStar, [0, 0, 1, 1, 9]);
  assert.equal(data.reviews.average, Math.round(((5 + 4 + 3 + 40) / 11) * 100) / 100);
  assert.equal(data.reviews.latest.length, LATEST);
  assert.deepEqual(data.reviews.latest.slice(0, 3).map(r => r.stars), [4, 5, 3]);
  assert.deepEqual(Object.keys(data.reviews.latest[0]).sort(), ['createdAt', 'name', 'product', 'stars', 'text']);
  const text = JSON.stringify(data);
  for (const secret of ['u-secret', 'REVIEW-SECRET', '223456789012345678']) assert.ok(!text.includes(secret));
  assert.equal(data.discord, null, 'the default invite is unknown to the fake Discord');
  assert.match(response.headers.get('cache-control'), /max-age/);
});

test('discord: live counts from the invite', async () => {
  w = world({ env: { DISCORD_INVITE: 'https://discord.gg/exile' }, discord: { invites: { exile: { members: 1930, online: 214 } } } });
  const { data } = await get('/api/community');
  assert.deepEqual(data.discord, { url: 'https://discord.gg/exile', members: 1930, online: 214 });
  assert.deepEqual(data.reviews, { count: 0, average: 0, perStar: [0, 0, 0, 0, 0], latest: [] });
});

test('discord: a dead invite or Discord being down gives null, never made-up numbers', async () => {
  const errors = captureErrors();
  try {
    w = world({ env: { DISCORD_INVITE: 'gone' }, discord: { invites: {} } });
    assert.equal((await get('/api/community')).data.discord, null);
    w.close();
    w = world({ env: { DISCORD_INVITE: 'exile' }, discord: { fail: true } });
    const { status, data } = await get('/api/community');
    assert.equal(status, 200);
    assert.equal(data.discord, null);
  } finally { errors.restore(); }
});

test('only GET', async () => {
  w = world();
  const { status } = await call(community, '/api/community', { body: {} });
  assert.equal(status, 405);
});

test('the built-in invite is used when DISCORD_INVITE is not set', async () => {
  const code = inviteCode(DEFAULT_INVITE);
  assert.ok(code, 'DEFAULT_INVITE is a valid invite');
  w = world({ discord: { invites: { [code]: { members: 50, online: 7 } } } });
  const { data } = await get('/api/community');
  assert.deepEqual(data.discord, { url: `https://discord.gg/${code}`, members: 50, online: 7 });
  const res = await discordInvite(post('/discord', { method: 'GET' }));
  assert.equal(res.headers.get('location'), `https://discord.gg/${code}`);
});

test('/discord redirects to the invite, or to the forum if the setting is unusable', async () => {
  w = world({ env: { DISCORD_INVITE: 'discord.com/invite/exile' } });
  let res = await discordInvite(post('/discord', { method: 'GET' }));
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), 'https://discord.gg/exile');
  w.close();
  w = world({ env: { DISCORD_INVITE: 'https://evil.example/x' } });
  res = await discordInvite(post('/discord', { method: 'GET' }));
  assert.equal(res.headers.get('location'), '/forum.html');
});
