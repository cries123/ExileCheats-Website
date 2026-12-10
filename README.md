# Exile Cheats website

The site at https://exilecheats.net: product pages, a Buy now page, a live status page, a forum, customer accounts with a dashboard, and an admin panel.

Static HTML, CSS and JavaScript with no framework. Accounts and data are in Firebase (Authentication, Firestore, Storage). The server side is a set of Netlify Functions. Netlify builds and publishes the site from the `master` branch.

## Pages

| Page | What it is |
|---|---|
| `index.html` | Home: hero with the illustrated menu preview, products, how it works |
| `products.html` | Buy now: plan picker, discount code, hand-off to checkout |
| `exile-rr.html` | Exile RR: features, key prices, requirements and setup guide |
| `exile-fn.html`, `exile-apex.html` | Products that are not released yet: what is planned |
| `status.html` | Live status of each product and the update log |
| `faq.html` | Questions and answers |
| `forum.html`, `forum-section.html`, `forum-thread.html`, `forum-user.html`, `forum-search.html` | The forum |
| `account.html` | Sign in, sign up, confirm email, reset password, delete account |
| `dashboard.html` | A customer's keys, downloads, setup guide, HWID reset and order history |
| `admin.html` | Admin panel: catalog, key stock, orders, discount codes, status, update log |
| `tos.html`, `privacy.html`, `refund.html` | Policies |
| `404.html` | Shown for any unknown address |

## Where things live

```
css/                 styles.css is shared by every page; the other files belong to one area each
js/                  browser scripts (ES modules unless noted)
  catalog.js         products, plans, prices, requirements and setup steps: the one source for all pages
  product-page.js    draws prices, plans and the setup guide from the catalog on the public pages
  store.js           the Buy now page
  status.js          reads the live status record
  firebase.js        the Firebase app used by the public pages and the admin panel
  forum-data.js      the account and forum layer; picks the real backend or the preview one
  api.js             calls to the site's own server (/api/*); api-preview.js answers in preview mode
  site.js, main.js, menu-demo.js   plain scripts: menu and FAQ accordion, home page animation, menu preview
assets/              images
netlify/functions/   the server: one file per /api/<name> endpoint, shared helpers in lib/
tools/build.mjs      the build
tools/serve-dist.mjs serves a finished build locally
firestore.rules      who may read and write what in Firestore
storage.rules        who may read and write what in Firebase Storage
netlify.toml         build command, publish folder and response headers
```

## Prices, plans and setup steps

They are written once, in the `catalog` collection in Firestore, and edited from the admin panel. `js/catalog.js` holds the defaults that show until the saved catalog loads, and if it cannot be reached. No page has a price or a setup step written into its HTML: mark an element with `data-from-price`, `data-stage`, `data-plans`, `data-requirements` or `data-setup` and `js/product-page.js` fills it in (the comment at the top of that file explains each one).

## Firebase

- **Authentication**: email and password. The forum account is the site account. Buying, linking a key, downloading and HWID resets need a confirmed email.
- **Firestore**: catalog, status, update log, forum, key stock, orders, discount codes. The rules are in `firestore.rules`.
- **Storage**: one zip per product under `downloads/`. Nobody can read it from a browser; the dashboard gets a short-lived link from `/api/download`. The rules are in `storage.rules`.

`firebase.json` points the Firebase CLI at the two rules files. Publishing the rules is a separate step from publishing the site and is done with the Firebase CLI by the owner.

## Staff

The owner is the one admin account (its UID is in `netlify/functions/lib/config.mjs` and both rules files). The owner can do everything, and alone can add staff, change roles and permissions, send test emails and use the settings.

Staff use the same dashboard as customers and see the tools their permissions allow. The owner manages them on the dashboard's Staff page:

