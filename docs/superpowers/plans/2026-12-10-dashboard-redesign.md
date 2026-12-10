# Dashboard Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the dashboard's menu, layout, customer pages and staff pages as specified, add hidden keys, a "See sales" permission with a server-side sales summary, Discord linking, staff notes, a full staff view of a customer, and the customer's own profile.

**Architecture:** Static pages (`dashboard.html`, `account.html`) with plain ES-module scripts in `js/`; server work in Netlify functions under `netlify/functions/` using the existing `handler()` (auth + permission) and `getDb()` helpers; every new endpoint also gets a preview handler in `js/api-preview.js` so `?preview=1` keeps working. The Discord bot (`bot/`) gains a `/link` command that calls a new bot-secret endpoint.

**Tech Stack:** HTML/CSS/vanilla JS modules, Netlify Functions (Node 22+, `firebase-admin`), `node --test` with `netlify/functions/lib/testing/fakes.mjs`, discord.js bot.

**Spec:** `docs/superpowers/specs/2026-12-10-dashboard-redesign-design.md`

## Global Constraints

- Keys are hidden for everyone (customers and staff) as `PREFIX-•••••-•••••-•••••-LAST` (first and last group visible); Show reveals for 30 seconds; Copy copies the full key without revealing.
- New permission id `sales.view`, label "See sales", in the Store group; in the Manager default role; Owner has every permission.
- `/api/staff-sales` returns totals only: never emails, keys or order ids.
- The permission list must match in `js/staff-permissions.js` and `netlify/functions/lib/permissions.mjs`.
- Discord link codes: 8 characters from `ORDER_ALPHABET` (`lib/orders.mjs`), valid 10 minutes, single use. One Discord account per site account.
- Staff notes: one per customer, at most 2,000 characters, `customers.view` to read and write, never sent to the customer.
- New server-only Firestore collections: `account_discord/{uid}`, `discord_link_codes/{code}`, `staff_notes/{uid}`. No browser access, so no rules change. All are erased with the account.
- Every page change works in preview mode (`?preview=1` on localhost) with `support@`, `manager@`, `staff@` and customer emails.
- No made-up numbers: zero-revenue days are zero; failed loads say so.
- `npm test` and `npm run build` pass after every task.

## Review Focus

1. **A manager without "See orders" on the Sales page:** sees revenue cards and the chart, no order table, no emails, and the request for orders is never made. Test: Task 2 endpoint test + Task 7 preview check as `manager@`.
2. **An expired or reused link code:** `/link` answers "That code has expired or was already used" and links nothing. Test in Task 3.
3. **A Discord account already linked to another site account:** linking moves it (the old link is removed), so one Discord user never maps to two accounts. Test in Task 3.
4. **Deleting an account:** its Discord link, pending link codes and staff note are erased. Test in Task 4.
5. **A key revealed with Show and then the page left open:** it hides again after 30 s, and Copy still copies the full key while hidden. Test in Task 5 (unit test of the timer with a fake clock).

---

### Task 1: "See sales" permission

**Files:**
- Modify: `js/staff-permissions.js` (Store group, Manager default role)
- Modify: `netlify/functions/lib/permissions.mjs` (`PERMISSIONS`, `DEFAULT_ROLES`)
- Modify: `netlify/functions/lib/team.mjs` (`ROLES_VERSION = 4`, add `sales.view` to an existing `manager` role once)
- Modify: `js/api-preview.js` and `js/forum-data-local.js` only if they copy role lists (they import `DEFAULT_ROLES`; check)
- Test: `netlify/functions/tests/staff-team.test.mjs`

**Interfaces:**
- Produces: permission id `'sales.view'`; `{ id: 'sales.view', label: 'See sales', help: 'Revenue totals, the revenue chart and best-selling plans. Totals only: no emails or keys.' }`.

- [ ] **Step 1: Write failing tests** in `staff-team.test.mjs`:
  - `test('sales.view is a known permission and the Manager default has it')`: `PERMISSIONS.includes('sales.view')`, `DEFAULT_ROLES.find(r => r.id === 'manager').permissions.includes('sales.view')`, and the client list `PERMISSIONS` from `js/staff-permissions.js` deep-equals the server list.
  - `test('roles version 4 adds sales.view to an existing manager role once')`: seed `staff_meta/roles {version: 3}` and `staff_roles/manager {permissions:[…support…]}`; call `upgradeRoles(db)`; manager permissions include `sales.view`; `staff_meta/roles.version === 4`; a second call returns `false`.
