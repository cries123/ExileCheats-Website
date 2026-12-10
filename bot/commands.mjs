/* The slash commands, registered in each server the bot is in.
   default_member_permissions decides who sees each one; the server owner
   can change that in Server Settings → Integrations → the bot. */
const SUB = 1;
const STRING = 3;
const INTEGER = 4;
const USER = 6;
const CHANNEL = 7;
const ROLE = 8;
const TEXT_CHANNELS = [0, 5];   // text and announcement channels

const perm = (...bits) => bits.reduce((a, b) => a | (1n << BigInt(b)), 0n).toString();
const P = { kick: perm(1), manageChannels: perm(4), manageGuild: perm(5), manageMessages: perm(13), moderate: perm(40) };

const member = (description) => ({ type: USER, name: 'member', description, required: true });
const reason = { type: STRING, name: 'reason', description: 'Why (shown in the log)', max_length: 300 };

export const COMMANDS = [
  { name: 'help', description: 'What this bot can do and how to leave a review' },
  { name: 'feedback', description: 'Review a product you bought and get a discount code' },
  { name: 'link', description: 'Link this Discord account to your Exile Cheats account', dm_permission: false, options: [{ type: STRING, name: 'code', description: 'The code from your profile on the site', required: true, max_length: 12 }] },
  {
    name: 'mute', description: 'Time a member out', default_member_permissions: P.moderate, dm_permission: false,
    options: [member('Who to mute'), { type: STRING, name: 'duration', description: 'How long, like 10m, 2h, 3d (up to 28d)', required: true, max_length: 20 }, reason]
  },
  { name: 'unmute', description: 'End a timeout early', default_member_permissions: P.moderate, dm_permission: false, options: [member('Who to unmute')] },
  { name: 'kick', description: 'Remove a member from the server', default_member_permissions: P.kick, dm_permission: false, options: [member('Who to kick'), reason] },
  {
    name: 'lock', description: 'Stop members posting in a channel', default_member_permissions: P.manageChannels, dm_permission: false,
    options: [
      { type: CHANNEL, name: 'channel', description: 'Which channel (default: this one)', channel_types: TEXT_CHANNELS },
      { type: STRING, name: 'duration', description: 'How long, like 30m or 2h; "forever" until /unlock; blank for the default', max_length: 20 },
      reason
    ]
  },
  {
    name: 'unlock', description: 'Let members post in a locked channel again', default_member_permissions: P.manageChannels, dm_permission: false,
    options: [{ type: CHANNEL, name: 'channel', description: 'Which channel (default: this one)', channel_types: TEXT_CHANNELS }]
  },
  {
    name: 'review', description: 'Manage reviews', default_member_permissions: P.manageMessages, dm_permission: false,
    options: [{
      type: SUB, name: 'remove', description: 'Take down a review (spam or abuse only, never for a low rating)',
      options: [
        { type: STRING, name: 'message', description: 'Link to the review message', max_length: 200 },
        { type: STRING, name: 'order', description: 'Or the order number it reviewed', max_length: 20 }
      ]
    }]
  },
  {
    name: 'setup', description: 'Bot settings for this server', default_member_permissions: P.manageGuild, dm_permission: false,
    options: [
      { type: SUB, name: 'show', description: 'See the current settings' },
      {
        type: SUB, name: 'reviews', description: 'Where reviews go and the reviewer discount',
        options: [
          { type: CHANNEL, name: 'channel', description: 'The reviews channel (the panel is posted there)', required: true, channel_types: TEXT_CHANNELS },
          { type: INTEGER, name: 'discount', description: 'Percent off for each review (1-90)', min_value: 1, max_value: 90 }
        ]
      },
      { type: SUB, name: 'autorole', description: 'Role every new member gets (leave blank to turn off)', options: [{ type: ROLE, name: 'role', description: 'The role' }] },
      { type: SUB, name: 'log', description: 'Channel for moderation logs (leave blank to turn off)', options: [{ type: CHANNEL, name: 'channel', description: 'The log channel', channel_types: TEXT_CHANNELS }] },
      {
        type: SUB, name: 'status', description: 'The live status board and the webhooks that change it',
        options: [
          { type: CHANNEL, name: 'channel', description: 'Where the status board goes', required: true, channel_types: TEXT_CHANNELS },
          { type: CHANNEL, name: 'webhooks', description: 'The channel the tool and deploy webhooks post in', channel_types: TEXT_CHANNELS },
          { type: STRING, name: 'deploy-webhook', description: 'The deploy (GitHub Actions) webhook: its link or ID. Only it can say Update Live', max_length: 200 },
          { type: STRING, name: 'tool-webhook', description: "Optional: the tool's webhook link or ID. If set, only it can say Game Updated", max_length: 200 }
        ]
      },
      { type: SUB, name: 'lock-time', description: 'Default /lock time', options: [{ type: STRING, name: 'duration', description: 'Like 30m, 2h, 1d', required: true, max_length: 20 }] }
    ]
  }
];
