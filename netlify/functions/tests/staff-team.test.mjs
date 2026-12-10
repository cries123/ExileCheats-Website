import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import list, { config as listConfig } from '../staff-list.mjs';
import saveMember, { config as saveMemberConfig } from '../staff-save-member.mjs';
import removeMember, { config as removeMemberConfig } from '../staff-remove-member.mjs';
import saveRole, { config as saveRoleConfig } from '../staff-save-role.mjs';
import deleteRole, { config as deleteRoleConfig } from '../staff-delete-role.mjs';
import lookup from '../admin-key-lookup.mjs';
import action from '../admin-key-action.mjs';
import createOrder from '../admin-create-order.mjs';
import testEmail from '../admin-test-email.mjs';
import me from '../me.mjs';
import { effective } from '../lib/permissions.mjs';
import { world, call, ADMIN } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

const KEY = 'EXILE-TEAM-TEST-00001';

function setUp() {
  const now = Date.now();
  w = world({
    seed: {
      account_keys: { [KEY]: { uid: 'cust-1', productId: 'exile-rr', planDays: 30, source: 'purchase', linkedAt: new Date(now), lastResetAt: null, resetCount: 0 } },
      forum_users: { 'helper-1': { name: 'Helper', nameLower: 'helper', staff: false } }
    },
    keyauth: {
      licenses: { [KEY]: { status: 'Used', usedby: KEY, usedon: Math.floor(now / 1000) - 60, duration: 30 * 86400 } },
      users: { [KEY]: { hwid: 'HWID-1', subscriptions: [{ subscription: 'default', expiry: String(Math.floor(now / 1000) + 86400 * 20) }] } }
    }
  });
  return {
    owner: w.auth.addUser({ uid: ADMIN, email: 'owner@example.test' }),
    helper: w.auth.addUser({ uid: 'helper-1', email: 'helper@example.test' }),
    customer: w.auth.addUser({ uid: 'cust-1', email: 'buyer@example.test' })
  };
}

const post = (fn, path, token, body = {}) => call(fn, path, { token, body });
const hire = (owner, body) => post(saveMember, '/api/staff-save-member', owner, { email: 'helper@example.test', roleId: 'support', grant: [], revoke: [], ...body });

test('paths', () => {
  assert.equal(listConfig.path, '/api/staff-list');
  assert.equal(saveMemberConfig.path, '/api/staff-save-member');
  assert.equal(removeMemberConfig.path, '/api/staff-remove-member');
  assert.equal(saveRoleConfig.path, '/api/staff-save-role');
  assert.equal(deleteRoleConfig.path, '/api/staff-delete-role');
});

test('effective permissions: role plus "always allow", minus "never allow"', () => {
  assert.deepEqual(effective(['keys.reset', 'customers.view'], ['keys.ban'], ['keys.reset']), ['customers.view', 'keys.ban']);
  assert.deepEqual(effective(['keys.reset'], ['keys.reset'], ['keys.reset']), []);
  assert.deepEqual(effective(['nonsense', 'keys.time'], ['also-nonsense'], []), ['keys.time']);
});

test('only the owner manages the team, even staff with every permission', async () => {
  const { owner, helper } = setUp();
  assert.equal((await hire(owner, { roleId: 'manager' })).status, 200);
  for (const [fn, path] of [[list, '/api/staff-list'], [saveMember, '/api/staff-save-member'], [removeMember, '/api/staff-remove-member'], [saveRole, '/api/staff-save-role'], [deleteRole, '/api/staff-delete-role']]) {
    assert.equal((await post(fn, path, helper, {})).status, 403, path);
  }
  assert.equal((await post(testEmail, '/api/admin-test-email', helper, { template: 'verify' })).status, 403);
});

test('the first list creates the starting roles', async () => {
  const { owner } = setUp();
  const { data } = await post(list, '/api/staff-list', owner);
  assert.deepEqual(data.roles.map(r => r.id).sort(), ['manager', 'moderator', 'owner', 'support']);
  assert.ok(!data.roles.find(r => r.id === 'manager').permissions.includes('approve.time'), 'managers do not approve time');
  assert.ok(data.roles.find(r => r.id === 'owner').permissions.includes('approve.time'));
  assert.deepEqual(data.members, []);
});

