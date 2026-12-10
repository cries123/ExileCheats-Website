/* POST /api/bot-link — for the Discord bot only (header x-chat-bot-secret).
     { code, discordUserId, discordName } → { linked: true, uid, name } | { refused: 'expired' }
   What /link code:… does in the Discord server. */
import { handler } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { requireBot, discordId } from './lib/bot.mjs';
import { redeemLinkCode } from './lib/discord-link.mjs';

export default handler(async ({ body, request }) => {
  requireBot(request);
  const discordUserId = discordId(body.discordUserId, 'The member');
  return redeemLinkCode(getDb(), { code: body.code, discordUserId, discordName: body.discordName });
}, { auth: 'none' });

export const config = { path: '/api/bot-link' };
