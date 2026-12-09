/* The live status board: one message the bot keeps editing, in the channel
   set with /setup status. It shows the website's one shared status
   (site/status, the same one the website's Status page shows), and the tool
   and deploy webhooks change it:
     "Game Updated" (red)   → Updating
     "Update Live"  (green) → Undetected
   Staff changes made on the dashboard reach the board within REFRESH_MS. */
import { boardMessage, webhookChange } from '../lib/status.mjs';

const REFRESH_MS = 2 * 60 * 1000;

export function createStatus(state) {
  let latest = null;                 // { status, products } from the website
  const shown = new Map();           // guildId → the board JSON last posted
  const queues = new Map();          // guildId → promise, so edits never overlap

  async function fetchStatus() {
    latest = await state.site('/api/bot-status', { action: 'get' });
    return latest;
  }

  /* Edits the board, or posts it if it's missing. force: edit even if unchanged. */
  function refresh(guild, { force = false } = {}) {
    const run = async () => {
      const settings = state.get(guild.id);
      if (!settings || !settings.statusChannelId) return;
      if (!latest) await fetchStatus();
      const message = boardMessage(latest.status, latest.products);
      const json = JSON.stringify(message);
      if (!force && shown.get(guild.id) === json) return;
      const channel = await guild.channels.fetch(settings.statusChannelId).catch(() => null);
      if (!channel) return;
      const old = settings.statusMessageId ? await channel.messages.fetch(settings.statusMessageId).catch(() => null) : null;
      if (old) await old.edit(message);
      else {
        const posted = await channel.send(message);
        await state.save(guild.id, { statusMessageId: posted.id });
      }
      shown.set(guild.id, json);
    };
    const next = (queues.get(guild.id) || Promise.resolve()).then(run, run).catch(e => {
      console.error('[bot] could not update the status board:', e && e.message ? e.message : e);
    });
    queues.set(guild.id, next);
    return next;
  }

  async function refreshAll(client, opts) {
    try { await fetchStatus(); } catch (e) {
      console.error('[bot] could not read the status:', e && e.message ? e.message : e);
      return;
    }
    for (const guild of client.guilds.cache.values()) await refresh(guild, opts);
  }

  const startTimer = (client) => setInterval(() => { refreshAll(client); }, REFRESH_MS);

  /* A message in the watched channel. Returns true if it was a status webhook. */
  async function onMessage(message, client) {
    if (!message.guild || !message.webhookId) return false;
    const settings = state.get(message.guild.id);
    const change = webhookChange({
      webhookId: message.webhookId,
      channelId: message.channelId,
      embeds: message.embeds.map(e => ({ title: e.title, color: e.color }))
    }, settings);
    if (!change) return false;

    if (change.refused) {
      await state.log(message.guild, { title: 'Status webhook ignored', lines: [`A status message in <#${message.channelId}> was ignored: ${change.refused}.`, message.url] });
      return true;
    }
    // Many customers' tools may report the same game update: once the board
    // already shows it, there's nothing to ask the website.
    if (latest && latest.status && latest.status.cheatStatus === change.cheatStatus) return true;

    const result = await state.site('/api/bot-status', { action: 'set', cheatStatus: change.cheatStatus, from: change.from, by: `Discord: ${change.kind}` });
    if (latest) latest.status = result.status;
    else await fetchStatus();
    if (result.changed) {
      await state.log(message.guild, { title: 'Status changed', lines: [`**${change.kind}** → Exile RR is now **${change.cheatStatus === 'updating' ? 'Updating' : 'Undetected'}** (website and board).`, message.url] });
      for (const guild of client.guilds.cache.values()) await refresh(guild);
    }
    return true;
  }

  return { refresh, refreshAll, startTimer, onMessage, fetchStatus };
}
