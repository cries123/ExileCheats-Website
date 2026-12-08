import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import search, { config as searchConfig } from '../staff-search.mjs';
import account, { config as accountConfig } from '../staff-account.mjs';
import act, { config as actConfig } from '../staff-act.mjs';
import approvals, { config as approvalsConfig } from '../staff-approvals.mjs';
import keyAction from '../admin-key-action.mjs';
import addAll from '../admin-add-time-all.mjs';
import { world, call, ADMIN } from '../lib/testing/fakes.mjs';
import { ACTIVE, UNUSED, keyauthState, catalogWithFile, linked } from './fixtures.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

const SUPPORT = ['customers.view', 'keys.time', 'keys.time-all', 'accounts.ban', 'accounts.delete', 'keys.generate'];
const MANAGER = [...SUPPORT, 'approve.bans', 'approve.accounts', 'approve.keys'];

function setUp() {
  w = world({
    keyauth: keyauthState(),
    seed: {
      catalog: catalogWithFile,
      account_keys: { [ACTIVE]: linked('cust-1', { orderId: 'EX-ABCD2345' }), [UNUSED]: linked('cust-1') },
      orders: { 'EX-ABCD2345': { uid: 'cust-1', email: 'buyer@example.test', productId: 'exile-rr', planId: '30d', planDays: 30, price: 29.99, key: ACTIVE, status: 'delivered', source: 'checkout', createdAt: new Date() } },
      forum_users: { 'cust-1': { name: 'BuyerOne', nameLower: 'buyerone' }, 'lurk-1': { name: 'Lurker', nameLower: 'lurker' } },
      forum_usernames: { buyerone: { uid: 'cust-1' }, lurker: { uid: 'lurk-1' } },
      staff_members: {
        'sup-1': { email: 'support@example.test', roleId: 'support', permissions: SUPPORT },
        'man-1': { email: 'manager@example.test', roleId: 'manager', permissions: MANAGER },
        'mod-1': { email: 'mod@example.test', roleId: 'moderator', permissions: ['forum.moderate'] }
      }
    }
  });
  return {
    owner: w.auth.addUser({ uid: ADMIN, email: 'owner@example.test' }),
    support: w.auth.addUser({ uid: 'sup-1', email: 'support@example.test' }),
    manager: w.auth.addUser({ uid: 'man-1', email: 'manager@example.test' }),
    mod: w.auth.addUser({ uid: 'mod-1', email: 'mod@example.test' }),
    customer: w.auth.addUser({ uid: 'cust-1', email: 'buyer@example.test' }),
    lurker: w.auth.addUser({ uid: 'lurk-1', email: 'lurker@example.test' })
  };
}
const post = (fn, path, token, body = {}) => call(fn, path, { token, body });
const doAct = (token, body) => post(act, '/api/staff-act', token, body);
const list = (token) => post(approvals, '/api/staff-approvals', token, {});
const decide = (token, id, decision, note) => post(approvals, '/api/staff-approvals', token, { id, decision, note });
const calls = (type) => w.net.keyauth.calls.filter(c => c.type === type).map(c => ({ ...c, ...(c.params || {}) }));

test('paths', () => {
  assert.equal(searchConfig.path, '/api/staff-search');
  assert.equal(accountConfig.path, '/api/staff-account');
  assert.equal(actConfig.path, '/api/staff-act');
  assert.equal(approvalsConfig.path, '/api/staff-approvals');
});

test('the master search finds an account by email, username, key or order, even with no purchases', async () => {
  const { support } = setUp();
  const by = async (query) => { const { accounts, keys } = (await post(search, '/api/staff-search', support, { query })).data; return { accounts, keys }; };
  for (const q of ['buyer@example.test', 'BUYER@example.test', 'BuyerOne', ACTIVE, 'EX-ABCD2345', 'ex-abcd2345']) {
    const found = await by(q);
    assert.deepEqual(found.accounts.map(a => a.uid), ['cust-1'], q);
    assert.equal(found.accounts[0].name, 'BuyerOne');
    assert.equal(found.accounts[0].keys, 2);
  }
  const lurker = await by('lurker');
  assert.equal(lurker.accounts[0].email, 'lurker@example.test');
  assert.equal(lurker.accounts[0].orders, 0);
  assert.deepEqual(await by('EXILE-NOBODY-HAS-THIS-1'), { accounts: [], keys: ['EXILE-NOBODY-HAS-THIS-1'] });
  assert.deepEqual(await by('nobody@example.test'), { accounts: [], keys: [] }, 'an unknown email is not a key');
  assert.equal((await post(search, '/api/staff-search', support, { query: 'x' })).status, 400);
});

