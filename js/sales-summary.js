/* ============================================================
   Exile Cheats — sales totals from a list of orders. Pure, so the server
   (netlify/functions/staff-sales.mjs) and preview mode (js/api-preview.js)
   work them out the same way. Totals only: no email, key or order number
   comes out of here.
   ============================================================ */
/* A Firestore Timestamp, a Date, a number or an ISO string → milliseconds (NaN if none). */
function timeOf(value) {
  if (!value) return NaN;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  return Date.parse(String(value));
}

const DAY = 86400000;
export const SALES_WINDOWS = new Set([7, 30, 90]);
const cents = (n) => Math.round(n * 100) / 100;
const utcDay = (ms) => Math.floor(ms / DAY);
const dateOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);

export function salesSummary(orders, products, days, now = Date.now()) {
  const today = utcDay(now);
  const first = today - days + 1;
  const series = Array.from({ length: days }, (_, i) => ({ date: dateOf(first + i), revenue: 0, orders: 0 }));
  const totals = { revenue: 0, orders: 0, previousRevenue: 0 };
  const last7 = { revenue: 0, orders: 0 };
  const plans = new Map();

  for (const o of orders) {
    const price = Number(o.price);
    if (o.status !== 'delivered' || !(price > 0)) continue;
    const at = timeOf(o.createdAt);
    if (!Number.isFinite(at)) continue;
    const day = utcDay(at);
    if (day > today) continue;
    if (day >= first) {
      const bucket = series[day - first];
      bucket.revenue += price;
      bucket.orders += 1;
      totals.revenue += price;
      totals.orders += 1;
      const id = `${o.productId}|${o.planId}`;
      const p = plans.get(id) || { productId: o.productId || '', planId: o.planId || '', planDays: Number(o.planDays) || null, orders: 0, revenue: 0 };
      p.orders += 1;
      p.revenue += price;
      plans.set(id, p);
    } else if (day >= first - days) {
      totals.previousRevenue += price;
    }
    if (day > today - 7) {
      last7.revenue += price;
      last7.orders += 1;
    }
  }

  const nameOf = (p) => {
    const product = products[p.productId];
    const base = product ? product.name : (p.productId || 'Product');
    return p.planDays ? `${base} · ${p.planDays} ${p.planDays === 1 ? 'day' : 'days'}` : base;
  };
  return {
    days,
    series: series.map(d => ({ ...d, revenue: cents(d.revenue) })),
    totals: {
      revenue: cents(totals.revenue),
      orders: totals.orders,
      average: totals.orders ? cents(totals.revenue / totals.orders) : 0,
      previousRevenue: cents(totals.previousRevenue)
    },
    last7: { revenue: cents(last7.revenue), orders: last7.orders },
    plans: [...plans.values()]
      .sort((a, b) => b.orders - a.orders || b.revenue - a.revenue)
      .slice(0, 5)
      .map(p => ({ productId: p.productId, planId: p.planId, name: nameOf(p), orders: p.orders, revenue: cents(p.revenue) }))
  };
}

