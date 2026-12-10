import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import sales, { config } from '../staff-sales.mjs';
import { world, call, ADMIN } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });
const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY);
const order = (id, days, price, planId, extra = {}) => [id, {
  uid: 'cust-1', email: `${id.toLowerCase()}@example.test`, productId: 'exile-rr', planId, planDays: parseInt(planId, 10),
  price, key: `EXILE-KEY-${id}`, status: 'delivered', createdAt: ago(days), ...extra
}];

function setUp(memberPermissions) {
  w = world({ seed: {
    orders: Object.fromEntries([
      order('EX-AAAAAAA1', 0.1, 5.99, '1d'),
      order('EX-AAAAAAA2', 2, 14.99, '7d'),
      order('EX-AAAAAAA3', 5, 14.99, '7d'),
      order('EX-AAAAAAA4', 20, 29.99, '30d'),
      order('EX-AAAAAAA5', 0.2, 14.99, '7d', { status: 'pending' }),
      order('EX-AAAAAAA6', 40, 14.99, '7d'),
      order('EX-AAAAAAA7', 3, 0, '7d', { source: 'admin' })
    ]),
    staff_members: { 'mgr-1': { email: 'mgr@example.test', roleId: 'x', grant: [], revoke: [], permissions: memberPermissions } }
  } });
  return {
    owner: w.auth.addUser({ uid: ADMIN, email: 'owner@example.test' }),
    staff: w.auth.addUser({ uid: 'mgr-1', email: 'mgr@example.test' })
  };
}

test('path', () => assert.equal(config.path, '/api/staff-sales'));

test('refused without See sales, even with See orders', async () => {
  const { staff } = setUp(['orders.view']);
  const { status, data } = await call(sales, '/api/staff-sales', { token: staff, body: { days: 30 } });
  assert.equal(status, 403);
  assert.equal(data.code, 'forbidden');
});

test('totals, a day-by-day series and best-selling plans', async () => {
  const { staff } = setUp(['sales.view']);
  const { status, data } = await call(sales, '/api/staff-sales', { token: staff, body: { days: 30 } });
  assert.equal(status, 200);
  assert.equal(data.days, 30);
  assert.equal(data.series.length, 30);
  assert.match(data.series[29].date, /^\d{4}-\d\d-\d\d$/);
  assert.equal(data.series.reduce((n, d) => n + d.orders, 0), 4);
  assert.ok(data.series.some(d => d.orders === 0 && d.revenue === 0), 'empty days are zeros');
  assert.deepEqual(data.totals, { revenue: 65.96, orders: 4, average: 16.49, previousRevenue: 14.99 });
  assert.deepEqual(data.last7, { revenue: 35.97, orders: 3 });
  assert.equal(data.plans[0].planId, '7d');
  assert.equal(data.plans[0].orders, 2);
  assert.equal(data.plans[0].revenue, 29.98);
  assert.equal(typeof data.plans[0].name, 'string');
});

test('days other than 7, 30 or 90 mean 30; 7 gives 7 days', async () => {
  const { owner } = setUp([]);
  assert.equal((await call(sales, '/api/staff-sales', { token: owner, body: { days: 9999 } })).data.series.length, 30);
  const week = (await call(sales, '/api/staff-sales', { token: owner, body: { days: 7 } })).data;
  assert.equal(week.series.length, 7);
  assert.equal(week.totals.orders, 3);
});

test('answers totals only: no emails, keys or order numbers', async () => {
  const { staff } = setUp(['sales.view']);
  const text = JSON.stringify((await call(sales, '/api/staff-sales', { token: staff, body: { days: 90 } })).data);
  assert.ok(!/@example\.test/.test(text));
  assert.ok(!/EXILE-KEY/.test(text));
  assert.ok(!/EX-AAAA/.test(text));
});