- [ ] **Step 2:** `npm test` → the two tests fail.
- [ ] **Step 3:** Add the permission to both lists and the Manager role; in `upgradeRoles`, for `version < 4` and an existing `manager` doc, add `'sales.view'` with `cleanList` and `refreshRoleMembers`; update the header comment ("4 Manager gains See sales (2026-12-10)").
- [ ] **Step 4:** `npm test` → all pass.
- [ ] **Step 5:** Commit `feat: add the See sales permission`.

### Task 2: `/api/staff-sales`

**Files:**
- Create: `netlify/functions/staff-sales.mjs`
- Modify: `js/api-preview.js` (handler `'staff-sales'`, computed from the preview orders)
- Test: `netlify/functions/tests/staff-sales.test.mjs`

**Interfaces:**
- Consumes: `handler(fn, { auth: 'staff', permission: 'sales.view' })`, `getDb()`, `getProduct`/catalog names from `lib/catalog.mjs`.
- Produces: `POST /api/staff-sales` body `{ days: 7 | 30 | 90 }` (anything else → 30) →
  `{ days, series: [{ date: 'YYYY-MM-DD', revenue, orders }] (exactly `days` items, oldest first, UTC days, zeros included), totals: { revenue, orders, average, previousRevenue }, last7: { revenue, orders }, plans: [{ productId, planId, name, orders, revenue }] (sorted by orders desc, max 5) }`. Money rounded to cents. Counts only orders with `status === 'delivered'` and `price > 0`.

- [ ] **Step 1: Write failing tests:**
  - `'path'`: `config.path === '/api/staff-sales'`.
  - `'refused without sales.view'`: a staff member whose role lacks it → 403 `forbidden`.
  - `'totals, series and plans'`: seed 3 delivered orders in the last 7 days ($5.99, $14.99, $14.99), 1 delivered 20 days ago ($29.99), 1 pending today, 1 delivered 40 days ago ($14.99); `days: 30` → `series.length === 30`, `totals.orders === 4`, `totals.revenue === 65.96`, `totals.previousRevenue === 14.99`, `last7.orders === 3`, `plans[0].planId === '7d'` with `orders: 2`.
  - `'answers no emails, keys or order ids'`: `JSON.stringify(data)` contains none of the seeded emails, keys or `EX-` ids.
- [ ] **Step 2:** run → fail.
- [ ] **Step 3:** Implement: read `orders` once, filter in memory by `createdAt` (orders are few; the fake supports only `==`), bucket by UTC date.
- [ ] **Step 4:** run → pass. Add the preview handler (`need('sales.view')`).
- [ ] **Step 5:** Commit `feat: sales totals endpoint for See sales`.

### Task 3: Discord linking (site + bot)

**Files:**
- Create: `netlify/functions/lib/discord-link.mjs`, `netlify/functions/discord-link.mjs`, `netlify/functions/bot-link.mjs`
- Create: `bot/features/link.mjs`; Modify: `bot/commands.mjs` (command `link` with required string option `code`, max 12), `bot/index.mjs` (route), `bot/README.md` (one line on `/link`)
- Modify: `js/api-preview.js` (`'discord-link'`)
- Test: `netlify/functions/tests/discord-link.test.mjs`, `bot/relay.test.mjs` or a new `bot/link.test.mjs` for the reply text

**Interfaces:**
- Produces:
  - `lib/discord-link.mjs`: `newLinkCode(db, uid, now?) → { code, expiresAt }` (replaces any earlier code of that uid); `redeemLinkCode(db, { code, discordUserId, discordName }, now?) → { linked: true, uid, name } | { refused: 'expired' }`; `readDiscord(db, uid) → { id, name, linkedAt } | null`; `unlinkDiscord(db, uid)`.
  - `POST /api/discord-link` (`auth: 'verified'`): `{ action: 'code' }` → `{ code, expiresAt }`; `{ action: 'unlink' }` → `{ unlinked: true }`.
  - `POST /api/bot-link` (bot secret via `requireBot`): `{ code, discordUserId, discordName }` → as `redeemLinkCode`.
  - Bot replies (ephemeral): linked → "Linked to **{site username}**. You can unlink it from your profile on the site."; expired → "That code has expired or was already used. Get a new one on your profile."

