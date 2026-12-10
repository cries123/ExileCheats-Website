import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import me from '../me.mjs';
import staffAccount from '../staff-account.mjs';
import staffNote, { config as noteConfig } from '../staff-note.mjs';
import { eraseAccount } from '../lib/accounts.mjs';
import { newLinkCode, redeemLinkCode } from '../lib/discord-link.mjs';
import { NOTE_MAX } from '../lib/profile.mjs';
import { world, call } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });
const D1 = '123456789012345678';
const review = (stars, extra = {}) => ({ uid: 'cust-1', guildId: '999999999999999999', stars, text: `Review ${stars}`, productName: 'Exile RR', discordUserId: D1, discordName: 'alpha', code: 'REVIEW-SECRET', createdAt: new Date(), removedAt: null, messageId: null, ...extra });

async function setUp(staffPerms = ['customers.view']) {
  w = world({ seed: {
    forum_users: { 'cust-1': { name: 'Alpha', nameLower: 'alpha' } },
    reviews: { 'EX-AAAAAAA1': review(5), 'EX-AAAAAAA2': review(4), 'EX-AAAAAAA3': review(1, { removedAt: new Date() }) },
    staff_members: { 'staff-1': { email: 'staff@example.test', roleId: 'x', grant: [], revoke: [], permissions: staffPerms } }
  } });
  const customer = w.auth.addUser({ uid: 'cust-1', email: 'alpha@example.test' });
  const staff = w.auth.addUser({ uid: 'staff-1', email: 'staff@example.test' });
  const { code } = await newLinkCode(w.db, 'cust-1');
  await redeemLinkCode(w.db, { code, discordUserId: D1, discordName: 'alpha#0001' });
  return { customer, staff };
}

test('path', () => assert.equal(noteConfig.path, '/api/staff-note'));

test('/api/me has the profile: Discord name (no id), reviews and their average', async () => {
  const { customer } = await setUp();
  const { data } = await call(me, '/api/me', { token: customer });
  const p = data.profile;
  assert.equal(p.discord.name, 'alpha#0001');
  assert.ok(p.discord.linkedAt);
  assert.equal(p.reviewCount, 2, 'removed reviews left out');
  assert.equal(p.reviewAverage, 4.5);
  assert.deepEqual(Object.keys(p.reviews[0]).sort(), ['createdAt', 'product', 'stars', 'text']);
  assert.ok(p.createdAt === null || typeof p.createdAt === 'string');
  const text = JSON.stringify(data);
  assert.ok(!text.includes(D1), 'the Discord id is not sent');
  assert.ok(!text.includes('REVIEW-SECRET'));
  assert.equal(data.note, undefined, 'never the staff note');
});

test('staff see Discord, the review summary and the note on an account', async () => {
  const { staff } = await setUp();
  await call(staffNote, '/api/staff-note', { token: staff, body: { uid: 'cust-1', text: 'Asked for a refund, declined.' } });
  const { status, data } = await call(staffAccount, '/api/staff-account', { token: staff, body: { uid: 'cust-1' } });
  assert.equal(status, 200);
  assert.deepEqual(data.account.discord.name, 'alpha#0001');
  assert.equal(data.account.reviewCount, 2);
  assert.equal(data.account.reviewAverage, 4.5);
  assert.equal(data.note.text, 'Asked for a refund, declined.');
  assert.equal(data.note.by, 'staff@example.test');
});

test('staff notes: save, clear, too long, and refused without customers.view', async () => {
  const { staff } = await setUp();
  const saved = await call(staffNote, '/api/staff-note', { token: staff, body: { uid: 'cust-1', text: '  hello  ' } });
  assert.equal(saved.data.note.text, 'hello');
  const cleared = await call(staffNote, '/api/staff-note', { token: staff, body: { uid: 'cust-1', text: '' } });
  assert.equal(cleared.data.note, null);
  assert.equal(w.db.read('staff_notes', 'cust-1'), undefined);
  const long = await call(staffNote, '/api/staff-note', { token: staff, body: { uid: 'cust-1', text: 'x'.repeat(NOTE_MAX + 1) } });
  assert.equal(long.status, 400);
  w.close();
  const { staff: other } = await setUp(['orders.view']);
  assert.equal((await call(staffNote, '/api/staff-note', { token: other, body: { uid: 'cust-1', text: 'x' } })).status, 403);
});

test('deleting an account erases its Discord link, link codes and staff note', async () => {
  const { staff } = await setUp();
  await call(staffNote, '/api/staff-note', { token: staff, body: { uid: 'cust-1', text: 'note' } });
  await newLinkCode(w.db, 'cust-1');
  await eraseAccount(w.db, w.auth, 'cust-1');
  assert.equal(w.db.read('account_discord', 'cust-1'), undefined);
  assert.equal(w.db.read('staff_notes', 'cust-1'), undefined);
  assert.equal(w.db.all('discord_link_codes').filter(c => c.uid === 'cust-1').length, 0);
});

test('reviews left by the linked Discord account count on the profile, once each', async () => {
  const { customer } = await setUp();
  // A review whose order had no account (bought before signing up), left by the same Discord user
  w.db._write('reviews/EX-AAAAAAA9', review(3, { uid: null }));
  // One by another Discord user and no account: not theirs
  w.db._write('reviews/EX-AAAAAAA8', review(2, { uid: null, discordUserId: '999999999999999999' }));
  const p = (await call(me, '/api/me', { token: customer })).data.profile;
  assert.equal(p.reviewCount, 3);
  assert.equal(p.reviewAverage, 4);
});