test('the account page shows the account, its orders and keys; moderators can\'t see it', async () => {
  const { support, mod } = setUp();
  const { data } = await post(account, '/api/staff-account', support, { uid: 'cust-1' });
  assert.equal(data.account.email, 'buyer@example.test');
  assert.equal(data.account.banned, false);
  assert.deepEqual(data.orders.map(o => o.id), ['EX-ABCD2345']);
  assert.deepEqual(data.keys.sort(), [ACTIVE, UNUSED].sort());
  assert.equal((await post(account, '/api/staff-account', mod, { uid: 'cust-1' })).status, 403);
  assert.equal((await post(account, '/api/staff-account', support, { uid: 'missing0000000' })).status, 404);
});

test('a manager bans directly: sign-in off, forum banned, every key banned in KeyAuth; unban undoes it', async () => {
  const { manager } = setUp();
  assert.equal((await doAct(manager, { action: 'ban', uid: 'cust-1', reason: '' })).status, 400, 'a reason is required');
  const res = await doAct(manager, { action: 'ban', uid: 'cust-1', reason: 'Chargeback on EX-ABCD2345' });
  assert.equal(res.status, 200);
  assert.equal(res.data.done, true);
  assert.match(res.data.message, /all 2 keys/);
  assert.equal((await w.auth.getUser('cust-1')).disabled, true);
  assert.deepEqual(w.auth.revoked, ['cust-1']);
  assert.equal(w.db._read('forum_bans/cust-1').reason, 'Chargeback on EX-ABCD2345');
  assert.deepEqual(calls('ban').map(c => c.key).sort(), [ACTIVE, UNUSED].sort());
  assert.ok(calls('ban').every(c => c.userToo === '0' && c.reason === 'Chargeback on EX-ABCD2345'));
  assert.deepEqual(calls('banuser').map(c => c.user), [ACTIVE], 'the used key\'s user is banned too');
  assert.equal(w.net.keyauth.licenses[UNUSED].status, 'Banned', 'unused keys are banned as licenses');
  assert.equal((await doAct(manager, { action: 'ban', uid: 'cust-1', reason: 'again' })).status, 400);

  const page = (await post(account, '/api/staff-account', manager, { uid: 'cust-1' })).data.account;
  assert.equal(page.banned, true);
  assert.equal(page.ban.reason, 'Chargeback on EX-ABCD2345');

  const un = await doAct(manager, { action: 'unban', uid: 'cust-1', reason: 'Chargeback won' });
  assert.equal(un.status, 200);
  assert.equal((await w.auth.getUser('cust-1')).disabled, false);
  assert.equal(w.db._read('forum_bans/cust-1'), undefined);
  assert.equal(w.db._read('account_bans/cust-1'), undefined);
  assert.deepEqual(calls('unban').map(c => c.key).sort(), [ACTIVE, UNUSED].sort());
  assert.equal(w.net.keyauth.licenses[UNUSED].status, 'Not Used');
});

test('an existing forum ban outlives a ban and unban of the account', async () => {
  const { manager } = setUp();
  w.db._write('forum_bans/cust-1', { reason: 'spam', by: 'mod' });
  await doAct(manager, { action: 'ban', uid: 'cust-1', reason: 'Key sharing' });
  await doAct(manager, { action: 'unban', uid: 'cust-1', reason: 'Appeal accepted' });
  assert.equal(w.db._read('forum_bans/cust-1').reason, 'spam');
});

test('staff and the owner can\'t be banned or deleted', async () => {
  const { owner } = setUp();
  for (const uid of [ADMIN, 'sup-1']) {
    assert.equal((await doAct(owner, { action: 'ban', uid, reason: 'testing it' })).status, 403, uid);
    assert.equal((await doAct(owner, { action: 'delete', uid, reason: 'testing it' })).status, 403, uid);
  }
});

