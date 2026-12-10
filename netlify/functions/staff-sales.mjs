/* POST /api/staff-sales — staff with "See sales" (sales.view), body { days: 7 | 30 | 90 }.
   → { days,
       series:  [{ date: 'YYYY-MM-DD', revenue, orders }]   one per UTC day, oldest first, zeros kept
       totals:  { revenue, orders, average, previousRevenue }   previous = the `days` before those
       last7:   { revenue, orders }
       plans:   [{ productId, planId, name, orders, revenue }]  best sellers in the window, at most 5 }
   Totals only: no email, key or order number is ever sent, so "See sales"
   can be given to someone who must not see the customer list ("See orders").
   Counts delivered, paid orders (price above 0); hand-made free orders are left out.
   Orders are read once and filtered here: the shop has few enough of them. */
import { handler } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { getAllProducts } from './lib/catalog.mjs';
import { salesSummary, SALES_WINDOWS } from '../../js/sales-summary.js';

export default handler(async ({ body }) => {
  const days = SALES_WINDOWS.has(Number(body.days)) ? Number(body.days) : 30;
  const db = getDb();
  const [snap, products] = await Promise.all([db.collection('orders').get(), getAllProducts(db)]);
  return salesSummary(snap.docs.map(d => d.data()), products, days);
}, { auth: 'staff', permission: 'sales.view' });

export const config = { path: '/api/staff-sales' };