test('adding a staff member needs their existing account, and not the owner\'s', async () => {
  const { owner } = setUp();
  const none = await hire(owner, { email: 'nobody@example.test' });
  assert.equal(none.status, 404);
  assert.match(none.data.message, /create an account/);
  const self = await hire(owner, { email: 'owner@example.test' });
  assert.equal(self.status, 400);
  const badRole = await hire(owner, { roleId: 'nope' });
  assert.equal(badRole.status, 400);

  const { status, data } = await hire(owner, { revoke: ['forum.moderate'], grant: ['keys.ban'] });
  assert.equal(status, 200);
  assert.equal(data.member.uid, 'helper-1');
  assert.equal(data.member.name, 'Helper');
  assert.equal(data.member.roleName, 'Support');
  assert.deepEqual(data.member.permissions, ['customers.view', 'keys.reset', 'keys.time', 'keys.ban', 'chat.answer', 'accounts.ban', 'accounts.delete', 'keys.generate']);
  assert.deepEqual(data.member.revoke, ['forum.moderate']);
  assert.equal(w.db._read('forum_users/helper-1').staff, false);
});

test('staff can use exactly what their permissions allow', async () => {
  const { owner, helper } = setUp();
  // Not staff yet: refused.
  assert.equal((await post(lookup, '/api/admin-key-lookup', helper, { query: KEY })).status, 403);

  await hire(owner, { revoke: ['keys.time'] });
  assert.equal((await post(lookup, '/api/admin-key-lookup', helper, { query: KEY })).status, 200);
  const reset = await post(action, '/api/admin-key-action', helper, { key: KEY, action: 'reset-hwid', reason: 'New PC' });
  assert.equal(reset.status, 200);
  assert.equal(reset.data.key.log[0].by, 'helper@example.test');
  const time = await post(action, '/api/admin-key-action', helper, { key: KEY, action: 'add-time', amount: 1, unit: 'days', reason: 'Downtime' });
  assert.equal(time.status, 403);
  assert.match(time.data.message, /role doesn't allow/);
  assert.equal((await post(action, '/api/admin-key-action', helper, { key: KEY, action: 'ban', reason: 'Chargeback' })).status, 403);
  assert.equal((await post(createOrder, '/api/admin-create-order', helper, { email: 'buyer@example.test', productId: 'exile-rr', planId: '7d' })).status, 403);

  const mine = (await post(me, '/api/me', helper)).data.staff;
  assert.deepEqual(mine, { owner: false, roleName: 'Support', permissions: ['customers.view', 'keys.reset', 'chat.answer', 'accounts.ban', 'accounts.delete', 'keys.generate', 'forum.moderate'] });
  assert.equal(w.db._read('forum_users/helper-1').staff, true);

  const ownerMe = (await post(me, '/api/me', owner)).data.staff;
  assert.equal(ownerMe.owner, true);
  assert.equal(ownerMe.permissions.length, 22);   // includes sales.view
});

test('changing a role changes everyone who has it; removing someone ends their access', async () => {
  const { owner, helper } = setUp();
  await hire(owner);
  const changed = await post(saveRole, '/api/staff-save-role', owner, { id: 'support', name: 'Support', permissions: ['customers.view'] });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.role.members, 1);
  assert.deepEqual(w.db._read('staff_members/helper-1').permissions, ['customers.view']);
  assert.equal(w.db._read('forum_users/helper-1').staff, false);
  assert.equal((await post(action, '/api/admin-key-action', helper, { key: KEY, action: 'reset-hwid', reason: 'New PC' })).status, 403);

  assert.equal((await post(removeMember, '/api/staff-remove-member', owner, { uid: 'helper-1' })).status, 200);
  assert.equal((await post(lookup, '/api/admin-key-lookup', helper, { query: KEY })).status, 403);
  assert.equal((await post(me, '/api/me', helper)).data.staff, null);
  assert.equal((await post(removeMember, '/api/staff-remove-member', owner, { uid: 'helper-1' })).status, 404);
});