- **Roles** (`staff_roles`) are named sets of permissions. Support, Moderator and Manager are created the first time the Staff page opens; all three can be changed or deleted.
- **Staff members** (`staff_members/{uid}`) each have a role, plus "always allow" and "never allow" changes for that person. "Never allow" wins.
- The server works out each member's permissions and stores them on their record. The Firestore and Storage rules read that list, and every staff endpoint checks it on each call, so a change applies at once.
- The permissions are listed in `netlify/functions/lib/permissions.mjs`, with their labels in `js/staff-permissions.js`. Keep those two and the rules in step when adding one.

## Server (Netlify Functions)

Each file in `netlify/functions/` answers `POST /api/<name>` with JSON: `{ ok: true, ... }` or `{ ok: false, code, message }`. The caller is identified by a Firebase ID token. `js/api.js` is the only place the browser calls them from.

They need these environment variables, set in Netlify and never in the repository:

| Variable | Used for |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | the Firebase Admin SDK (service-account JSON, raw or base64). `FIREBASE_SERVICE_ACCOUNT_KEY` also works |
| `RESEND_API_KEY` | sending email through Resend |
| `MAIL_FROM` | the From line of those emails |
| `KEYAUTH_SELLER_KEY` | checking keys, resetting HWIDs and the staff tools in KeyAuth (needs KeyAuth's Seller plan) |
| `KEYAUTH_SUBSCRIPTION` | optional: the KeyAuth subscription name that "add time to every active key" extends, if it isn't `default` |
| `DISCORD_BOT_TOKEN` | live chat: the chat bot's token, for opening threads and posting customer messages |
| `DISCORD_CHAT_CHANNEL_ID` | live chat: the staff channel that holds one thread per chat |
| `DISCORD_OWNER_ID` | live chat: the owner's Discord user ID, so the owner can answer |
| `CHAT_BOT_SECRET` | live chat: a long random value shared with the bot, which sends it with every reply |
| `DISCORD_INVITE` | optional: a different public Discord invite (e.g. `https://discord.gg/abc123`). `/discord` redirects to the invite and the home page shows its member and online counts; without this setting the built-in invite in `netlify/functions/community.mjs` is used |

Live chat is answered from Discord by staff, through the always-on bot in `bot/` (setup steps in `bot/README.md`). Without these settings the chat still works on the site, but nobody is told about new messages.
| `SITE_URL` | the address used in email links |

An endpoint whose variable is missing answers `not-configured`. No payment provider is connected yet, so `/api/checkout` always answers `not-configured` and the Buy now page says checkout is not open.

## Build

```
npm run build
```

writes `dist/`, the only folder Netlify publishes. The build copies the pages, `css/`, `js/` and `assets/`, adds the canonical and link-preview tags to each page from its `<title>` and meta description, points every page at cache-safe copies of the files, writes `sitemap.xml`, and stops with an error if a page or script refers to a file that does not exist.

To look at a finished build the way Netlify serves it (without the functions):

```
node tools/serve-dist.mjs
```

`npm test` runs the tests for the functions.

## Local preview

No build is needed to work on the pages. Serve the repository folder and open it on `localhost`:

```
npx serve .
```

Add `?preview=1` to an address once, for example `http://localhost:3000/forum.html?preview=1`. From then on, in that tab, accounts, the forum, the dashboard and checkout use sample data kept in the browser, and nothing is sent to Firebase or to the server. `?preview=0` switches it off. Preview mode only works on `localhost`.

In preview mode any email and password sign in; an email starting with `new@` is an account that has not confirmed its address, and one starting with `staff@` is staff. The comments at the top of `js/forum-data-local.js` and `js/api-preview.js` list the sample keys and the discount code to try.

The status badge, the update log and the catalog are read from the live Firestore even in preview mode; they are public and read-only.

## Design

Dark theme, JetBrains Mono, red accent (`#EF4444`) on a near-black background (`#06060b`), frosted-glass cards. Buttons and headings are written in sentence case in the HTML (the stylesheet upper-cases buttons and the small section labels). New pages reuse the classes in `css/styles.css`.
