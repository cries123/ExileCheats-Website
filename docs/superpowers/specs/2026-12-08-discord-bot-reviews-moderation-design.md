# Discord bot: reviews, moderation and /help

Date: 2026-12-08. Status: design, waiting for the owner's approval.

## Why

Buyers leave feedback on the product they bought, and it is posted in the
server's #review channel so other members can read real buyers' opinions
before they buy. Every reviewer gets a discount on their next order. The
owner also wants basic moderation (auto role, mute, kick, timed channel
lock) in the same Exile bot, all as slash commands with settings that can
be changed, plus a /help that explains every feature, especially how to
leave a review.

The look follows the owner's example (another server's review channel):
one card per review with the member, stars, product, quote and date, and a
panel kept at the bottom with a "Send review" button, the average, the
count and a bar per star level.

## Goals

- Only real orders can be reviewed: the customer enters their order number
  and the website confirms it. One review per order. Each card says
  "Verified purchase" and names the product from the order.
- Every review, whatever its star rating, earns a single-use discount code.
  The panel says so in plain words.
- Mute, unmute, kick, lock (for a time or until unlocked), unlock, auto
  role, a log channel for every moderation action, and /setup for settings.
- /help explains everything a member can use, and shows staff the commands
  their Discord permissions allow.

## Non-goals

- Showing reviews on exilecheats.net (the owner wants them in Discord).
- Linking Discord accounts to website accounts.
- Warnings, bans, auto-moderation, tickets: Dyno, Sapphire and Tickets v2
  already run in the server.

## Anti-goals (a failure even if it works)