- [ ] **Step 1: Write failing tests** (`discord-link.test.mjs`): code format `/^[A-Z2-9]{8}$/`-style per `ORDER_ALPHABET`; a code works once (second redeem → `refused: 'expired'`); a code older than 10 min → expired; a new code for the same uid invalidates the old one; linking Discord user D to account B when D was on account A removes A's link (Review Focus 3); `/api/bot-link` without the secret → 401; `unlink` removes the record; rate limit: at most 5 codes per hour per uid via `consume()` from `lib/ratelimit.mjs`.
- [ ] **Step 2:** run → fail.
- [ ] **Step 3:** Implement the lib (store `discord_link_codes/{code}: { uid, expiresAt }`, `account_discord/{uid}: { id, name, linkedAt }`; to enforce one-account-per-Discord, query `account_discord` where `id == discordUserId` and delete others), the two endpoints and the bot feature (calls `state.site('/api/bot-link', …)` like `reviews.mjs`).
- [ ] **Step 4:** run → pass; `node --test "bot/*.test.mjs"` passes.
- [ ] **Step 5:** Commit `feat: link a Discord account with /link`.

### Task 4: Profile data on the server (me, staff-account, staff notes, erase)

**Files:**
- Modify: `netlify/functions/me.mjs` (add `profile`), `netlify/functions/lib/accounts.mjs` (`accountPage` adds `discord`, `reviews`, `note`; `eraseAccount` deletes `account_discord/{uid}`, codes of uid, `staff_notes/{uid}`)
- Create: `netlify/functions/staff-note.mjs`
- Modify: `js/api-preview.js` (`me` profile, `staff-account` extras, `staff-note`; fix the preview so `staff-account` returns orders and keys matching the list counts: the "2 orders / No orders yet" bug)
- Test: `netlify/functions/tests/me-download.test.mjs`, `tests/account-endpoints.test.mjs`, new `tests/staff-note.test.mjs`

**Interfaces:**
- Produces:
  - `/api/me` adds `profile: { createdAt, discord: {name, linkedAt} | null, reviews: [{ stars, text, product, createdAt }], reviewCount, reviewAverage }` (removed reviews left out; the Discord id is not sent).
  - `/api/staff-account` adds `account.discord` (`{ name, linkedAt } | null`), `account.reviewCount`, `account.reviewAverage`, and top-level `note: { text, by, at } | null`.
  - `POST /api/staff-note` (`staff`, `customers.view`) `{ uid, text }` → `{ note: { text, by, at } }`; empty text deletes the note → `{ note: null }`; over 2,000 characters → `invalid`.

- [ ] **Step 1: Write failing tests:** me returns `profile` with review count/average from seeded reviews (one removed review excluded) and no Discord id; staff-account returns `note`, `discord`, review summary; staff-note save/clear/too-long/forbidden-without-customers.view; eraseAccount removes all three collections' docs (Review Focus 4); the customer never gets `note` from `/api/me`.
- [ ] **Step 2:** run → fail. **Step 3:** implement. **Step 4:** run → pass.
- [ ] **Step 5:** Commit `feat: profile data, staff notes, erase new records`.

### Task 5: Hidden keys component

**Files:**
- Create: `js/key-mask.js`
- Modify: every place a key is printed: `js/dashboard.js` (overview, licenses, order history), `js/admin.js` (orders table, recent orders), `js/staff-account-page.js` (key cards), `js/staff-chats.js` if it prints keys (check with `grep -n "key" js/staff-*.js`)
- Test: `netlify/functions/tests/key-mask.test.mjs` (pure functions run in Node)

**Interfaces:**
- Produces: `maskKey(key: string) → string` (split on `-`; keep first and last group, others `•••••`; a key without `-` keeps its first 4 and last 4 characters); `keyField(key: string, { copy: (text) => Promise<boolean>, revealMs = 30000, setTimer = setTimeout, clearTimer = clearTimeout } = {}) → HTMLElement` (a `.kbox` with the masked text, Show/Hide and Copy buttons; Copy calls `copy(fullKey)` without revealing).

