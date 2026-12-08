# Exile Cheats chat bot

Live chat on exilecheats.net is answered from Discord. Each chat is a numbered ticket with its own thread in one staff channel, named like `#12 · username`. The website opens the threads and posts customer messages itself. This bot runs all the time, listens in those threads, and passes staff replies back to the website, which shows them to the customer (and emails them if they've left).

The bot makes no decisions. The website checks every reply: only someone whose Discord ID is linked on the dashboard's Staff page, and who has the **Answer live chat** permission, gets through. The owner's own Discord ID is set in Netlify.

## In Discord

- Type in a chat's thread to answer the customer. A ✅ means it was delivered.
- Start a message with `//` to leave a note for other staff. Customers never see it.
- Type `!close` to end the ticket (🔒). If the customer writes again, that's a new ticket in a new thread.
- ❓ means the thread belongs to a ticket that has ended, so the customer didn't get the message.
- ⛔ means the message wasn't sent, because that person isn't linked as staff who can answer chat.
- ⚠️ means the website couldn't be reached. Try again.

## Setting it up (once)

1. **Create the bot.** At https://discord.com/developers/applications click **New Application**, name it (for example "Exile Live Chat"), and open the **Bot** tab.
   - Under **Privileged Gateway Intents**, switch on **Message Content Intent**.
   - Click **Reset Token** and copy the token. It goes straight into Netlify and the bot host (steps 4 and 5), nowhere else.
2. **Invite it to your server.** In **OAuth2 → URL Generator**, tick `bot`, then these permissions: View Channels, Send Messages, Send Messages in Threads, Create Public Threads, Read Message History, Add Reactions. Open the generated link and pick your server.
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

## Files

- `index.mjs`: connects to Discord and relays messages.
- `relay.mjs`: what counts as a reply, a note or `!close`, and how the site's answer is shown. Tested by `relay.test.mjs`, which runs with the site's `npm test`.
