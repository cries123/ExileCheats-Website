/* ============================================================
   Exile Cheats chat bot — what to do with a message in Discord.
   Kept apart from discord.js so it can be tested (bot/relay.test.mjs).
   All the real decisions (is this person staff? which customer?) are
   made by the website at /api/chat-bot-event; this only relays.
   ============================================================ */
export const NOTE_PREFIX = '//';
const CLOSE = /^!close\b/i;
const RETRIES = 3;

/* → null (ignore it), { note: text } (tell staff something here), or an event for the site. */
export function eventFor(message, chatChannelId) {
  if (message.authorIsBot) return null;
  if (!message.isThread || message.parentId !== chatChannelId) return null;
  const text = String(message.content || '').trim();
  if (text.startsWith(NOTE_PREFIX)) return null;   // a note between staff: stays in Discord
  if (CLOSE.test(text)) return { type: 'close', threadId: message.threadId, discordUserId: message.authorId };
  if (!text) {
    return message.hasAttachments
      ? { note: 'Only text reaches the customer. Paste a link to the picture or file instead.' }
      : null;
  }
  return { type: 'message', threadId: message.threadId, messageId: message.id, discordUserId: message.authorId, body: text.slice(0, 2000) };
}

/* What the bot shows in Discord after the site answers. */
export function outcomeFor(event, result) {
  if (!result || result.ok === false) return { react: '⚠️', reply: 'The website didn’t take that. Try again in a minute; if it keeps happening, check the bot’s settings.' };
  if (result.accepted) return event.type === 'close'
    ? { react: '🔒', reply: 'Ticket closed. If the customer writes again, it starts a new ticket in a new thread.' }
    : { react: '✅' };
  if (result.reason === 'not-staff') return { react: '⛔', reply: 'Not sent. Only staff whose Discord ID is linked on the Staff page, and who can answer live chat, can reply. Start a message with // to leave a note for other staff instead.' };
  if (result.reason === 'no-chat') return { react: '❓', reply: 'Not sent. This ticket has ended; if the customer wrote again, it’s in a newer thread for them.' };
  return { react: '⚠️' };
}

/* POSTs the event to the site, retrying network failures and 5xx answers. */
export async function sendToSite(event, { siteUrl, secret, fetchImpl = fetch, wait = (ms) => new Promise(r => setTimeout(r, ms)) }) {
  let last = null;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    try {
      const response = await fetchImpl(`${siteUrl.replace(/\/$/, '')}/api/chat-bot-event`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-chat-bot-secret': secret },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(10000)
      });
      const data = await response.json().catch(() => null);
      if (response.status < 500) return data;
      last = data;
    } catch (e) {
      last = null;
    }
    await wait(1000 * 2 ** attempt);
  }
  return last;
}