test('roles: create, unique names, and no deleting one that is in use', async () => {
  const { owner } = setUp();
  const made = await post(saveRole, '/api/staff-save-role', owner, { name: 'Trial support', permissions: ['customers.view', 'made-up'] });
  assert.equal(made.status, 200);
  assert.deepEqual(made.data.role.permissions, ['customers.view']);
  const dupe = await post(saveRole, '/api/staff-save-role', owner, { name: 'support', permissions: [] });
  assert.equal(dupe.status, 409);
  assert.equal((await post(saveRole, '/api/staff-save-role', owner, { name: 'x', permissions: [] })).status, 400);

  await hire(owner, { roleId: made.data.role.id });
  const inUse = await post(deleteRole, '/api/staff-delete-role', owner, { id: made.data.role.id });
  assert.equal(inUse.status, 409);
  assert.match(inUse.data.message, /1 staff member has this role/);
  await hire(owner, { roleId: 'moderator' });
  assert.equal((await post(deleteRole, '/api/staff-delete-role', owner, { id: made.data.role.id })).status, 200);
  const after = (await post(list, '/api/staff-list', owner)).data;
  assert.equal(after.roles.some(r => r.name === 'Trial support'), false);
  assert.equal(after.members[0].roleName, 'Moderator');
});

test('staff who look up customers see every account, newest first; others can\'t', async () => {
  const { default: accounts, config } = await import('../staff-accounts.mjs');
  assert.equal(config.path, '/api/staff-accounts');
  const { owner, helper, customer } = setUp();
  w.auth.users.get('cust-1').createdAt = 'Tue, 08 Dec 2026 10:00:00 GMT';
  w.auth.users.get('helper-1').createdAt = 'Mon, 07 Dec 2026 10:00:00 GMT';
  w.auth.users.get(ADMIN).createdAt = 'Sun, 01 Nov 2026 10:00:00 GMT';
  w.auth.addUser({ uid: 'new-1', email: 'new@example.test', emailVerified: false });

  assert.equal((await post(accounts, '/api/staff-accounts', customer)).status, 403);
  await hire(owner, { roleId: 'moderator' });
  assert.equal((await post(accounts, '/api/staff-accounts', helper)).status, 403, 'moderators can\'t look up customers');
  await hire(owner, { roleId: 'support' });

  const { status, data } = await post(accounts, '/api/staff-accounts', helper);
  assert.equal(status, 200);
  assert.equal(data.total, 4);
  assert.equal(data.truncated, false);
  assert.deepEqual(data.accounts.slice(0, 3).map(a => a.uid), ['cust-1', 'helper-1', ADMIN]);
  const buyer = data.accounts[0];
  assert.equal(buyer.email, 'buyer@example.test');
  assert.equal(buyer.keys, 1);
  assert.equal(buyer.verified, true);
  assert.equal(buyer.staff, null);
  assert.equal(data.accounts.find(a => a.uid === 'helper-1').name, 'Helper');
  assert.equal(data.accounts.find(a => a.uid === 'helper-1').staff, 'staff');
  assert.equal(data.accounts.find(a => a.uid === ADMIN).staff, 'owner');
  const fresh = data.accounts.find(a => a.uid === 'new-1');
  assert.equal(fresh.verified, false);
  assert.equal(fresh.createdAt, null);
});