test('support asks; a manager approves and it runs, as asked, credited to both', async () => {
  const { support, manager } = setUp();
  const asked = await doAct(support, { action: 'ban', uid: 'cust-1', reason: 'Key sharing' });
  assert.equal(asked.status, 200);
  assert.equal(asked.data.requested, true);
  assert.equal((await w.auth.getUser('cust-1')).disabled, false, 'nothing happens yet');
  assert.equal(calls('ban').length, 0);
  const again = await doAct(support, { action: 'ban', uid: 'cust-1', reason: 'Key sharing' });
  assert.equal(again.data.request.id, asked.data.request.id, 'the same request is not made twice');

  const mine = (await list(support)).data;
  assert.deepEqual(mine.pending, [], 'support can\'t approve bans');
  assert.equal(mine.mine[0].status, 'pending');
  assert.equal((await decide(support, asked.data.request.id, 'approve')).status, 403);

  const view = (await list(manager)).data;
  assert.equal(view.pending.length, 1);
  const r = view.pending[0];
  assert.equal(r.label, 'Ban account');
  assert.equal(r.by, 'support@example.test');
  assert.equal(r.target.email, 'buyer@example.test');
  assert.equal(r.reason, 'Key sharing');

  const done = await decide(manager, r.id, 'approve', 'ok');
  assert.equal(done.data.request.status, 'approved');
  assert.match(done.data.request.outcome, /Banned/);
  assert.equal((await w.auth.getUser('cust-1')).disabled, true);
  assert.match(w.db._read('account_bans/cust-1').by, /support@example\.test \(approved by manager@example\.test\)/);
  assert.equal((await decide(manager, r.id, 'approve')).status, 400, 'can\'t run twice');
  assert.equal((await list(support)).data.mine[0].status, 'approved', 'the asker sees the outcome');
});

test('a rejected request does nothing and shows the reason to the asker', async () => {
  const { support, manager } = setUp();
  const asked = await doAct(support, { action: 'delete', uid: 'cust-1', reason: 'They asked us to' });
  const rejected = await decide(manager, asked.data.request.id, 'reject', 'Ask them to use Delete account themselves');
  assert.equal(rejected.data.request.status, 'rejected');
  assert.equal(w.auth.users.has('cust-1'), true);
  const mine = (await list(support)).data.mine[0];
  assert.equal(mine.note, 'Ask them to use Delete account themselves');
  assert.equal(mine.decidedBy, 'manager@example.test');
});

test('deleting by staff erases the account like the customer\'s own delete', async () => {
  const { manager } = setUp();
  const res = await doAct(manager, { action: 'delete', uid: 'cust-1', reason: 'GDPR request by email' });
  assert.equal(res.status, 200);
  assert.equal(w.auth.users.has('cust-1'), false);
  assert.equal(w.db._read(`account_keys/${ACTIVE}`), undefined);
  assert.equal(w.db._read('forum_users/cust-1'), undefined);
  assert.equal(w.db._read('orders/EX-ABCD2345').email, 'deleted');
});

test('adding time: support asks, managers ask too, only owners approve', async () => {
  const { support, manager, owner } = setUp();
  const asked = await post(keyAction, '/api/admin-key-action', support, { key: ACTIVE, action: 'add-time', amount: 3, reason: 'Downtime' });
  assert.equal(asked.status, 200);
  assert.equal(asked.data.requested, true);
  assert.equal(calls('extend').length, 0);
  const byManager = await post(keyAction, '/api/admin-key-action', manager, { key: ACTIVE, action: 'add-time', amount: 2, reason: 'Downtime' });
  assert.equal(byManager.data.requested, true, 'managers can\'t approve time by default');
  assert.deepEqual((await list(manager)).data.pending, []);
  assert.equal((await decide(manager, asked.data.request.id, 'approve')).status, 403);

  const pending = (await list(owner)).data.pending;
  assert.equal(pending.length, 2);
  const done = await decide(owner, asked.data.request.id, 'approve');
  assert.equal(done.data.request.status, 'approved');
  assert.equal(calls('extend').length, 1);
  assert.equal(calls('extend')[0].expiry, '3');

  const all = await post(addAll, '/api/admin-add-time-all', support, { days: 1, reason: 'Outage on Friday' });
  assert.equal(all.data.requested, true);
  assert.equal((await post(addAll, '/api/admin-add-time-all', owner, { days: 1, reason: 'Outage on Friday' })).data.ok, true);
});

