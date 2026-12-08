import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration, formatDuration, MINUTE, HOUR, DAY } from './lib/duration.mjs';
import { panelMessage, reviewCard, starLines, reviewModal, starPicker, stars } from './lib/reviews.mjs';
import { refusal, lockPlan, lockedEdit, restoreEdit, messageIdFrom } from './lib/mod.mjs';
import { helpMessage } from './lib/help.mjs';
import { callSite, unwrap } from './lib/site.mjs';
import { COMMANDS } from './commands.mjs';

test('durations', () => {
  assert.equal(parseDuration('10m'), 10 * MINUTE);
  assert.equal(parseDuration('2h'), 2 * HOUR);
  assert.equal(parseDuration('1d12h'), DAY + 12 * HOUR);
  assert.equal(parseDuration(' 3D '), 3 * DAY);
  assert.equal(parseDuration('28d'), 28 * DAY);
  for (const bad of ['29d', '0m', '30s', 'forever', '', '10', 'm', '-5m', '1.5h']) assert.equal(parseDuration(bad), null, bad);
  assert.equal(formatDuration(90 * MINUTE), '1 hour 30 minutes');
  assert.equal(formatDuration(DAY), '1 day');
});

test('the panel shows real numbers, the disclosure and the button', () => {
  const empty = panelMessage({ count: 0, average: 0, perStar: [0, 0, 0, 0, 0] }, 10);
  assert.match(empty.embeds[0].description, /No reviews yet/);
  assert.match(empty.embeds[0].description, /good or bad, gets \*\*10% off\*\*/);
  assert.equal(empty.components[0].components[0].custom_id, 'review:start');

  const full = panelMessage({ count: 5248, average: 4.89, perStar: [63, 21, 75, 128, 4961] }, 15);
  assert.match(full.embeds[0].description, /\*\*4\.89 \/ 5\*\* from 5,248 reviews/);
  assert.match(full.embeds[0].description, /15% off/);
  const lines = starLines([63, 21, 75, 128, 4961], 5248);
  assert.equal(lines[0], '5 ★ █████████░  4,961   94.5%');
  assert.equal(lines[4], '1 ★ ░░░░░░░░░░     63    1.2%');
  assert.equal(panelMessage({ count: 1, average: 5, perStar: [0, 0, 0, 0, 1] }, 10).embeds[0].description.includes('from 1 review\n'), true);
});

test('a review card names the product and says verified, without pinging', () => {
  const card = reviewCard({ stars: 4, productName: 'Exile RR', text: 'Good.\nFast support.' }, '600000000000000006', new Date('2026-12-08T10:00:00Z'));
  const d = card.embeds[0].description;
  assert.match(d, /<@600000000000000006>/);
  assert.match(d, /\*\*★★★★☆\*\*/);
  assert.match(d, /\*\*Exile RR\*\* · Verified purchase/);
  assert.match(d, /> Good\.\n> Fast support\./);
  assert.deepEqual(card.allowedMentions, { parse: [] });
  assert.equal(card.embeds[0].timestamp, '2026-12-08T10:00:00.000Z');
  assert.equal(stars(1), '★☆☆☆☆');
});

test('the review form and star picker', () => {
  assert.deepEqual(starPicker().components[0].components.map(b => b.custom_id), [1, 2, 3, 4, 5].map(n => `review:stars:${n}`));
  assert.equal(starPicker().flags, 64);
  const modal = reviewModal(3);
  assert.equal(modal.custom_id, 'review:modal:3');
  const [order, text] = modal.components.map(r => r.components[0]);
  assert.equal(order.custom_id, 'order');
  assert.equal(text.min_length, 10);
  assert.equal(text.max_length, 500);
});

test('who can be moderated', () => {
  const base = { callerId: 'mod', targetId: 'user', ownerId: 'owner', botId: 'bot', callerTop: 10, targetTop: 2, botTop: 20 };
  assert.equal(refusal(base), null);
  assert.match(refusal({ ...base, targetId: 'owner' }), /owner/);
  assert.match(refusal({ ...base, targetId: 'bot' }), /myself/);
  assert.match(refusal({ ...base, targetId: 'mod' }), /yourself/);
  assert.match(refusal({ ...base, targetTop: 10 }), /above yours/);
  assert.match(refusal({ ...base, callerTop: 30, targetTop: 25 }), /above mine/);
  assert.equal(refusal({ ...base, callerId: 'owner', callerTop: 1, targetTop: 5 }), null, 'the owner outranks everyone');
});

