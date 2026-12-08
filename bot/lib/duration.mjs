/* Durations typed in commands: 10m, 2h, 3d, 1d12h, 90m. From one minute
   to 28 days (Discord's longest timeout). */
export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const MAX = 28 * DAY;
const UNIT = { m: MINUTE, h: HOUR, d: DAY, w: 7 * DAY };

/* → milliseconds, or null when it isn't a duration in range. */
export function parseDuration(text) {
  const clean = String(text ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!/^(\d{1,4}[mhdw])+$/.test(clean)) return null;
  let total = 0;
  for (const [, n, unit] of clean.matchAll(/(\d{1,4})([mhdw])/g)) total += Number(n) * UNIT[unit];
  return total >= MINUTE && total <= MAX ? total : null;
}

/* 5400000 → "1 hour 30 minutes". */
export function formatDuration(ms) {
  const parts = [];
  let left = Math.round(ms / MINUTE) * MINUTE;
  for (const [size, name] of [[DAY, 'day'], [HOUR, 'hour'], [MINUTE, 'minute']]) {
    const n = Math.floor(left / size);
    if (n) parts.push(`${n} ${name}${n === 1 ? '' : 's'}`);
    left -= n * size;
  }
  return parts.join(' ') || '0 minutes';
}
