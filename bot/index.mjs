/* ============================================================
   Exile Cheats chat bot. Runs all the time on a small host (see
   bot/README.md). It listens in the staff chat channel's threads and
   hands every staff reply, and every !close, to the website.

   Environment (set on the bot host by the owner, never in the repo):
     DISCORD_BOT_TOKEN        the bot's token (the same bot Netlify uses)
     DISCORD_CHAT_CHANNEL_ID  the staff channel that holds one thread per chat
     CHAT_BOT_SECRET          the same long random value as in Netlify
     SITE_URL                 optional, default https://exilecheats.net
   ============================================================ */
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { eventFor, outcomeFor, sendToSite } from './relay.mjs';

const { DISCORD_BOT_TOKEN, DISCORD_CHAT_CHANNEL_ID, CHAT_BOT_SECRET } = process.env;
const SITE_URL = process.env.SITE_URL || 'https://exilecheats.net';

const missing = ['DISCORD_BOT_TOKEN', 'DISCORD_CHAT_CHANNEL_ID', 'CHAT_BOT_SECRET'].filter(name => !process.env[name]);
if (missing.length) {
  console.error(`Missing settings: ${missing.join(', ')}. Add them on the bot host and restart.`);
  process.exit(1);
}

const client = new Client({
  // Message Content is a privileged intent: switch it on in the Developer Portal (Bot tab).
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
});

client.once(Events.ClientReady, (ready) => {
  console.log(`Chat bot online as ${ready.user.tag}, watching channel ${DISCORD_CHAT_CHANNEL_ID}.`);
});

client.on(Events.MessageCreate, async (message) => {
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
