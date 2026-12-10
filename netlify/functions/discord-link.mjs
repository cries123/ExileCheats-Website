/* POST /api/discord-link — the signed-in customer (confirmed email).
     { action: 'code' }   → { code, expiresAt }   type /link code:… in the Discord server within 10 minutes
     { action: 'unlink' } → { unlinked: true }
   At most 5 codes an hour per account. */
import { handler, fail } from './lib/http.mjs';
import { getDb } from './lib/admin.mjs';
import { consume, HOUR } from './lib/ratelimit.mjs';
import { newLinkCode, unlinkDiscord } from './lib/discord-link.mjs';

export default handler(async ({ body, user }) => {
  const db = getDb();
  if (body.action === 'code') {
    await consume(db, `discordlink_${user.uid}`, {
      kind: 'discord-link', max: 5, windowMs: HOUR,
      message: (wait) => `Too many codes. Try again in ${wait}.`
    });
    return newLinkCode(db, user.uid);
  }
  if (body.action === 'unlink') {
    await unlinkDiscord(db, user.uid);
    return { unlinked: true };
  }
  fail('invalid', 'Unknown action.');
}, { auth: 'verified' });

export const config = { path: '/api/discord-link' };
