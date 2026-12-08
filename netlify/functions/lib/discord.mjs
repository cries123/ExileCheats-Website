/* ============================================================
   Exile Cheats — posting live chat into the staff Discord channel.
   Uses Discord's HTTP API with the bot's token; the always-on bot in
   bot/ is what hears staff replies (Netlify functions can't stay
   connected), and it hands them to /api/chat-bot-event.

   Environment (set by the owner in Netlify):
     DISCORD_BOT_TOKEN        the bot's token (same bot as bot/)
     DISCORD_CHAT_CHANNEL_ID  the staff text channel that holds one thread per chat

   Docs: https://discord.com/developers/docs/resources/channel#start-thread-without-message
         https://discord.com/developers/docs/resources/message#create-message
   Customer text is posted with allowed_mentions { parse: [] }, so it can
   never ping @everyone, a role or a person.
   ============================================================ */
import { ApiError } from './errors.mjs';
import { env } from './config.mjs';

const API = 'https://discord.com/api/v10';
const TIMEOUT_MS = 8000;
const PUBLIC_THREAD = 11;
const ARCHIVE_AFTER_MINUTES = 10080; // a week without messages

export const discordConfigured = () => Boolean(env('DISCORD_BOT_TOKEN') && env('DISCORD_CHAT_CHANNEL_ID'));

const failed = () => new ApiError('upstream', "The message was saved, but the team's chat channel couldn't be reached.");

async function request(path, body, method = 'POST') {
  let response;
  try {
    response = await fetch(API + path, {
      method,
      headers: {
        authorization: `Bot ${env('DISCORD_BOT_TOKEN')}`,
        'content-type': 'application/json',
        'user-agent': 'ExileCheatsSite (https://exilecheats.net, 1.0)'
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (e) {
    console.error('[discord] could not reach Discord:', e && e.name ? e.name : e);
    throw failed();
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    console.error(`[discord] ${path.replace(/\d{6,}/g, '…')} answered ${response.status}: ${text.slice(0, 200)}`);
    throw failed();
  }
  if (response.status === 204) return {};
  return response.json().catch(() => ({}));
}

/* Deletes a message the bot posted (a review card). Needs only the token. */
export async function deleteMessage(channelId, messageId) {
  if (!env('DISCORD_BOT_TOKEN')) throw failed();
  return request(`/channels/${channelId}/messages/${messageId}`, undefined, 'DELETE');
}

/* Discord allows 2000 characters a message. */
export const clip = (text, max = 2000) => (text.length > max ? text.slice(0, max - 1) + '…' : text);

export async function startThread(name) {
  const thread = await request(`/channels/${env('DISCORD_CHAT_CHANNEL_ID')}/threads`, {
    name: clip(name, 100),
    type: PUBLIC_THREAD,
    auto_archive_duration: ARCHIVE_AFTER_MINUTES
  });
  if (!thread || typeof thread.id !== 'string') throw failed();
  return thread.id;
}

/* Posting to an archived thread opens it again. */
export function postToThread(threadId, content) {
  return request(`/channels/${threadId}/messages`, {
    content: clip(content),
    allowed_mentions: { parse: [] }
  });
}
