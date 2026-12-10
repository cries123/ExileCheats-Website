/* GET /discord — sends the visitor to the Discord invite (DEFAULT_INVITE in
   community.mjs, or DISCORD_INVITE in Netlify). Every page links here, so
   changing the invite never means editing a page. An unusable invite
   setting sends the visitor to the forum instead. */
import { inviteCode, inviteSetting } from './community.mjs';

export default async () => {
  const code = inviteCode(inviteSetting());
  return new Response(null, {
    status: 302,
    headers: { location: code ? `https://discord.gg/${code}` : '/forum.html', 'cache-control': 'public, max-age=300' }
  });
};

export const config = { path: '/discord' };
