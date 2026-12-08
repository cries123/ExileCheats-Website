/* The review channel: the panel, /feedback, star buttons, the form, the
   cards, and /review remove. The website checks the order, keeps the
   review and makes the discount code (/api/bot-review). */
import { panelMessage, reviewCard, starPicker, reviewModal, thanks, REFUSED, STAR_ID, MODAL_ID, IDS, ORDER_FIELD, TEXT_FIELD } from '../lib/reviews.mjs';
import { messageIdFrom } from '../lib/mod.mjs';

const EPHEMERAL = 64;
const STATS_EVERY_MS = 15 * 60 * 1000;

export function createReviews(state) {
  const queues = new Map();     // guildId → promise: one panel refresh at a time
  const lastCount = new Map();  // guildId → review count the panel shows

  /* Deletes the old panel and posts a new one at the bottom. */
  function refreshPanel(guild, stats) {
    const run = async () => {
      const settings = state.get(guild.id);
      if (!settings || !settings.reviewChannelId) return;
      const channel = await guild.channels.fetch(settings.reviewChannelId).catch(() => null);
      if (!channel) return;
      const s = stats || (await state.site('/api/bot-review', { action: 'stats', guildId: guild.id })).stats;
      if (settings.panelMessageId) {
        const old = await channel.messages.fetch(settings.panelMessageId).catch(() => null);
        if (old) await old.delete().catch(() => {});
      }
      const posted = await channel.send(panelMessage(s, settings.discountPercent));
      await state.save(guild.id, { panelMessageId: posted.id });
      lastCount.set(guild.id, s.count);
    };
    const next = (queues.get(guild.id) || Promise.resolve()).then(run, run).catch(e => {
      console.error('[bot] could not refresh the review panel:', e && e.message ? e.message : e);
    });
    queues.set(guild.id, next);
    return next;
  }

  /* At startup, and every 15 minutes: repost the panel if it's gone or if
     reviews changed outside the bot (an account deleted on the website). */
  async function check(guild, { startup = false } = {}) {
    const settings = state.get(guild.id);
    if (!settings || !settings.reviewChannelId) return;
    try {
      const { stats } = await state.site('/api/bot-review', { action: 'stats', guildId: guild.id });
      let missing = false;
      if (startup) {
        const channel = await guild.channels.fetch(settings.reviewChannelId).catch(() => null);
        missing = !channel || !settings.panelMessageId || !(await channel.messages.fetch(settings.panelMessageId).catch(() => null));
        if (!missing) lastCount.set(guild.id, stats.count);
      }
      if (missing || (lastCount.has(guild.id) && lastCount.get(guild.id) !== stats.count)) await refreshPanel(guild, stats);
    } catch (e) {
      console.error('[bot] could not check the reviews:', e && e.message ? e.message : e);
    }
  }
  const startTimer = (client) => setInterval(() => { for (const guild of client.guilds.cache.values()) check(guild); }, STATS_EVERY_MS);

  async function start(interaction) {
    const settings = state.get(interaction.guildId);
    if (!settings || !settings.reviewChannelId) {
      return interaction.reply({ content: "Reviews aren't set up in this server yet. Ask staff to run /setup reviews.", flags: EPHEMERAL });
    }
    return interaction.reply(starPicker());
  }

  async function pickStars(interaction, n) {
    return interaction.showModal(reviewModal(n));
  }

  async function submit(interaction, n) {
    await interaction.deferReply({ flags: EPHEMERAL });
    const guild = interaction.guild;
    const settings = state.get(guild.id);
    if (!settings || !settings.reviewChannelId) return interaction.editReply("Reviews aren't set up in this server yet.");
    const channel = await guild.channels.fetch(settings.reviewChannelId).catch(() => null);
    if (!channel) return interaction.editReply("The reviews channel can't be found. Ask staff to run /setup reviews again.");

    let result;
    try {
      // No retries: a review must never be sent twice.
      result = await state.site('/api/bot-review', {
        action: 'submit', guildId: guild.id, discordUserId: interaction.user.id,
        discordName: interaction.member?.displayName || interaction.user.username,
        orderId: interaction.fields.getTextInputValue(ORDER_FIELD),
        stars: n, text: interaction.fields.getTextInputValue(TEXT_FIELD)
      }, { retries: 1 });
    } catch (e) {
      return interaction.editReply(e.message);
    }
    if (result.refused) return interaction.editReply(REFUSED[result.refused] || "That review couldn't be saved.");

    try {
      const card = await channel.send(reviewCard(result.review, interaction.user.id));
      await state.site('/api/bot-review', { action: 'attach', orderId: result.review.orderId, messageId: card.id }).catch(() => {});
    } catch (e) {
      console.error('[bot] a review was saved but its card could not be posted:', e && e.message ? e.message : e);
    }
    refreshPanel(guild, result.stats);
    await interaction.editReply(thanks(result.code, result.percent));
    interaction.user.send(thanks(result.code, result.percent)).catch(() => {});   // closed DMs: the reply above is enough
    state.log(guild, { title: 'New review', lines: [`<@${interaction.user.id}> reviewed ${result.review.productName}: ${result.review.stars}/5`] });
  }

  async function remove(interaction) {
    await interaction.deferReply({ flags: EPHEMERAL });
    const link = interaction.options.getString('message');
    const order = interaction.options.getString('order');
    const messageId = link ? messageIdFrom(link) : null;
    if (!messageId && !order) return interaction.editReply('Give the link to the review message, or the order number.');
    const guild = interaction.guild;
    let result;
    try {
      result = await state.site('/api/bot-review', {
        action: 'remove', guildId: guild.id, by: interaction.user.username,
        ...(order ? { orderId: order } : { messageId })
      });
    } catch (e) {
      return interaction.editReply(e.message);
    }
    if (!result.removed) return interaction.editReply("No review matches that. It may already have been removed.");
    const settings = state.get(guild.id);
    if (result.messageId && settings?.reviewChannelId) {
      const channel = await guild.channels.fetch(settings.reviewChannelId).catch(() => null);
      const message = channel ? await channel.messages.fetch(result.messageId).catch(() => null) : null;
      if (message) await message.delete().catch(() => {});
    }
    refreshPanel(guild, result.stats);
    state.log(guild, { title: 'Review removed', lines: [`By <@${interaction.user.id}>`, order ? `Order ${order.toUpperCase()}` : `Message ${messageId}`] });
    return interaction.editReply('Review removed. The reviewer keeps their discount code.');
  }

  /* → true if this interaction was ours. */
  async function route(interaction) {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === 'feedback') { await start(interaction); return true; }
      if (interaction.commandName === 'review') { await remove(interaction); return true; }
      return false;
    }
    if (interaction.isButton()) {
      if (interaction.customId === IDS.start) { await start(interaction); return true; }
      const m = STAR_ID.exec(interaction.customId);
      if (m) { await pickStars(interaction, Number(m[1])); return true; }
      return false;
    }
    if (interaction.isModalSubmit()) {
      const m = MODAL_ID.exec(interaction.customId);
      if (m) { await submit(interaction, Number(m[1])); return true; }
    }
    return false;
  }

  return { route, refreshPanel, check, startTimer };
}
