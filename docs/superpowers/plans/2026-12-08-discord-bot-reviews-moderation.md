# Discord bot reviews and moderation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Verified-order reviews with a reward code, moderation commands, auto role, /setup and /help in the Exile Discord bot.

**Architecture:** The website stores reviews, settings and locks in Firestore and answers the bot over two secret-guarded endpoints (`/api/bot-review`, `/api/bot-settings`). The bot keeps Discord logic in discord.js-free helper modules (tested) and thin handlers in index.mjs.

**Tech Stack:** Netlify Functions v2 (Node 20, ESM), Firestore (firebase-admin), discord.js 14, node:test.

**Spec:** docs/superpowers/specs/2026-12-08-discord-bot-reviews-moderation-design.md

## Global Constraints

- Bot endpoints use header `x-chat-bot-secret` = CHAT_BOT_SECRET, `auth: 'none'`, compared with timingSafeEqual; missing secret → notConfigured.
- No new secret on Railway. Nothing stored on the bot's disk.
- Reward code: `discount_codes/REVIEW-XXXXXX` (6 chars from the ORDER_ID alphabet), `{ percent, label: 'Review reward · EX-…', active: true, uses: 0, maxUses: 1, createdAt }`.
- Defaults: discountPercent 10 (1–90), defaultLockMinutes 60 (1–40320). Review text 10–500 chars, stars integer 1–5.
- Discord IDs `/^\d{15,22}$/`. Order IDs: upper-cased, match ORDER_ID.
- Rate limit: 5 submit attempts per Discord user per hour (`consume`, id `review_<discordUserId>`).
- Wrong and unknown orders get the same message.
- Customer-facing text in Discord is ephemeral wherever it holds an order number or a code.
- Commit/push only when the owner says so.

## Review Focus

1. An order reviewed twice by double-clicking submit: the second call must say "already reviewed", never make a second code (transaction).
2. A review for an order that is still pending (not delivered): refused.
3. A lock whose channel was deleted while locked: the unlock timer must drop the saved lock rather than retry forever.
4. The panel message deleted by hand: the next refresh posts a new one instead of erroring.
5. Mute/kick aimed at the owner, the bot, or someone with a higher role: refused with a reason, nothing sent to Discord.

---

### Task 1: Website review endpoint

**Files:** Create `netlify/functions/lib/bot.mjs` (secret check, guild/ID validation, settings defaults, stats), `netlify/functions/bot-review.mjs`; Test `netlify/functions/tests/bot.test.mjs`.

**Produces:** `POST /api/bot-review` actions submit/attach/remove/stats as in the spec. `submit` → `{ review: { orderId, productName, stars, text }, code, percent, stats }` or `{ refused: 'not-found' | 'already-reviewed' }`. `stats` → `{ count, average, perStar: [n1..n5] }`. `remove` → `{ removed: true, messageId, stats }`.

- [ ] Tests: wrong/missing secret (401/503); submit success creates review + code with settings percent; second submit → already-reviewed and only one code; pending order → not-found; unknown order → not-found; bad stars/text → 400; 6th attempt in an hour → 429; stats exclude removed; remove by orderId and by messageId; attach stores messageId.
- [ ] Implement, run `node --test netlify/functions/tests/bot.test.mjs`, all pass.

### Task 2: Website settings endpoint

**Files:** Create `netlify/functions/bot-settings.mjs`; Test in `bot.test.mjs`.

**Produces:** `POST /api/bot-settings` get/save/lock/unlock. `get` → `{ settings, locks: [{ channelId, until, reason, by, previous }] }`.

- [ ] Tests: get returns defaults; save validates and merges (bad ID, percent 0/91, lock minutes out of range → 400; `null` clears autoRoleId/logChannelId); lock then get lists it; unlock removes it.
- [ ] Implement, tests pass.

### Task 3: Account deletion and privacy

**Files:** Modify `netlify/functions/delete-account.mjs`, `privacy.html`, `firestore.rules` (no client access to reviews, bot_settings, bot_locks: covered by default deny; verify), Test `account-endpoints.test.mjs`.

- [ ] Reviews store `uid` from the order. Deleting an account deletes its reviews and DELETEs their Discord messages (`DELETE /channels/{reviewChannelId}/messages/{messageId}`, failures logged only). Add DELETE route to the fake Discord.
- [ ] privacy.html: reviews paragraph; retention line.
- [ ] Tests pass.

### Task 4: Bot helpers

**Files:** Create `bot/lib/duration.mjs` (`parseDuration(text) → ms | null`, 1m–28d, forms like `10m`, `2h`, `3d`, `1d12h`; `formatDuration(ms)`), `bot/lib/reviews.mjs` (`panelEmbed(stats, percent)`, `reviewEmbed(review, member)`, `starBar(n, total)`), `bot/lib/mod.mjs` (`canActOn({ callerTop, botTop, targetTop, targetId, ownerId, botId })` → `{ ok } | { reason }`, `lockOverwrite(previous)`/`restoreOverwrite`), `bot/lib/site.mjs` (`callSite(path, body, opts)` generalising sendToSite), `bot/lib/help.mjs` (`helpEmbed(perms, percent)`); Tests `bot/*.test.mjs`; `bot/package.json` test script runs all.

- [ ] Tests for each helper, including Review Focus 5.

### Task 5: Bot wiring

**Files:** Modify `bot/index.mjs`; create `bot/commands.mjs` (command definitions) and `bot/handlers/*.mjs`.

- [ ] Intents add GuildMembers. Register guild commands on ready and on guildCreate.
- [ ] Panel button + /feedback → star buttons → modal → site submit → card, attach, panel refresh (delete old, post new, save panelMessageId; Review Focus 4), ephemeral code + DM.
- [ ] /review remove, /mute, /unmute, /kick, /lock, /unlock (30 s timer, startup sweep; Review Focus 3), auto role on join, /setup subcommands, /help, log channel posts.
- [ ] README: new setup steps and invite link permissions.

### Task 6: Checks

- [ ] `npm test`, `cd bot && npm test`, `npm run build`, site checks. `node --check` on every bot file.
