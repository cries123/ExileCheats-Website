/* ============================================================
   Exile Cheats — live product status.
   One source of truth: the `site/status` document the admin
   panel writes. Home, Buy now and Status all read it from here.
   ============================================================ */
import { db, doc, onSnapshot } from './firebase.js';

export const STATUS_META = {
  undetected: { label: 'Undetected', cls: 'undetected', sentence: 'Exile RR is undetected' },
  updating:   { label: 'Updating',   cls: 'updating',   sentence: 'Exile RR is updating' },
  detected:   { label: 'Detected',   cls: 'detected',   sentence: 'Exile RR is detected' }
};

const DAY = 86400000;

/* Days undetected counts up on its own from the date the admin panel stored.
   Older saves only have the number that was typed in, so fall back to that. */
export function daysUndetected(status) {
  if (!status || status.cheatStatus !== 'undetected') return null;
  if (status.undetectedSince) {
    const since = new Date(status.undetectedSince).getTime();
    if (!Number.isNaN(since)) return Math.max(0, Math.floor((Date.now() - since) / DAY));
  }
  return typeof status.daysUndetected === 'number' ? status.daysUndetected : null;
}

export function formatUpdated(status) {
  if (!status || !status.updatedAt) return '';
  const d = new Date(status.updatedAt);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/* Calls onChange(status, meta) now and whenever the admin saves a change.
   onError runs if the status can't be read, so pages can say so instead of guessing. */
export function watchStatus(onChange, onError) {
  return onSnapshot(doc(db, 'site', 'status'), (snap) => {
    if (!snap.exists()) { if (onError) onError(); return; }
    const status = snap.data();
    onChange(status, STATUS_META[status.cheatStatus] || null);
  }, () => { if (onError) onError(); });
}
