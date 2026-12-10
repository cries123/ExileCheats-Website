# Dashboard redesign: menu, layout, hidden keys, sales for managers

Date: 2026-12-10 · Status: approved by the owner ("build it", 2026-12-10)
Mockups: the "Dashboard redesign examples" page shared in the session (customer overview, licenses, downloads, sales for owner and manager, products, orders, phone).

## Why

The owner audited `dashboard.html` (customers and staff) and asked for items 1–17 of the audit. The site is becoming multi-game, staff can't reach half their menu on a normal screen, customers stream with the dashboard open, and the owner wants managers to see how the shop is doing without giving them the customer list.

## Goals

1. **Menu groups fold.** Each group header (Your account, Quick links, Shop, Site, Team) opens and closes; the choice is remembered in this browser. For staff, "Your account" starts folded. The menu scrolls on its own, and a fade with "more below ↓" shows while there is more under the fold.
2. **Name and role.** The role badge goes on its own line under the name and email; long names end in "…" on their own.
3. **Quick links group** for everyone: Store (buy more time), Status (with a live dot), Forum, Support.
4. **Account settings inside the dashboard.** `account.html`, when signed in, shows inside the dashboard's sidebar and header (the same layout), with the Account settings link marked active.
5. **Licenses count** in the menu shows active keys only ("1 active").
6. **One content width** for every dashboard page (customer and staff). The Overview gets a right column: status, latest news (from the forum's News section and the update log), Discord.
7. **Chat button:** not shown to staff. For customers it stays in the bottom-right corner and pages leave room under it, so it covers nothing.
8. **Products page in tabs:** Details · Plans & prices · Requirements · Setup steps · Download · Program updates. A Save bar stays pinned at the bottom, turns yellow with unsaved changes and offers Discard. Checkboxes and file pickers are restyled for the dark theme (file pickers become drop zones).
9. **One page-header pattern** everywhere: small breadcrumb, title, one-line subtitle, actions on the right.
10. **Keys hidden by default, for everyone (customers and staff):** shown as `EXILE-•••••-•••••-•••••-W6RLC` (prefix and last group visible). Show reveals it and it hides again after 30 seconds; Copy copies the full key without showing it. Applies to Licenses, Overview, Order history, staff Orders, Customers and anywhere else a key is printed.
11. **Licenses:** active keys first, then not started; expired keys are folded under "Show N expired keys", next to a "Buy more time" button.
12. **Downloads:** the loader is marked "Start here"; any other file of the product is listed under it as "Also available" with one line on when it's needed.
13. **Overview cards:** number cards get an icon; the three link cards get an icon and an arrow and a hover state.
14. **By game:** Licenses, Downloads and Setup guide are grouped under a game heading (art, name, game). A game picker (chips) above the Overview shows once the account has keys for more than one game, and filters the page.
15. **Phones:** the Overview's number cards are two per row.
16. **Sales for managers and owners:**
    - New permission **`sales.view`, "See sales"**: revenue totals (last 7 and 30 days, change against the 30 days before, average order), a revenue-per-day chart (7 / 30 / 90 days, hover for the day's total and order count) and best-selling plans. In dollars.
    - Given to the **Manager** role by default (and the Owner, who has everything). A one-time role upgrade adds it to the Manager role on the live site, the same way earlier permission changes were rolled out (`lib/team.mjs`, roles version 4). The owner can still change it per role on the Staff page.
    - The figures come from a new server endpoint, `POST /api/staff-sales` (needs `sales.view`), which returns totals only: no emails, keys or order ids. So a manager without "See orders" gets the figures but can't read orders.
    - The Sales page shows for anyone with `sales.view` or `orders.view`. Revenue cards and the chart need `sales.view`; the Recent orders table needs `orders.view` (without it, a short note says so). Someone with only `orders.view` sees order counts but no money.
17. **Orders table:** row actions (Resend key email, Copy key, Open customer) move into a "⋯" menu; clicking a row opens a side panel with the whole order (key hidden as in 10).

18. **Customer profile page for staff** (replaces the order side panel in 17 and today's stacked account boxes). "Open customer", a row in Customers and the customer link in an order all open it. It has:
    - a header: cover banner, a large initials avatar (colour from the name), the username, an "Active customer / No active key / Banned" badge, the email, forum name, joined date and **last seen**, then badges: Email confirmed, **Discord linked · name**, **N reviews · ★ average**;
    - actions: Message (opens their live chat if they have one), Generate keys, and "⋯" (Copy account ID);
    - tabs: **Overview** (total spent, orders, active keys, HWID resets; the active key with its tools; an activity timeline of orders, staff key changes, reviews and the Discord link, newest first), **Keys** (today's key cards and tools, keys hidden), **Orders**, **Staff log**;
    - a right column with account facts, **staff notes** and a red "Danger zone" holding Ban and Delete account;
    - the existing bug fixed where the header said "2 orders" but the Orders box said "No orders yet".
19. **The customer's own profile** (replaces "Account settings"; menu item "Profile"). Inside the dashboard: the same cover and avatar header with their username, "Member since", badges (Email confirmed, Discord linked, Verified buyer once they have a paid order, their review count), and a few numbers (games owned, active keys, days as a member). Tabs: **Profile** (the header, a "Link your Discord" card, their reviews) and **Settings** (everything on today's account page: username, password, email confirmation, sign-out everywhere if present, delete account).

### The profile extras (all four, as asked)
- **Last seen:** the account's last sign-in or token refresh from Firebase Auth (already read by the server today). Shown as "12 min ago"; staff only.
- **Review badge:** count and average of the account's reviews (`reviews` where `uid` matches, removed ones left out). Staff profile and the customer's own profile.
- **Discord linked:** new. The customer presses "Link Discord" on their profile and gets a code (8 characters, valid 10 minutes). In the Discord server they run `/link code:XXXXXXXX`; the bot sends it to a new `/api/bot-link` (bot secret, like the other bot endpoints), which saves `{ discordId, discordName, linkedAt }` on the account (server-only collection `account_discord/{uid}`). One Discord account links to one site account; linking again replaces it; Unlink is on the profile. Reviews left by a linked Discord account are tied to the profile. The bot needs the new `/link` command registered and a redeploy (it deploys from this repo on Railway).
- **Staff notes:** new. One free-text note per customer (up to 2,000 characters), saved by `/api/staff-note` in a server-only collection `staff_notes/{uid}` with who changed it and when. Readable and writable by staff with "Look up customers and keys" (`customers.view`). Never shown to the customer; deleted with the account.

## Non-goals

- No change to what data customers or staff can read, except the new `sales.view`, which only ever exposes totals.
- No refunds or cancellations (the "Refund / cancel" item in the mockup was only an example).
- The home page game switcher is a separate piece of work (still waiting on the art question).
- No uploaded profile pictures: avatars are initials. No public profiles: profiles are seen by the customer and staff only (the forum keeps its own member pages).

## Anti-goals

- A manager must never be able to read customer emails or keys through the sales feature.
- Hiding keys must never make them harder to use: Copy always works in one click.
- No made-up numbers: an empty day in the chart is a zero, and if the totals can't load the page says so.

## Constraints

- Static pages plus Netlify functions; no framework. The existing permission lists must stay in step: `js/staff-permissions.js`, `netlify/functions/lib/permissions.mjs` (and Firestore/Storage rules only if a rule needs it; this design doesn't add one).
- The preview mode (`?preview=1` on localhost, `js/api-preview.js`) must support every change, including `manager@` seeing Sales.
- Existing tests keep passing; new server code gets tests in the style of `netlify/functions/tests/`.

## Approaches considered

- **Sales figures from the browser** (computed from the orders the page already loads). Simple, but a manager would need "See orders" (all emails and keys) to see any totals. Rejected: it breaks the anti-goal.
- **Server totals endpoint** (chosen). Managers get figures without order data; the owner controls it with one permission.
- **A fixed "managers and owners" check** instead of a permission. Rejected: every other staff feature is a permission the owner can hand out, and roles can be renamed.

## Left to the builder

- Exact visuals follow the mockups; spacing and wording can be adjusted.
- How folded-group state is stored (localStorage is fine).
- How the "latest news" list is fetched (forum News section first, update log as a fallback).