- [ ] **Step 1: Write failing tests:** `maskKey('EXILE-PRVW1-ACTIV-7K2M9-QF4XD') === 'EXILE-•••••-•••••-•••••-QF4XD'`; `maskKey('ABCD1234WXYZ') === 'ABCD••••WXYZ'`; `maskKey('')=== ''`; a reveal timer test with injected `setTimer` that captures the callback and asserts it re-masks (export a pure `revealState(now, revealedAt, revealMs)` helper for this).
- [ ] **Step 2:** run → fail. **Step 3:** implement and replace every printed key with `keyField`. **Step 4:** run → pass; in preview, Licenses, Overview "Show key", Order history and staff Orders show masked keys.
- [ ] **Step 5:** Commit `feat: hide license keys until Show`.

### Task 6: Dashboard shell (menu, header, width, chat, phone)

**Files:**
- Modify: `dashboard.html` (sidebar markup: group headers as buttons with `data-group`, Quick links group, Profile item replacing Account settings, role under name; page headers to the pattern `.dash-head` with `.crumb`, `h1`, `p`, `.dash-actions`), `js/dashboard.js` (fold state in `localStorage` key `exile:navFold`, default folded "Your account" for staff; menu fade when scrollable; Licenses count = active keys), `css/account.css` / `css/admin-extra.css` (one content width `--dash-max: 1240px`, right column grid, two-per-row cards ≤ 620px), `js/site.js` (no chat launcher when `localStorage['exile:isStaff']==='1'` or `<body data-staff>`, set by dashboard.js)

- [ ] **Step 1:** Implement; menu groups toggle with `aria-expanded`; fade element `.nav-fade` shown when `scrollHeight > clientHeight + scrollTop + 4`.
- [ ] **Step 2: Verify in preview** (1440×900 and 390×844): as `staff@`, every staff item is reachable (scroll or fold), "Your account" starts folded, role badge under the name, no chat button; as a customer, Quick links present, chat button present and not covering content, cards two per row on the phone.
- [ ] **Step 3:** `npm test && npm run build` pass. Commit `feat: dashboard menu, headers and layout`.

### Task 7: Customer pages (overview, licenses, downloads, setup)

**Files:**
- Modify: `js/dashboard.js`, `dashboard.html`, `css/account.css`

- [ ] **Step 1:** Overview: number cards with icons; link cards with icon and arrow; right column with status (from `js/status.js`), latest news (forum `news` section, 3 newest via `sectionSummary('news')`, else the update log) and the Discord card (`/discord`); game picker chips shown only when the account has keys for 2+ products, filtering the page.
- [ ] **Step 2:** Licenses grouped by product (art from the catalog page image, name, game), sorted active → not started; expired folded under "Show N expired keys" with "Buy more time".
- [ ] **Step 3:** Downloads grouped by product; the loader (`.exe`) marked "Start here"; any other file listed as "Also available" with the line "Only needed if the loader can't set things up for you."
- [ ] **Step 4:** Setup guide grouped by product.
- [ ] **Step 5: Verify in preview** as a customer with expired, active and not-started keys. `npm test && npm run build`. Commit `feat: customer dashboard pages by game`.

### Task 8: Customer profile (Profile and Settings)

**Files:**
- Modify: `dashboard.html` (route `profile`), `js/dashboard.js`, `css/account.css`
- Create: `js/dashboard-profile.js` (renders the profile from `/api/me` `profile`; Link Discord flow)
- Modify: `account.html` / `js/account.js`: a signed-in, confirmed visitor with nothing else to do is sent to `dashboard.html#profile` (sign-in, sign-up, verify and reset flows stay on `account.html`)

- [ ] **Step 1:** Profile tab: cover + initials avatar + username + "Member since" + badges (Email confirmed, Discord linked · name, Verified buyer if any paid order, N reviews · ★ avg) + numbers (games owned, active keys, days as a member) + "Link your Discord" card (button → `discord-link {action:'code'}` → shows the code, a countdown and "In our Discord, type `/link code:XXXXXXXX`"; linked → name + Unlink) + their reviews.
- [ ] **Step 2:** Settings tab: username (read-only with a link to change if the forum allows), "Send a password reset link", delete account form: same calls as `js/account.js` (`sendPasswordReset`, `deleteAccount` from `js/forum-data.js`).
- [ ] **Step 3: Verify in preview:** link flow shows a code; after the preview handler marks it linked (preview: `discord-link {action:'code'}` immediately links as `preview#0001` on the next `/api/me`), the badge shows. `npm test && npm run build`. Commit `feat: customer profile page`.

