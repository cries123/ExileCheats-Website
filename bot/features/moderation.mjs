/* /mute, /unmute, /kick, /lock, /unlock and the auto role. Locks are
   saved on the website so they still end on time after a restart. */
import { refusal, lockPlan, lockedEdit, restoreEdit } from '../lib/mod.mjs';
import { parseDuration, formatDuration, MINUTE } from '../lib/duration.mjs';

const EPHEMERAL = 64;
const TICK_MS = 30 * 1000;
const when = (date) => `<t:${Math.floor(date.getTime() / 1000)}:f>`;

export function createModeration(state) {
  const topOf = (member) => (member ? member.roles.highest.position : 0);

  async function target(interaction) {
    const user = interaction.options.getUser('member', true);
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) return { error: "They aren't in this server." };
    const guild = interaction.guild;
    const me = guild.members.me;
    const reason = refusal({
      callerId: interaction.user.id, targetId: member.id, ownerId: guild.ownerId, botId: me.id,
      callerTop: topOf(interaction.member), targetTop: topOf(member), botTop: topOf(me)
    });
    return reason ? { error: reason } : { member };
  }

  async function mute(interaction) {
    const { member, error } = await target(interaction);
    if (error) return interaction.reply({ content: error, flags: EPHEMERAL });
    const ms = parseDuration(interaction.options.getString('duration', true));
    if (!ms) return interaction.reply({ content: 'Write the time like 10m, 2h or 3d (from 1 minute to 28 days).', flags: EPHEMERAL });
    const reason = interaction.options.getString('reason') || '';
    await member.timeout(ms, reason || undefined);
    state.log(interaction.guild, { title: 'Muted', lines: [`<@${member.id}> for ${formatDuration(ms)} by <@${interaction.user.id}>`, reason && `Reason: ${reason}`] });
    return interaction.reply({ content: `Muted ${member.displayName} for ${formatDuration(ms)}.`, flags: EPHEMERAL });
  }

  async function unmute(interaction) {
    const { member, error } = await target(interaction);
    if (error) return interaction.reply({ content: error, flags: EPHEMERAL });
    if (!member.isCommunicationDisabled()) return interaction.reply({ content: `${member.displayName} isn't muted.`, flags: EPHEMERAL });
    await member.timeout(null);
    state.log(interaction.guild, { title: 'Unmuted', lines: [`<@${member.id}> by <@${interaction.user.id}>`] });
    return interaction.reply({ content: `Unmuted ${member.displayName}.`, flags: EPHEMERAL });
  }

  async function kick(interaction) {
    const { member, error } = await target(interaction);
    if (error) return interaction.reply({ content: error, flags: EPHEMERAL });
    if (!member.kickable) return interaction.reply({ content: "I can't kick them. Check my role is above theirs and has Kick Members.", flags: EPHEMERAL });
    const reason = interaction.options.getString('reason') || '';
    await member.kick(reason || undefined);
    state.log(interaction.guild, { title: 'Kicked', lines: [`${member.user.tag} (<@${member.id}>) by <@${interaction.user.id}>`, reason && `Reason: ${reason}`] });
    return interaction.reply({ content: `Kicked ${member.displayName}.`, flags: EPHEMERAL });
  }

  async function applyLock(channel, { until, reason, by }) {
    const guild = channel.guild;
    const key = `${guild.id}_${channel.id}`;
    const existing = state.locks.get(key);
    // Locked already: keep what it was before the first lock, change only the time.
    const previous = existing ? existing.previous : lockPlan({
      everyoneId: guild.id,
      overwrites: [...channel.permissionOverwrites.cache.values()].map(o => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield })),
      rolePermissions: new Map([...guild.roles.cache.values()].map(r => [r.id, r.permissions.bitfield])),
      keep: new Set(guild.members.me.roles.cache.keys())
    });
    if (!existing) {
      for (const roleId of Object.keys(previous)) await channel.permissionOverwrites.edit(roleId, lockedEdit(), { reason: `Locked by ${by}` });
    }
    const lock = { guildId: guild.id, channelId: channel.id, until: until ? until.toISOString() : null, reason, by, previous };
    await state.site('/api/bot-settings', { action: 'lock', ...lock });
    state.locks.set(key, lock);
    return existing;
  }

  async function removeLock(guild, channelId, lock) {
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (channel) {
      for (const [roleId, before] of Object.entries(lock.previous || {})) {
        if (roleId !== guild.id && !guild.roles.cache.has(roleId)) continue;   // role deleted since
        await channel.permissionOverwrites.edit(roleId, restoreEdit(before), { reason: 'Unlocked' }).catch(e => {
          console.error('[bot] could not restore a permission:', e && e.message ? e.message : e);
        });
      }
    }
    await state.site('/api/bot-settings', { action: 'unlock', guildId: guild.id, channelId });
    state.locks.delete(`${guild.id}_${channelId}`);
    return channel;
  }

  async function lock(interaction) {
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    if (!channel || !channel.permissionOverwrites) return interaction.reply({ content: "That channel can't be locked.", flags: EPHEMERAL });
    const text = (interaction.options.getString('duration') || '').trim().toLowerCase();
    let until = null;
    if (text !== 'forever') {
      const ms = text ? parseDuration(text) : (state.get(interaction.guildId)?.defaultLockMinutes || 60) * MINUTE;
      if (!ms) return interaction.reply({ content: 'Write the time like 30m, 2h or 1d (up to 28 days), or "forever".', flags: EPHEMERAL });
      until = new Date(Date.now() + ms);
    }
    const reason = interaction.options.getString('reason') || '';
    await interaction.deferReply({ flags: EPHEMERAL });
    const untilText = until ? `until ${when(until)}` : 'until a moderator unlocks it';
    // The notice goes first: once locked, the bot may not be able to post.
    const notice = await channel.send({ content: `🔒 This channel is locked ${untilText}.${reason ? ` Reason: ${reason}` : ''}`, allowedMentions: { parse: [] } }).catch(() => null);
    let wasLocked;
    try {
      wasLocked = await applyLock(channel, { until, reason, by: interaction.user.username });
    } catch (e) {
      if (notice) await notice.delete().catch(() => {});
      throw e;
    }
    state.log(interaction.guild, { title: wasLocked ? 'Lock changed' : 'Channel locked', lines: [`<#${channel.id}> ${untilText} by <@${interaction.user.id}>`, reason && `Reason: ${reason}`] });
    return interaction.editReply(`${wasLocked ? 'Lock updated' : 'Locked'}: <#${channel.id}> ${untilText}.`);
  }

  async function unlock(interaction) {
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    const existing = state.locks.get(`${interaction.guildId}_${channel.id}`);
    if (!existing) return interaction.reply({ content: `<#${channel.id}> isn't locked by me.`, flags: EPHEMERAL });
    await interaction.deferReply({ flags: EPHEMERAL });
    await removeLock(interaction.guild, channel.id, existing);
    await channel.send({ content: '🔓 This channel is unlocked.', allowedMentions: { parse: [] } }).catch(() => {});
    state.log(interaction.guild, { title: 'Channel unlocked', lines: [`<#${channel.id}> by <@${interaction.user.id}>`] });
    return interaction.editReply(`Unlocked <#${channel.id}>.`);
  }

  /* Every 30 seconds, and once at startup: end locks whose time is up. */
  async function sweep(client) {
    const now = Date.now();
    for (const lock of [...state.locks.values()]) {
      if (!lock.until || Date.parse(lock.until) > now) continue;
      const guild = client.guilds.cache.get(lock.guildId);
      if (!guild) continue;
      try {
        const channel = await removeLock(guild, lock.channelId, lock);
        if (channel) await channel.send({ content: '🔓 The lock time is up. This channel is unlocked.', allowedMentions: { parse: [] } }).catch(() => {});
        state.log(guild, { title: 'Lock ended', lines: [channel ? `<#${lock.channelId}>` : `A deleted channel (${lock.channelId})`] });
      } catch (e) {
        console.error('[bot] could not end a lock:', e && e.message ? e.message : e);
      }
    }
  }
  const startTimer = (client) => setInterval(() => { sweep(client); }, TICK_MS);

  async function autoRole(member) {
    const roleId = state.get(member.guild.id)?.autoRoleId;
    if (!roleId || member.user.bot) return;
    try {
      await member.roles.add(roleId, 'Auto role');
    } catch (e) {
      state.log(member.guild, { title: 'Auto role failed', lines: [`Couldn't give <@&${roleId}> to <@${member.id}>. Check my role is above it and has Manage Roles.`] });
    }
  }

  const COMMANDS = { mute, unmute, kick, lock, unlock };
  async function route(interaction) {
    if (!interaction.isChatInputCommand() || !COMMANDS[interaction.commandName]) return false;
    await COMMANDS[interaction.commandName](interaction);
    return true;
  }

  return { route, sweep, startTimer, autoRole };
}