- The reward depends on the rating, or low reviews are hidden or deleted
  for being low. US law (FTC rule on consumer reviews and testimonials,
  2024) forbids rewards conditioned on positive sentiment; an unconditional
  reward is fine when it is disclosed. Staff may remove a review only for
  abuse (spam, slurs, someone else's order), not for its rating.
- Any invented numbers. The panel shows only stored reviews; with none it
  says "No reviews yet".
- An order number is shown to anyone but the customer: everything the
  customer types or receives is ephemeral (only they see it).
- A channel stays locked, or someone stays muted, because the bot
  restarted.

## Constraints

- The bot (bot/, discord.js 14, Node 20) runs on Railway. Railway's disk
  is wiped on each deploy, so nothing is stored there.
- The owner never shares secrets with Claude; no new secret on Railway.
  The bot already has DISCORD_BOT_TOKEN, DISCORD_CHAT_CHANNEL_ID,
  CHAT_BOT_SECRET and SITE_URL (optional; defaults to the live site).
- Few Netlify deploys: the website part ships in one push; bot-only
  commits carry "[skip netlify]".
- Commit, push and deploy only when the owner says so.
- One Discord server. Settings are still keyed by guild ID so a second
  server wouldn't mix with the first.

## Approaches considered

1. **The website stores everything; the bot asks it (chosen).** New
   Netlify functions, guarded by the existing x-chat-bot-secret header,
   check orders, store reviews and settings in Firestore and create the
   discount codes. No new secret; the order logic stays next to the
   existing, tested order code. Costs one site deploy and a function call
   per review or settings change (few).
2. **The bot talks to Firestore directly** with the Firebase service
   account on Railway. Simpler calls, but a second copy of the most
   powerful secret, and order checks outside the site's tested code.
3. **A Railway volume or database for the bot.** Reviews would then live
   apart from orders and discount codes, so codes couldn't be created
   where checkout reads them.

## Design

### Data (Firestore, written only by Netlify functions)

- `reviews/{orderId}`: orderId, productId, productName, stars (1–5), text,
  guildId, discordUserId, discordName, messageId (the card), code (the
  reward), createdAt, removedAt (null unless staff removed it), removedBy.
- `bot_settings/{guildId}`: reviewChannelId, panelMessageId,
  discountPercent (default 10, 1–90 like other codes), autoRoleId,
  logChannelId, defaultLockMinutes (default 60), updatedAt.
- `bot_locks/{guildId}_{channelId}`: guildId, channelId, until (null =
  until /unlock), reason, by, previous (the @everyone overwrite's
  SendMessages / SendMessagesInThreads / CreatePublicThreads /
  CreatePrivateThreads state before the lock: allow, deny or neutral).
- Discount code from a review: `discount_codes/REVIEW-XXXXXX` with
  percent from settings, maxUses 1, uses 0, active true, label
  "Review reward · EX-…", createdAt. Same shape the admin page makes, so
  it shows and can be edited there and checkout accepts it.
- Firestore rules: none of the three new collections is readable or
  writable from browsers.

### Website endpoints (POST, header x-chat-bot-secret, no user sign-in)

All refuse with not-configured when CHAT_BOT_SECRET is missing and
unauthenticated on a wrong secret, like /api/chat-bot-event.

- `/api/bot-review`
  - `{ action: 'submit', guildId, discordUserId, discordName, orderId,
    stars, text }`: the order must exist with status 'delivered' and have
    no review (removed reviews also count: one per order, ever). Stores
    the review and creates the code in one transaction. Returns
    { review, code, percent, stats }. Wrong or unknown order: one
    message for both ("We couldn't find that order…") so the answer
    doesn't reveal which orders exist. Rate limit: 5 failed tries per
    Discord user per hour.
  - `{ action: 'attach', orderId, messageId }`: saves the card's message ID
    after the bot posts it.
  - `{ action: 'remove', guildId, orderId | messageId, by }`: marks it
    removed (the code stays valid), returns the messageId and new stats.
  - `{ action: 'stats', guildId }`: { count, average, perStar[5] } over
    reviews not removed.
- `/api/bot-settings`
  - `{ action: 'get', guildId }` → settings (with defaults) and active
    locks.
  - `{ action: 'save', guildId, changes }` → validated partial update
    (Discord IDs are 15–22 digits; percent 1–90; lock minutes 1–40320).
  - `{ action: 'lock', guildId, channelId, until, reason, by, previous }`,
    `{ action: 'unlock', guildId, channelId }`.

Text 10–500 characters, trimmed; stars a whole number 1–5; order IDs
match the existing ORDER_ID pattern after upper-casing.

### Bot

- Intents: Guilds, GuildMessages, MessageContent (live chat, as now) and
  GuildMembers (auto role). Commands are registered per guild on startup,
  so changes show at once.
- **Review panel** in the review channel: title, the disclosure line
  "Everyone who leaves a review, good or bad, gets N% off their next
  order.", average and count, a bar per star level (5 to 1) with count and
  percent, and a "Send review" button. After every new or removed review
  the old panel is deleted and a new one posted, so it stays last.
- **Leaving a review** (the button, or `/feedback` anywhere): an
  ephemeral message with five star buttons → a modal with "Order number"
  (with a hint: it's in your purchase email and on your dashboard) and
  "Your review". On success the card is posted in the review channel, the
  panel moves down, and the customer gets an ephemeral message with the
  code and how to use it (enter it at checkout). Also sent by DM if DMs
  are open; failure to DM is ignored.
- **Card**: member mention, stars, "Product name · Verified purchase",
  the quote, date. Embed colour from the brand red.
- **Moderation** (each posts to the log channel when one is set: who, to
  whom, what, why, how long):
  - `/mute member duration reason` uses Discord's timeout (max 28 days),
    `/unmute member`.
  - `/kick member reason`.
  - `/lock [channel] [duration] [reason]`: denies SendMessages,
    SendMessagesInThreads, CreatePublicThreads and CreatePrivateThreads
    for @everyone, posts "This channel is locked until …" in it, saves the
    lock. `/unlock [channel]` restores the saved previous state. A timer
    every 30 s unlocks expired locks; on startup the bot loads saved locks
    and unlocks any that expired while it was down.
  - Durations: 30s is not allowed; 1m–28d written like 10m, 2h, 3d, 1d12h.
  - Refuses to act on the server owner, on itself, or on anyone whose top
    role is at or above the caller's or the bot's, with a plain reason.
- **Auto role**: on member join, add the role from settings when set;
  failures go to the log channel.
- **/setup** (needs Manage Server): subcommands `reviews channel
  discount`, `autorole role|off`, `log channel|off`, `lock-time
  duration`, `show`. Setting the review channel posts the panel there.
- **/review remove** (Manage Messages): by message link or order number;
  deletes the card and refreshes the panel.
- **Who sees what**: default member permissions per command (mute/unmute
  Moderate Members, kick Kick Members, lock/unlock Manage Channels,
  setup Manage Server, review remove Manage Messages); everyone sees
  /help and /feedback. The owner can change this in Server Settings →
  Integrations.
- **/help**: ephemeral. Everyone sees "Leave a review" (how, where to
  find the order number, the reward) and "Live chat on the website".
  Members with the matching permissions also see the staff commands.
- Messages are plain English, no emoji clutter beyond the stars.

### Other site changes

- privacy.html: reviews section (what's stored: the review, Discord user
  ID and name, order number; kept until removed or the account is
  deleted).
- delete-account: also deletes the reviews of that account's orders and
  their cards in Discord (REST API with DISCORD_BOT_TOKEN, which Netlify
  already has; a failed message delete doesn't block the account
  deletion). Each review stores the order's uid to find them.

### Tests

- Site: node:test with the existing fakes, for every action above
  (secret, validation, one per order, delivered only, code creation,
  stats, remove, settings, locks, rate limit).
- Bot: pure helpers tested with node:test (duration parsing, panel and
  card text, star bars, hierarchy check, lock state restore).

## What the owner does afterwards

1. Developer portal → Bot → turn on Server Members Intent.
2. Re-invite the bot with the new permissions link (Manage Roles,
   Moderate Members, Kick Members, Manage Channels, Manage Messages,
   plus the current ones).
3. Put the bot's role above the auto role and above the roles it should
   be able to mute or kick.
4. Make #review read-only for members (the bot posts there).
5. Run /setup reviews, then /setup autorole and /setup log.
6. Turn off auto role and lock in Dyno.

## Left to the builder

File layout inside bot/, embed wording beyond what's above, how the
30-second timer is structured, exact error copy.

## Calls made after the builder check

- **Removing a review** (by staff, or by deleting the account) keeps a
  stub `reviews/{orderId}` with only orderId, guildId, uid (null after
  account deletion), code and removedAt; the text, stars, Discord ID and
  name are wiped. The order still counts as reviewed, so it can't earn a
  second code. privacy.html says exactly this.
- **/lock duration** is optional: left out, it uses the default lock time
  from /setup; `forever` locks until /unlock.
- **Roles that override the lock**: besides @everyone, /lock also denies
  sending on every role overwrite in that channel that explicitly allows
  Send Messages, except staff roles (roles with Administrator, Manage
  Messages or Moderate Members server-wide). `previous` stores each
  overwrite's state by role ID; /unlock restores each one.
- **Free orders**: only orders with a price above 0 can be reviewed
  (giveaways, comps and test orders can't), so "Verified purchase" is
  true and staff can't farm codes. Owner to confirm.
- **Panel after reviews vanish outside the bot** (account deletion): the
  bot checks the stats every 15 minutes and reposts the panel if the
  count changed. Locks are kept in the bot's memory after startup, so
  the 30-second unlock timer doesn't call the website.