test('removing time still needs no approval', async () => {
  const { support } = setUp();
  const res = await post(keyAction, '/api/admin-key-action', support, { key: ACTIVE, action: 'remove-time', amount: 1, unit: 'days', reason: 'Wrong plan given' });
  assert.equal(res.status, 200);
  assert.equal(res.data.requested, undefined);
  assert.equal(calls('subtract').length, 1);
});

test('a failed approved action is marked failed with the message', async () => {
  const { support, owner } = setUp();
  const asked = await post(keyAction, '/api/admin-key-action', support, { key: ACTIVE, action: 'add-time', amount: 3, reason: 'Downtime' });
  w.net.keyauth.refuse = ['extend'];
  const res = await decide(owner, asked.data.request.id, 'approve');
  assert.equal(res.data.request.status, 'failed');
  assert.ok(res.data.request.error);
});

test('generating keys into stock asks KeyAuth with the plan\'s length and stocks them', async () => {
  const { manager } = setUp();
  const body = { action: 'generate', destination: 'stock', amount: 3, mask: 'EXILE-****-****-****', character: 2, level: 1, note: 'Restock', productId: 'exile-rr', planId: '7d', reason: 'Stock is low' };
  const res = await doAct(manager, body);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.keys.length, 3);
  const add = calls('add')[0];
  assert.equal(add.expiry, '7');
  assert.equal(add.amount, '3');
  assert.equal(add.mask, 'EXILE-****-****-****');
  assert.equal(add.character, '2');
  const stock = w.db.all('key_stock');
  assert.equal(stock.length, 3);
  assert.ok(stock.every(s => s.productId === 'exile-rr' && s.planId === '7d' && s.status === 'available'));

  for (const bad of [{ amount: 0 }, { amount: 101 }, { mask: 'short' }, { mask: 'NO-STARS-AT-ALL-HERE' }, { planId: 'nope' }, { destination: 'nowhere' }]) {
    assert.ok([400, 404].includes((await doAct(manager, { ...body, ...bad })).status), JSON.stringify(bad));
  }
});

test('generating keys for a customer makes one emailed order per key; support has to ask', async () => {
  const { manager, support } = setUp();
  const body = { action: 'generate', destination: 'customer', uid: 'lurk-1', amount: 2, mask: 'EXILE-********-****', character: 2, level: 1, note: '', productId: 'exile-rr', planId: '30d', reason: 'Giveaway winner' };
  const asked = await doAct(support, body);
  assert.equal(asked.data.requested, true);
  assert.equal(asked.data.request.summary, '2 Exile RR 30-day keys for lurker@example.test');
  assert.equal(calls('add').length, 0);

  const res = await decide(manager, asked.data.request.id, 'approve');
  assert.equal(res.data.request.status, 'approved', res.data.request.error);
  const orders = w.db.all('orders').filter(o => o.uid === 'lurk-1');
  assert.equal(orders.length, 2);
  assert.ok(orders.every(o => o.price === 0 && o.source === 'admin' && o.planDays === 30));
  assert.equal(w.db.all('account_keys').filter(k => k.uid === 'lurk-1').length, 2);
  assert.equal(w.net.resend.sent.length, 2);
  assert.equal(w.db.all('key_stock').filter(s => s.status === 'available').length, 0);
});

test('from Key stock, the customer is named by email', async () => {
  const { manager } = setUp();
  const body = { action: 'generate', destination: 'customer', email: 'Lurker@example.test', amount: 1, mask: 'EXILE-********-****', productId: 'exile-rr', planId: '7d', reason: 'Replacement key' };
  const res = await doAct(manager, body);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(w.db.all('orders').filter(o => o.uid === 'lurk-1').length, 1);
  assert.equal((await doAct(manager, { ...body, email: 'nobody@example.test' })).status, 404);
});

test('staff without the action\'s permission can\'t even ask', async () => {
  const { mod } = setUp();
  assert.equal((await doAct(mod, { action: 'ban', uid: 'cust-1', reason: 'Key sharing' })).status, 403);
  assert.equal((await list(mod)).status, 200);
});
