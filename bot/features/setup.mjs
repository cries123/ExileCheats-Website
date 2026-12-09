/* /setup and /help. Settings are kept on the website (/api/bot-settings). */
import { helpMessage } from '../lib/help.mjs';
import { parseDuration, formatDuration, MINUTE } from '../lib/duration.mjs';
import { webhookIdFrom } from '../lib/status.mjs';

const EPHEMERAL = 64;
const ALL_PERMS = ['Administrator', 'ModerateMembers', 'KickMembers', 'ManageChannels', 'ManageMessages', 'ManageGuild'];

export function createSetup(state, reviews, status) {
  function show(settings) {
    const ch = (id) => (id ? `<#${id}>` : 'not set');
    return [
      `**Reviews channel:** ${ch(settings.reviewChannelId)}`,
      `**Reviewer discount:** ${settings.discountPercent}%`,
      `**Auto role:** ${settings.autoRoleId ? `<@&${settings.autoRoleId}>` : 'off'}`,
      `**Log channel:** ${ch(settings.logChannelId)}`,
      `**Default lock time:** ${formatDuration(settings.defaultLockMinutes * MINUTE)}`,
      `**Status board:** ${ch(settings.statusChannelId)}`,
      `**Status webhooks post in:** ${ch(settings.statusWatchChannelId)}`,
      `**Deploy webhook:** ${settings.deployWebhookId ? '`' + settings.deployWebhookId + '`' : 'not set (Update Live is ignored)'}`,
      `**Tool webhook:** ${settings.toolWebhookId ? '`' + settings.toolWebhookId + '`' : 'any webhook in that channel'}`
    ].join('\n');
  }

  async function setup(interaction) {
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    await interaction.deferReply({ flags: EPHEMERAL });
    let changes;
    let note = '';
    if (sub === 'show') {
      const settings = state.get(guild.id) || await state.load(guild.id);
      return interaction.editReply({ content: show(settings), allowedMentions: { parse: [] } });
    }
    if (sub === 'reviews') {
      const channel = interaction.options.getChannel('channel', true);
      const me = guild.members.me;
      const perms = channel.permissionsFor(me);
      if (!perms || !perms.has(['ViewChannel', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory'])) {
        return interaction.editReply(`I can't post in <#${channel.id}>. Give me View Channel, Send Messages, Embed Links and Read Message History there, then try again.`);
      }
      const before = state.get(guild.id);
      if (before?.panelMessageId && before.reviewChannelId && before.reviewChannelId !== channel.id) {
        const old = await guild.channels.fetch(before.reviewChannelId).catch(() => null);
        const panel = old ? await old.messages.fetch(before.panelMessageId).catch(() => null) : null;
        if (panel) await panel.delete().catch(() => {});
      }
      changes = { reviewChannelId: channel.id };
      const discount = interaction.options.getInteger('discount');
      if (discount !== null) changes.discountPercent = discount;
      note = ' The panel is posted there. Make the channel read-only for members: they review with the button or /feedback.';
    }
    if (sub === 'autorole') {
      const role = interaction.options.getRole('role');
      if (role && (role.managed || role.id === guild.id)) return interaction.editReply("That role can't be given out by a bot.");
      if (role && role.position >= guild.members.me.roles.highest.position) {
        return interaction.editReply(`Move my role above ${role.name} in Server Settings → Roles first, or I can't give it out.`);
      }
      changes = { autoRoleId: role ? role.id : null };
      note = role ? ' Turn off Dyno\'s auto role for this role so members don\'t get it twice.' : '';
    }
    if (sub === 'log') {
      const channel = interaction.options.getChannel('channel');
      changes = { logChannelId: channel ? channel.id : null };
    }
    if (sub === 'status') {
      const channel = interaction.options.getChannel('channel', true);
      const perms = channel.permissionsFor(guild.members.me);
      if (!perms || !perms.has(['ViewChannel', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory'])) {
        return interaction.editReply(`I can't post in <#${channel.id}>. Give me View Channel, Send Messages, Embed Links and Read Message History there, then try again.`);
      }
      const watch = interaction.options.getChannel('webhooks');
      if (watch) {
        const wp = watch.permissionsFor(guild.members.me);
        if (!wp || !wp.has(['ViewChannel', 'ReadMessageHistory'])) {
          return interaction.editReply(`I can't read <#${watch.id}>. Give me View Channel and Read Message History there, then try again.`);
        }
      }
      changes = { statusChannelId: channel.id };
      if (watch) changes.statusWatchChannelId = watch.id;
      for (const [option, field] of [['deploy-webhook', 'deployWebhookId'], ['tool-webhook', 'toolWebhookId']]) {
        const raw = interaction.options.getString(option);
        if (raw === null) continue;
        const id = webhookIdFrom(raw);
        if (!id) return interaction.editReply(`The ${option} isn't a webhook link or ID. Copy it from the channel's Integrations → Webhooks.`);
        changes[field] = id;
      }
      const before = state.get(guild.id);
      if (before?.statusMessageId && before.statusChannelId && before.statusChannelId !== channel.id) {
        const old = await guild.channels.fetch(before.statusChannelId).catch(() => null);
        const board = old ? await old.messages.fetch(before.statusMessageId).catch(() => null) : null;
        if (board) await board.delete().catch(() => {});
        changes.statusMessageId = null;
      }
      note = ' The board is posted there and keeps itself up to date. Make that channel read-only for members.';
    }
    if (sub === 'lock-time') {
      const ms = parseDuration(interaction.options.getString('duration', true));
      if (!ms) return interaction.editReply('Write the time like 30m, 2h or 1d (from 1 minute to 28 days).');
      changes = { defaultLockMinutes: Math.round(ms / MINUTE) };
    }
    const settings = await state.save(guild.id, changes);
    if (sub === 'reviews') await reviews.refreshPanel(guild);
    if (sub === 'status') { await status.fetchStatus(); await status.refresh(guild, { force: true }); }
    return interaction.editReply({ content: `Saved.${note}\n\n${show(settings)}`, allowedMentions: { parse: [] } });
  }

  async function help(interaction) {
    const settings = state.get(interaction.guildId) || {};
    const perms = new Set(ALL_PERMS.filter(p => interaction.memberPermissions?.has(p)));
    return interaction.reply(helpMessage({ perms, percent: settings.discountPercent || 10, reviewChannelId: settings.reviewChannelId }));
  }

  async function route(interaction) {
    if (!interaction.isChatInputCommand()) return false;
    if (interaction.commandName === 'setup') { await setup(interaction); return true; }
    if (interaction.commandName === 'help') { await help(interaction); return true; }
    return false;
  }

  return { route };
}
