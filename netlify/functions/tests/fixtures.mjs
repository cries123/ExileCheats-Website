/* Sample keys, KeyAuth answers and catalog docs shared by the endpoint tests.
   None of these keys is real. */

export const DAY = 86400000;
const secs = (ms) => Math.floor(ms / 1000);

export const KEY_FIELDS = ['expiresAt', 'hwidBound', 'key', 'linkedAt', 'nextResetAt', 'planDays', 'productId', 'source', 'staffChanges', 'state'];

export const ACTIVE = 'EXILE-ACTIVE-AAAA-0001';
export const UNUSED = 'EXILE-UNUSED-BBBB-0002';
export const EXPIRED = 'EXILE-EXPIRED-CCCC-003';
export const BANNED = 'EXILE-BANNED-DDDD-0004';

export function keyauthState() {
  const now = Date.now();
  return {
    licenses: {
      [ACTIVE]: { status: 'Used', usedby: ACTIVE, usedon: secs(now - 2 * DAY), duration: 30 * 86400 },
      [UNUSED]: { status: 'Not Used', duration: 7 * 86400 },
      [EXPIRED]: { status: 'Used', usedby: EXPIRED, usedon: secs(now - 9 * DAY), duration: 7 * 86400 },
      [BANNED]: { status: 'Banned', usedby: BANNED }
    },
    users: {
      [ACTIVE]: { hwid: 'PC-ONE', subscriptions: [{ subscription: 'default', expiry: secs(now + 28 * DAY) }] },
      [EXPIRED]: { hwid: 'PC-OLD', subscriptions: [] }
    }
  };
}

export const FILE = 'downloads/exile-rr/ExileRR-1.4.zip';

export const catalogWithFile = {
  'exile-rr': {
    name: 'Exile RR', released: true,
    plans: [{ id: '7d', days: 7, price: 14.99 }, { id: '30d', days: 30, price: 29.99 }],
    download: { path: FILE, fileName: 'ExileRR-1.4.zip', version: '1.4', size: 18874368, updatedAt: new Date('2026-12-01T10:00:00Z') }
  },
  'exile-fn': { name: 'Exile FN', released: false, download: { path: 'downloads/exile-fn/x.zip', fileName: 'x.zip' } }
};

export const linked = (uid, extra = {}) => ({
  uid, productId: 'exile-rr', planId: '30d', planDays: 30, source: 'purchase', orderId: null,
  linkedAt: new Date(Date.now() - 3 * DAY), lastResetAt: null, resetCount: 0, ...extra
});
