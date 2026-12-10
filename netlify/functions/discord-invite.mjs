/* GET /discord — sends the visitor to the Discord invite in DISCORD_INVITE.
   Every page links here, so changing the invite is one setting in Netlify
   and no page has to be edited. Without an invite it goes to the forum. */
import { env } from './lib/config.mjs';
import { inviteCode } from './community.mjs';

export default async () => {
  const code = inviteCode(env('DISCORD_INVITE'));
  return new Response(null, {
    status: 302,
    headers: { location: code ? `https://discord.gg/${code}` : '/forum.html', 'cache-control': 'public, max-age=300' }
  });
};

export const config = { path: '/discord' };
