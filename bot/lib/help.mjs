/* /help: what everyone can do, plus the staff commands the asker's
   Discord permissions allow. perms is a Set of permission names. */
import { BRAND_RED } from './reviews.mjs';

const STAFF = [
  { need: 'ModerateMembers', lines: ['`/mute member duration reason`: time someone out (like 10m, 2h, 3d; up to 28 days).', '`/unmute member`: end a timeout early.'] },
  { need: 'KickMembers', lines: ['`/kick member reason`: remove someone from the server. They can rejoin with an invite.'] },
  { need: 'ManageChannels', lines: ['`/lock channel duration reason`: stop members posting. Leave the time out for the default, or type `forever` to lock until `/unlock`.', '`/unlock channel`: open it again.'] },
  { need: 'ManageMessages', lines: ['`/review remove`: take down a review by its message link or order number (for spam or abuse only, never for a low rating).'] },
  { need: 'ManageGuild', lines: ['`/setup show`: see the current settings.', '`/setup reviews`, `/setup status`, `/setup autorole`, `/setup log`, `/setup lock-time`: change them.'] }
];

export function helpMessage({ perms, percent, reviewChannelId }) {
  const where = reviewChannelId ? `<#${reviewChannelId}>` : 'the reviews channel';
  const fields = [
    {
      name: 'Leave a review',
      value: [
        `Press **Send review** in ${where}, or type \`/feedback\` in any channel.`,
        'Pick your stars, then enter your order number and your review. The order number looks like `EX-XXXXXXXX` and is in your purchase email and on your dashboard at exilecheats.net.',
        `Every review, good or bad, gets you a **${percent}% off** code for your next order. Only you see the code.`
      ].join('\n')
    },
    { name: 'Need help with an order?', value: 'Use the live chat on exilecheats.net (sign in first), or the support section of the forum.' }
  ];
  const staff = STAFF.filter(s => perms.has(s.need) || perms.has('Administrator')).flatMap(s => s.lines);
  if (staff.length) fields.push({ name: 'Staff commands', value: staff.join('\n') });
  return {
    embeds: [{ color: BRAND_RED, title: 'Exile bot help', fields }],
    flags: 64,
    allowedMentions: { parse: [] }
  };
}