test('a lock denies @everyone and roles that allow sending, but not staff or the bot', () => {
  const SEND = 1n << 11n;
  const THREADS = 1n << 38n;
  const plan = lockPlan({
    everyoneId: 'g',
    overwrites: [
      { id: 'g', type: 0, allow: 0n, deny: THREADS },
      { id: 'verified', type: 0, allow: SEND, deny: 0n },
      { id: 'mods', type: 0, allow: SEND, deny: 0n },
      { id: 'botrole', type: 0, allow: SEND, deny: 0n },
      { id: 'muted', type: 0, allow: 0n, deny: SEND },
      { id: 'someone', type: 1, allow: SEND, deny: 0n }
    ],
    rolePermissions: new Map([['mods', 1n << 13n], ['verified', 0n]]),
    keep: new Set(['botrole'])
  });
  assert.deepEqual(Object.keys(plan).sort(), ['g', 'verified']);
  assert.deepEqual(plan.g, { send: 'neutral', threads: 'deny', publicThreads: 'neutral', privateThreads: 'neutral' });
  assert.deepEqual(plan.verified, { send: 'allow', threads: 'neutral', publicThreads: 'neutral', privateThreads: 'neutral' });
  assert.deepEqual(lockedEdit(), { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false });
  assert.deepEqual(restoreEdit(plan.g), { SendMessages: null, SendMessagesInThreads: false, CreatePublicThreads: null, CreatePrivateThreads: null });
  assert.equal(restoreEdit(plan.verified).SendMessages, true);
});

test('message links', () => {
  assert.equal(messageIdFrom('https://discord.com/channels/500000000000000005/510000000000000005/700000000000000007'), '700000000000000007');
  assert.equal(messageIdFrom('700000000000000007'), '700000000000000007');
  assert.equal(messageIdFrom('nope'), null);
});

test('help shows staff commands only to those who can use them', () => {
  const member = helpMessage({ perms: new Set(), percent: 10, reviewChannelId: '510000000000000005' });
  const names = member.embeds[0].fields.map(f => f.name);
  assert.deepEqual(names, ['Leave a review', 'Need help with an order?']);
  assert.match(member.embeds[0].fields[0].value, /<#510000000000000005>/);
  assert.match(member.embeds[0].fields[0].value, /\/feedback/);
  assert.match(member.embeds[0].fields[0].value, /good or bad, gets you a \*\*10% off\*\*/);
  assert.equal(member.flags, 64);

  const mod = helpMessage({ perms: new Set(['ModerateMembers']), percent: 10 });
  const staff = mod.embeds[0].fields.find(f => f.name === 'Staff commands').value;
  assert.match(staff, /\/mute/);
  assert.doesNotMatch(staff, /\/kick|\/setup/);
  const admin = helpMessage({ perms: new Set(['Administrator']), percent: 10 }).embeds[0].fields.at(-1).value;
  for (const c of ['/mute', '/kick', '/lock', '/review remove', '/setup']) assert.ok(admin.includes(c), c);
});

test('commands: names, permissions and option limits Discord accepts', () => {
  const names = COMMANDS.map(c => c.name);
  assert.deepEqual(names, ['help', 'feedback', 'mute', 'unmute', 'kick', 'lock', 'unlock', 'review', 'setup']);
  for (const c of COMMANDS) {
    assert.match(c.name, /^[a-z-]{1,32}$/);
    assert.ok(c.description.length <= 100, c.name);
    for (const o of c.options || []) {
      assert.ok(o.description.length <= 100, `${c.name} ${o.name}`);
      for (const s of o.options || []) assert.ok(s.description.length <= 100, `${c.name} ${o.name} ${s.name}`);
    }
  }
  assert.equal(COMMANDS.find(c => c.name === 'help').default_member_permissions, undefined);
  assert.equal(COMMANDS.find(c => c.name === 'kick').default_member_permissions, '2');
  assert.equal(COMMANDS.find(c => c.name === 'setup').default_member_permissions, '32');
});

test('callSite: no retry when asked, and unwrap', async () => {
  let calls = 0;
  const down = async () => { calls++; throw new TypeError('fetch failed'); };
  assert.equal(await callSite('/api/bot-review', {}, { siteUrl: 'https://example.test', secret: 'x', retries: 1, fetchImpl: down, wait: async () => {} }), null);
  assert.equal(calls, 1);
  assert.throws(() => unwrap(null), /couldn't be reached/);
  assert.throws(() => unwrap({ ok: false, code: 'rate-limited', message: 'Too many tries.' }), (e) => e.code === 'rate-limited' && e.message === 'Too many tries.');
  assert.deepEqual(unwrap({ ok: true, x: 1 }), { ok: true, x: 1 });
});