### Task 9: Staff Sales page

**Files:**
- Modify: `dashboard.html` (sales page: four cards, chart with 7/30/90 switch, best-selling plans, the existing stock and recent orders sections), `js/dashboard.js` (`STAFF_PAGES.sales = ['sales.view', 'orders.view']`), `js/admin.js` (`renderOverview` uses `/api/staff-sales` for money when `can('sales.view')`; hides money and shows counts only when just `orders.view`; recent orders table only with `orders.view`, otherwise the lock note), `css/admin-extra.css` (bars)

- [ ] **Step 1:** Implement; chart bars are `<div>`s with `title="Dec 3 · $84.47 · 5 orders"`; zero days drawn as a 2px stub.
- [ ] **Step 2: Verify in preview** as `staff@` (everything), `manager@` (cards + chart + plans, lock note, no order table, network shows no `orders` read: check `js/admin.js` doesn't call `loadOrders` without `orders.view`) and `support@` (no Sales item). Commit `feat: sales chart for See sales`.

### Task 10: Products editor in tabs

**Files:**
- Modify: `dashboard.html` (products page: tab bar `Details · Plans & prices · Requirements · Setup steps · Download · Program updates`; sections get `data-ptab`), `js/admin.js` (tab switching; dirty tracking already exists as `editor.dirty`: drive the pinned `.save-bar` text "Unsaved changes" + Discard (reload product) + Save), `css/admin-extra.css` (`.save-bar{position:sticky;bottom:12px}`, custom checkbox `appearance:none`, file inputs wrapped in a `.drop` label that accepts drag-and-drop)

- [ ] **Step 1:** Implement; a tab with unsaved changes shows a dot.
- [ ] **Step 2: Verify in preview:** change a price → bar turns yellow; Discard restores; Save saves; file pickers accept a dropped file. Commit `feat: products editor in tabs`.

### Task 11: Orders table

**Files:** Modify `js/admin.js` (orders table render), `css/admin-extra.css`

- [ ] **Step 1:** Each row: Order, Date, Email, Product, Price, Status, "⋯" menu (Resend key email: `orders.manage`; Copy key; Open customer: `customers.view`). Clicking a row (not the menu) opens the customer profile (Task 12) with that order highlighted in its Orders tab; orders with no account open a small order summary card instead. Menus close on outside click and Escape.
- [ ] **Step 2: Verify in preview;** commit `feat: quieter orders table`.

### Task 12: Staff view of a customer (full profile)

**Files:**
- Modify: `js/staff-account-page.js` (`renderPanel` → the profile layout), `dashboard.html` (`#acctPanel` container), `css/admin-extra.css`

**Interfaces:**
- Consumes: `/api/staff-account` extras (Task 4), `/api/staff-note` (Task 4), `keyField` (Task 5), existing action handlers (`openAction`, `openGenerate`).
- Produces: `openAccount(uid, { tab = 'overview', order = null } = {})` (used by Task 11).

- [ ] **Step 1:** Header (cover, initials avatar, name, status badge: Banned › Active customer › No active key, email, forum name, joined, last seen as relative time, badges), actions (Message → `#chats` filtered to the uid if a chat exists, Generate keys, ⋯ → Copy account ID), tabs Overview / Keys / Orders / Staff log, right column (facts, staff note textarea saving on blur with "Saved" / error text, Danger zone with Ban/Delete via the existing actions).
- [ ] **Step 2:** Activity timeline on Overview from: orders (bought), staff log entries of the keys (already fetched for key cards), reviews, Discord linked, account created; newest first, max 20.
- [ ] **Step 3: Verify in preview:** Player shows 2 orders in the header and in the Orders tab (bug fixed); note saves; key hidden. `npm test && npm run build`. Commit `feat: full customer profile for staff`.

### Task 13: Final check and PR

- [ ] `npm test` (all pass), `npm run build` (no errors), screenshots at 1440 and 390 of: customer overview, licenses, downloads, profile; staff sales as owner/manager/support, products, orders, customer profile.
- [ ] Update `docs/superpowers/specs/…` status if anything changed; push the branch; update PR #2's description (what changed, the new env-free bot command `/link` needs the bot redeployed and commands re-registered).
