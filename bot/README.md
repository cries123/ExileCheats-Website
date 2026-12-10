# Exile Cheats bot

The bot does three jobs: live chat (below), reviews, and moderation. Everything it keeps (reviews, settings, locks) is stored by the website, so restarting or redeploying the bot loses nothing.

## Live chat

Live chat on exilecheats.net is answered from Discord. Each chat is a numbered ticket with its own thread in one staff channel, named like `#12 · username`. The website opens the threads and posts customer messages itself. This bot runs all the time, listens in those threads, and passes staff replies back to the website, which shows them to the customer (and emails them if they've left).

The bot makes no decisions. The website checks every reply: only someone whose Discord ID is linked on the dashboard's Staff page, and who has the **Answer live chat** permission, gets through. The owner's own Discord ID is set in Netlify.

### In the staff channel

- Type in a chat's thread to answer the customer. A ✅ means it was delivered.
- Start a message with `//` to leave a note for other staff. Customers never see it.
- Type `!close` to end the ticket (🔒). If the customer writes again, that's a new ticket in a new thread.
- ❓ means the thread belongs to a ticket that has ended, so the customer didn't get the message.
- ⛔ means the message wasn't sent, because that person isn't linked as staff who can answer chat.
- ⚠️ means the website couldn't be reached. Try again.

## Reviews

- Members press **Send review** in the reviews channel, or type `/feedback` anywhere. They pick 1 to 5 stars, then enter their order number and their review.
- The website checks the order: it has to be a paid, delivered order that hasn't been reviewed before. Free orders (giveaways, comps, tests) can't be reviewed.
- The review is posted as a card ("Verified purchase", with the product from the order), and the panel with the average and star bars moves back to the bottom.
- Every reviewer gets a single-use discount code for their next order, **whatever their rating**. Rewarding only good reviews is illegal in the US, so never change that, and never remove a review for being low. The panel tells everyone about the reward. The codes show in the admin page's Discount codes, named `REVIEW-…`.
- `/link code:XXXXXXXX` (anyone) links the member's Discord account to their site account. They get the code on their profile on the site (valid 10 minutes). Their profile then shows "Discord linked". After deploying, restart the bot so the new command is registered.
- `/review remove` (Manage Messages) takes a card down by its message link or order number, for spam or abuse. The order still counts as reviewed, and the reviewer keeps their code.

## Moderation

- `/mute member duration reason` and `/unmute member` use Discord's timeout (up to 28 days). Times are written like `10m`, `2h`, `3d`, `1d12h`.
- `/kick member reason`.
- `/lock [channel] [duration] [reason]`: stops members posting. No duration uses the default lock time; `forever` locks until `/unlock`. Staff roles (Administrator, Manage Messages or Moderate Members) can still post. The lock ends on time even if the bot restarts.
- New members get the auto role, if one is set.
- Every action is posted in the log channel, if one is set.
- Nobody can moderate the server owner, the bot, or someone whose highest role is at or above their own or the bot's.

## Live status board

One message in a channel you choose, which the bot keeps editing: the Exile logo, then each product under its game with a coloured dot (🟢 Undetected, 🟠 Updating, 🔴 Detected) and how long it has been that way. It shows the same status as exilecheats.net/status: there is one status, kept on the website.

- A webhook message titled **Game Updated** (colour 16711680, red), from the tool, turns Exile RR to **Updating**, on the board and the website.
- A webhook message titled **Update Live** (colour 65280, green), from the deploy (GitHub Actions), turns it back to **Undetected**, counting from that moment.
- Only the deploy webhook can say Update Live, because the tool's webhook link ships to customers and could be copied. A webhook never overrides **Detected**: staff set and clear that on the dashboard.
- Changes made on the dashboard reach the board within 2 minutes. Every change and every refused message goes to the log channel.

## Settings: `/setup` (Manage Server)

- `/setup reviews channel [discount]`: the reviews channel (the panel is posted there) and the reviewer discount, 10% unless changed.
- `/setup autorole [role]`, `/setup log [channel]`: leave the option blank to turn it off.
- `/setup status channel [webhooks] [deploy-webhook] [tool-webhook]`: where the board goes, the channel the webhooks post in, and the deploy webhook (paste its link or ID; only the ID is kept). The tool webhook is optional: set it and only it (or the deploy one) can say Game Updated.
- `/setup lock-time duration`: the default `/lock` time (1 hour unless changed).
- `/setup show`.

`/help` shows members how to leave a review, and shows staff the commands their permissions allow. Who sees each command can be changed in **Server Settings → Integrations → the bot**.

## Setting it up (once)

1. **Create the bot.** At https://discord.com/developers/applications click **New Application**, name it (for example "Exile Live Chat"), and open the **Bot** tab.
   - Under **Privileged Gateway Intents**, switch on **Message Content Intent** and **Server Members Intent**.
   - Click **Reset Token** and copy the token. It goes straight into Netlify and the bot host (steps 4 and 5), nowhere else.
2. **Invite it to your server** with this link (it asks for every permission the bot uses; opening it again on a server the bot is already in just updates them):
   `https://discord.com/oauth2/authorize?client_id=1579958631334543482&scope=bot+applications.commands&permissions=1409017801810`
   Permissions: View Channels, Send Messages, Send Messages in Threads, Create Public Threads, Read Message History, Add Reactions, Embed Links, Manage Messages, Manage Channels, Manage Roles, Kick Members, Moderate Members.
   Then in **Server Settings → Roles**, drag the bot's role above the auto role and above every role it should be able to mute or kick.
3. **Make the staff channel.** Create a text channel, for example `#live-chat`, that only staff and the bot can see. Turn on **Developer Mode** (User Settings → Advanced), right-click the channel and choose **Copy Channel ID**. Do the same on your own name for **Copy User ID**.
4. **Netlify** (Site configuration → Environment variables), then redeploy:
   - `DISCORD_BOT_TOKEN`: the bot token
   - `DISCORD_CHAT_CHANNEL_ID`: the channel ID
   - `DISCORD_OWNER_ID`: your own Discord user ID
   - `CHAT_BOT_SECRET`: a long random password you make up, at least 32 characters. The bot sends it with every reply so the website knows the reply is real.
5. **The bot host.** Any service that keeps a small Node.js program running works; Railway, Fly.io and Render's background workers cost a few dollars a month.
   - Create a service from this GitHub repository with **root directory `bot`**. The start command is `npm start`.
   - Set the variables `DISCORD_BOT_TOKEN`, `DISCORD_CHAT_CHANNEL_ID` and `CHAT_BOT_SECRET` (the same values as in Netlify). `SITE_URL` is optional; it defaults to https://exilecheats.net.
   - The log should say `Chat bot online as …`.
6. **Staff.** On the dashboard's Staff page, give each staff member who answers chat their Discord user ID, and a role with **Answer live chat**.
7. **Reviews and moderation.** Make the reviews channel read-only for members (the bot posts there). Then run `/setup reviews`, `/setup autorole` and `/setup log`. Turn off Dyno's auto role and lock so the two bots don't both do them.
8. **Status board.** Make a read-only status channel and a private channel for the two webhooks (the tool's and the deploy's both post there). Run `/setup status` with both channels and the deploy webhook's link.

## Files

- `index.mjs`: connects to Discord and hands each event to the parts below.
- `relay.mjs`: live chat: what counts as a reply, a note or `!close`, and how the site's answer is shown.
- `commands.mjs`: the slash commands.
- `features/`: reviews, moderation, setup and help, and `state.mjs` (settings and locks, kept on the website).
- `lib/`: the decisions, without discord.js, so they can be tested: durations, the panel and cards, who can be moderated, what a lock changes, help.
- `relay.test.mjs` and `lib.test.mjs` run with the site's `npm test`.
