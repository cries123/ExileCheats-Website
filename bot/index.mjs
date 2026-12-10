/* ============================================================
   Exile Cheats bot. Runs all the time on a small host (see bot/README.md).
   - Live chat: relays staff replies in the chat channel's threads, and
     !close, to the website.
   - Reviews: the panel and /feedback; the website checks the order and
     makes the reviewer's discount code.
   - Moderation: /mute, /unmute, /kick, /lock, /unlock, auto role, a log.
   - Live status board: kept in sync with the website's status; the tool's
     "Game Updated" and the deploy's "Update Live" webhooks change it.
   - /setup and /help.

   Environment (set on the bot host by the owner, never in the repo):
     DISCORD_BOT_TOKEN        the bot's token (the same bot Netlify uses)
     DISCORD_CHAT_CHANNEL_ID  the staff channel that holds one thread per chat
     CHAT_BOT_SECRET          the same long random value as in Netlify
     SITE_URL                 optional, default https://exilecheats.net
   ============================================================ */
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { eventFor, outcomeFor, sendToSite } from './relay.mjs';
import { COMMANDS } from './commands.mjs';
import { createState } from './features/state.mjs';
import { createReviews } from './features/reviews.mjs';
import { createModeration } from './features/moderation.mjs';
import { createSetup } from './features/setup.mjs';
import { createStatus } from './features/status.mjs';
import { createLink } from './features/link.mjs';

const { DISCORD_BOT_TOKEN, DISCORD_CHAT_CHANNEL_ID, CHAT_BOT_SECRET } = process.env;
const SITE_URL = process.env.SITE_URL || 'https://exilecheats.net';

const missing = ['DISCORD_BOT_TOKEN', 'DISCORD_CHAT_CHANNEL_ID', 'CHAT_BOT_SECRET'].filter(name => !process.env[name]);
if (missing.length) {
  console.error(`Missing settings: ${missing.join(', ')}. Add them on the bot host and restart.`);
  process.exit(1);
}

const client = new Client({
  // Message Content and Server Members are privileged intents: switch both
  // on in the Developer Portal (Bot tab).
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers]
});

const state = createState({ siteUrl: SITE_URL, secret: CHAT_BOT_SECRET });
const reviews = createReviews(state);
const link = createLink(state);
const moderation = createModeration(state);
const status = createStatus(state);
const setup = createSetup(state, reviews, status);

/* Commands, settings and saved locks for one server. */
async function prepare(guild) {
  try {
    await guild.commands.set(COMMANDS);
  } catch (e) {
    console.error(`[bot] could not register commands in ${guild.name}:`, e && e.message ? e.message : e);
  }
  await loadSettings(guild);
}

/* The website may still be deploying when the bot starts (both deploy from
   the same push), so keep trying every 30 seconds until it answers. */
const RETRY_MS = 30 * 1000;
async function loadSettings(guild, attempt = 1) {
  try {
    await state.load(guild.id);
    if (attempt > 1) console.log(`[bot] loaded the settings for ${guild.name} on try ${attempt}.`);
    await reviews.check(guild, { startup: true });
    await moderation.sweep(client);
    await status.refresh(guild);
  } catch (e) {
    // Only an unreachable site gets better by waiting; a wrong secret needs the owner.
    if (!e || e.code !== 'unreachable') {
      console.error(`[bot] the website refused the settings for ${guild.name}:`, e && e.message ? e.message : e);
      return;
    }
    console.error(`[bot] could not load the settings for ${guild.name} (try ${attempt}, trying again in 30 seconds):`, e.message);
    setTimeout(() => { if (client.guilds.cache.has(guild.id)) loadSettings(guild, attempt + 1); }, RETRY_MS);
  }
}

client.once(Events.ClientReady, async (ready) => {
  console.log(`Chat bot online as ${ready.user.tag}, watching channel ${DISCORD_CHAT_CHANNEL_ID}.`);
  for (const guild of ready.guilds.cache.values()) await prepare(guild);
  await moderation.sweep(ready);
  moderation.startTimer(ready);
  reviews.startTimer(ready);
  status.startTimer(ready);
});
client.on(Events.GuildCreate, (guild) => { prepare(guild); });
client.on(Events.GuildMemberAdd, (member) => { moderation.autoRole(member); });

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.inGuild()) {
    if (interaction.isRepliable()) await interaction.reply({ content: 'Use me inside the Exile Cheats server.', flags: 64 }).catch(() => {});
    return;
  }
  try {
    // Settings missing (the website was unreachable at startup): try again now.
    if (!state.get(interaction.guildId)) await state.load(interaction.guildId).catch(() => {});
    if (await link.route(interaction)) return;
    if (await reviews.route(interaction)) return;
    if (await moderation.route(interaction)) return;
    await setup.route(interaction);
  } catch (e) {
    console.error('[bot] a command failed:', e && e.message ? e.message : e);
    const text = e && e.code === 50013
      ? "I don't have permission to do that. Check my role's permissions and that it's above the roles involved."
      : (e && typeof e.code === 'string' && e.message ? e.message : 'Something went wrong. Try again in a minute.');   // site answers carry a word code
    const reply = { content: text, flags: 64 };
    if (interaction.deferred || interaction.replied) await interaction.editReply(text).catch(() => {});
    else if (interaction.isRepliable()) await interaction.reply(reply).catch(() => {});
  }
});

client.on(Events.MessageCreate, async (message) => {
  if (message.webhookId) {
    try {
      if (await status.onMessage(message, client)) return;
    } catch (e) {
      console.error('[bot] could not handle a status webhook:', e && e.message ? e.message : e);
      return;
    }
  }
  const channel = message.channel;
  const event = eventFor({
    authorIsBot: message.author.bot,
    authorId: message.author.id,
    isThread: typeof channel.isThread === 'function' && channel.isThread(),
    parentId: channel.parentId,
    threadId: channel.id,
    id: message.id,
    content: message.content,
    hasAttachments: message.attachments.size > 0
  }, DISCORD_CHAT_CHANNEL_ID);
  if (!event) return;

  try {
    if (event.note) { await message.reply({ content: event.note, allowedMentions: { repliedUser: false } }); return; }
    const result = await sendToSite(event, { siteUrl: SITE_URL, secret: CHAT_BOT_SECRET });
    const outcome = outcomeFor(event, result);
    if (outcome.react) await message.react(outcome.react).catch(() => {});
    if (outcome.reply) await message.reply({ content: outcome.reply, allowedMentions: { repliedUser: false } });
    if (!result || result.ok === false) console.error('[bot] the site refused or was unreachable:', result && result.code);
  } catch (e) {
    console.error('[bot] could not handle a message:', e && e.message ? e.message : e);
  }
});

const stop = () => { client.destroy().finally(() => process.exit(0)); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

client.login(DISCORD_BOT_TOKEN);
