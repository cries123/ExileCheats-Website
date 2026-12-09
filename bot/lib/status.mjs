/* The live status board and the two webhooks that change it.
   Pure functions: features/status.mjs does the Discord and website calls. */

export const LOGO_URL = 'https://exilecheats.net/assets/logo-emblem.png';
export const STATUS_PAGE = 'https://exilecheats.net/status';

const COLORS = { undetected: 0x22c55e, updating: 0xf59e0b, detected: 0xf04438, unknown: 0x3a3a42 };
const LINES = {
  undetected: { dot: '🟢', label: 'Undetected' },
  updating: { dot: '🟠', label: 'Updating' },
  detected: { dot: '🔴', label: 'Detected' }
};

/* The webhooks' embeds, as the tool and the GitHub Actions workflow send them. */
export const GAME_UPDATED = { title: 'game updated', color: 16711680 };
export const UPDATE_LIVE = { title: 'update live', color: 65280 };

const stamp = (iso, style) => {
  const ms = Date.parse(iso || '');
  return Number.isFinite(ms) ? `<t:${Math.floor(ms / 1000)}:${style}>` : '';
};

/* One line per product, grouped under its game, like
     ROB RUN
     🟢 Exile RR - Undetected - since 24 days ago
   Exile RR follows the shared status; products that aren't out yet show
   their stage. status may be null (nothing saved yet). */
export function boardMessage(status, products) {
  const live = LINES[status && status.cheatStatus] || null;
  const groups = new Map();
  for (const p of products || []) {
    const game = (p.game || p.name || '').trim() || 'Other';
    let line;
    if (p.released) {
      line = live
        ? `${live.dot} **${p.name}** - ${live.label}${status.since ? ` - since ${stamp(status.since, 'R')}` : ''}`
        : `⚪ **${p.name}** - No status yet`;
    } else {
      line = `⚪ **${p.name}** - ${p.stage || 'Coming soon'}`;
    }
    if (!groups.has(game)) groups.set(game, []);
    groups.get(game).push(line);
  }

  const released = (products || []).filter(p => p.released);
  let summary;
  if (!live) summary = 'No status has been posted yet.';
  else if (status.cheatStatus === 'undetected') summary = released.length === 1 ? `${released[0].name} is undetected and ready to use.` : 'Everything is undetected and ready to use.';
  else if (status.cheatStatus === 'updating') summary = 'The game updated. We are updating now: hold off launching until this turns green.';
  else summary = 'Detected. Do not launch until this turns green.';

  return {
    embeds: [{
      color: COLORS[live ? status.cheatStatus : 'unknown'],
      author: { name: 'EXILE CHEATS', icon_url: LOGO_URL, url: 'https://exilecheats.net' },
      title: '📡 Live status',
      thumbnail: { url: LOGO_URL },
      description: [
        summary,
        'This board updates by itself. No cheat is ever risk free, so read the rules before you launch.',
        `Full page: ${STATUS_PAGE}`
      ].join('\n'),
      fields: [...groups].slice(0, 25).map(([name, lines]) => ({ name, value: lines.join('\n').slice(0, 1024) })),
      footer: { text: 'Exile Cheats · last status change', icon_url: LOGO_URL },
      ...(status && status.updatedAt ? { timestamp: status.updatedAt } : {})
    }],
    allowedMentions: { parse: [] }
  };
}

/* Pulls a webhook's ID out of its link (https://discord.com/api/webhooks/ID/TOKEN)
   or takes a bare ID. The token is never kept. */
export function webhookIdFrom(text) {
  const s = String(text || '').trim();
  const m = s.match(/\/webhooks\/(\d{15,22})(?:\/|$)/) || s.match(/^(\d{15,22})$/);
  return m ? m[1] : null;
}

/* What a message in the watched channel asks for, or null.
   msg: { webhookId, channelId, embeds: [{ title, color }] }
   → { cheatStatus, from, kind } | { refused: why } | null */
export function webhookChange(msg, settings) {
  if (!msg || !msg.webhookId || !settings || !settings.statusWatchChannelId) return null;
  if (msg.channelId !== settings.statusWatchChannelId) return null;
  const is = (e, want) => e && String(e.title || '').trim().toLowerCase() === want.title && Number(e.color) === want.color;
  const embeds = msg.embeds || [];

  if (embeds.some(e => is(e, UPDATE_LIVE))) {
    if (!settings.deployWebhookId) return { refused: 'no deploy webhook is set (/setup status)' };
    if (msg.webhookId !== settings.deployWebhookId) return { refused: 'it did not come from the deploy webhook' };
    return { cheatStatus: 'undetected', from: 'updating', kind: 'Update Live' };
  }
  if (embeds.some(e => is(e, GAME_UPDATED))) {
    const allowed = [settings.toolWebhookId, settings.deployWebhookId].filter(Boolean);
    if (settings.toolWebhookId && !allowed.includes(msg.webhookId)) return { refused: 'it did not come from the tool or deploy webhook' };
    return { cheatStatus: 'updating', from: 'undetected', kind: 'Game Updated' };
  }
  return null;
}
