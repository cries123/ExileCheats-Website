/* What the bot remembers while it runs: each server's settings and its
   locks, loaded from the website at startup (the website is where they
   are kept, so a restart loses nothing). */
import { callSite, unwrap } from '../lib/site.mjs';

export function createState({ siteUrl, secret }) {
  const settings = new Map();   // guildId → settings
  const locks = new Map();      // `${guildId}_${channelId}` → lock

  const site = async (path, body, opts = {}) => unwrap(await callSite(path, body, { siteUrl, secret, ...opts }));

  async function load(guildId) {
    const data = await site('/api/bot-settings', { action: 'get', guildId });
    settings.set(guildId, data.settings);
    for (const key of [...locks.keys()]) if (key.startsWith(guildId + '_')) locks.delete(key);
    for (const lock of data.locks) locks.set(`${guildId}_${lock.channelId}`, { ...lock, guildId });
    return data.settings;
  }

  async function save(guildId, changes) {
    const data = await site('/api/bot-settings', { action: 'save', guildId, changes });
    settings.set(guildId, data.settings);
    return data.settings;
  }

  const get = (guildId) => settings.get(guildId) || null;

  /* Posts a line in the server's log channel, if one is set. Never throws. */
  async function log(guild, { title, lines }) {
    const id = get(guild.id)?.logChannelId;
    if (!id) return;
    try {
      const channel = await guild.channels.fetch(id);
      await channel.send({ embeds: [{ color: 0x3a3a42, title, description: lines.filter(Boolean).join('\n'), timestamp: new Date().toISOString() }], allowedMentions: { parse: [] } });
    } catch (e) {
      console.error('[bot] could not write to the log channel:', e && e.message ? e.message : e);
    }
  }

  return { site, load, save, get, locks, log };
}