test('roles made before approvals get the new permissions once, and an Owner role', async () => {
  const { owner, helper } = setUp();
  const old = ['customers.view', 'keys.reset', 'keys.time', 'orders.view'];
  w.db._write('staff_roles/manager', { name: 'Manager', permissions: old });
  w.db._write('staff_roles/support', { name: 'Support', permissions: ['customers.view'] });
  w.db._write('staff_members/helper-1', { email: 'helper@example.test', roleId: 'manager', grant: [], revoke: ['orders.view'], permissions: ['customers.view', 'keys.reset', 'keys.time'] });

  await post(me, '/api/me', owner);
  const manager = w.db._read('staff_roles/manager').permissions;
  // Manager = Support's permissions plus approving bans, deletions and keys.
  assert.deepEqual(manager, ['customers.view', 'accounts.ban', 'accounts.delete', 'keys.generate', 'approve.bans', 'approve.accounts', 'approve.keys', 'sales.view']);
  assert.ok(!manager.includes('approve.time'));
  assert.equal(w.db._read('staff_roles/owner').name, 'Owner');
  assert.deepEqual(w.db._read('staff_roles/support').permissions, ['customers.view', 'accounts.ban', 'accounts.delete', 'keys.generate'], 'support may ask');
  const member = w.db._read('staff_members/helper-1').permissions;
  assert.ok(member.includes('approve.bans'));
  assert.ok(!member.includes('orders.view'), 'their own "never allow" still wins');

  // A site already on version 2 (the first upgrade) only gets the Manager change.
  w.db._write('staff_meta/roles', { version: 2 });
  w.db._write('staff_roles/support', { name: 'Support', permissions: ['customers.view', 'keys.time'] });
  w.db._write('staff_roles/manager', { name: 'Manager', permissions: ['orders.view', 'stock.manage'] });
  await post(me, '/api/me', owner);
  assert.deepEqual(w.db._read('staff_roles/manager').permissions, ['customers.view', 'keys.time', 'approve.bans', 'approve.accounts', 'approve.keys', 'sales.view']);
  assert.deepEqual(w.db._read('staff_roles/support').permissions, ['customers.view', 'keys.time']);

  // Once only: a later change by the owner sticks.
  w.db._write('staff_roles/manager', { name: 'Manager', permissions: ['customers.view'] });
  await post(me, '/api/me', owner);
  assert.deepEqual(w.db._read('staff_roles/manager').permissions, ['customers.view']);
  assert.ok(helper);
});

test('sales.view is a known permission, on the Manager role, and the same in the browser list', async () => {
  const server = await import('../lib/permissions.mjs');
  const browser = await import('../../../js/staff-permissions.js');
  assert.ok(server.PERMISSIONS.includes('sales.view'));
  assert.ok(server.DEFAULT_ROLES.find(r => r.id === 'manager').permissions.includes('sales.view'));
  assert.ok(!server.DEFAULT_ROLES.find(r => r.id === 'support').permissions.includes('sales.view'));
  assert.deepEqual([...browser.PERMISSIONS], [...server.PERMISSIONS]);
  const store = browser.PERMISSION_GROUPS.find(g => g.id === 'store');
  assert.equal(store.permissions.find(p => p.id === 'sales.view').label, 'See sales');
});

test('roles version 4 gives an existing Manager role See sales, once', async () => {
  const { owner } = setUp();
  w.db._write('staff_meta/roles', { version: 3 });
  w.db._write('staff_roles/manager', { name: 'Manager', permissions: ['customers.view', 'approve.bans'] });
  w.db._write('staff_roles/support', { name: 'Support', permissions: ['customers.view'] });
  w.db._write('staff_members/m-1', { email: 'm@example.test', roleId: 'manager', grant: [], revoke: [], permissions: ['customers.view', 'approve.bans'] });
  await post(me, '/api/me', owner);
  assert.deepEqual(w.db._read('staff_roles/manager').permissions, ['customers.view', 'approve.bans', 'sales.view'], 'version 3 changes are not redone');
  assert.deepEqual(w.db._read('staff_roles/support').permissions, ['customers.view']);
  assert.ok(w.db._read('staff_members/m-1').permissions.includes('sales.view'));
  assert.equal(w.db._read('staff_meta/roles').version, 4);
  w.db._write('staff_roles/manager', { name: 'Manager', permissions: ['customers.view'] });
  await post(me, '/api/me', owner);
  assert.deepEqual(w.db._read('staff_roles/manager').permissions, ['customers.view'], 'the owner taking it away sticks');
});

test('roles version 4 gives an existing Owner role See sales too', async () => {
  const { owner } = setUp();
  w.db._write('staff_meta/roles', { version: 3 });
  w.db._write('staff_roles/owner', { name: 'Owner', permissions: ['customers.view', 'orders.view'] });
  w.db._write('staff_members/o-2', { email: 'o2@example.test', roleId: 'owner', grant: [], revoke: [], permissions: ['customers.view', 'orders.view'] });
  await post(me, '/api/me', owner);
  assert.ok(w.db._read('staff_roles/owner').permissions.includes('sales.view'));
  assert.ok(w.db._read('staff_members/o-2').permissions.includes('sales.view'));
});
