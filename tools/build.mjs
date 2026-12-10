// Builds the folder Netlify publishes:  npm run build  ->  dist/
//
//   - copies the pages (*.html in the repo root), robots.txt and the css/, js/
//     and assets/ folders; nothing else in the repo reaches the web
//   - puts a second copy of css/, js/ and assets/ under /v/<hash>/ and points
//     every page at it, so those files can be cached for a year: when any of
//     them changes the hash changes, and with it every address
//   - adds the canonical / Open Graph / Twitter tags to each page's <head>
//   - writes sitemap.xml and the icon files crawlers ask for by name
//   - stops with an error if a page or script refers to a local file that
//     does not exist
//
// Plain Node (18+), no dependencies.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

const SITE = 'https://exilecheats.net';
const SITE_NAME = 'Exile Cheats';
const DEFAULT_DESCRIPTION = 'Private game software. Live status, forum and downloads.';
const OG_IMAGE_FILE = 'assets/og-card.jpg';
const OG_IMAGE = { url: `${SITE}/${OG_IMAGE_FILE}`, width: 1200, height: 630 };

// Folders copied whole, once as they are and once under /v/<hash>/.
const ASSET_DIRS = ['css', 'js', 'assets'];
// Files from the repo root that are published besides the pages.
const ROOT_FILES = ['robots.txt'];

// Pages search engines must not list.
const NOINDEX = new Set(['admin.html', 'dashboard.html', 'account.html', 'forum-user.html', 'forum-search.html', '404.html']);
// Pages that get no canonical / og:url: the 404 page is shown at any address,
// and the forum pages show a different section, thread or member depending on
// the ?query, so one fixed canonical would tell search engines that every
// thread is the same page.
const NO_CANONICAL = new Set(['404.html', 'forum-section.html', 'forum-thread.html', 'forum-user.html', 'forum-search.html']);
// Listed in sitemap.xml, in this order (left out, with a warning, if absent).
const SITEMAP_PAGES = [
  'index.html', 'products.html', 'exile-rr.html', 'exile-fn.html', 'exile-apex.html',
  'status.html', 'download.html', 'faq.html', 'forum.html', 'privacy.html', 'tos.html', 'refund.html',
];

const errors = [];
const warnings = [];

// ---------------------------------------------------------------- helpers

const toPosix = (p) => p.split(path.sep).join('/');

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function writeFile(rel, data) {
  const target = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
}

const isExternal = (url) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url);
// A value assembled by a script (template literal or string concatenation):
// it can be rewritten by its prefix but not checked.
// Addresses answered by a function outside /api/ (netlify/functions/discord-invite.mjs).
const FUNCTION_ROUTES = new Set(['discord']);
const isDynamic = (url) => /[${}'"`+<>\s]/.test(url);
const stripQuery = (url) => url.replace(/[?#].*$/, '');
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const escapeAttr = (s) => s.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pageUrl = (name) => (name === 'index.html' ? `${SITE}/` : `${SITE}/${name.replace(/\.html$/, '')}`);

// ---------------------------------------------------------- collect input

const pages = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.html'))
  .map((e) => e.name)
  .sort();

if (!pages.includes('index.html')) errors.push('index.html is missing from the repo root.');
if (!pages.includes('404.html')) errors.push('404.html is missing from the repo root.');

// path relative to the repo root (posix) -> Buffer
const assets = new Map();
for (const dir of ASSET_DIRS) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) { errors.push(`The ${dir}/ folder is missing.`); continue; }
  for (const file of walk(full)) assets.set(toPosix(path.relative(ROOT, file)), fs.readFileSync(file));
}
if (!assets.has(OG_IMAGE_FILE)) errors.push(`${OG_IMAGE_FILE} is missing (the link-preview picture; see tools/cut-logos.mjs).`);

const hasher = createHash('sha256');
for (const rel of [...assets.keys()].sort()) {
  hasher.update(rel).update('\0').update(assets.get(rel)).update('\0');
}
const HASH = hasher.digest('hex').slice(0, 10);
const V = `/v/${HASH}`;

// Everything a page may link to, as paths from the site root.
const published = new Set([
  ...pages, ...assets.keys(),
  'sitemap.xml', 'favicon.ico', 'apple-touch-icon.png', 'apple-touch-icon-precomposed.png',
]);
for (const f of ROOT_FILES) if (fs.existsSync(path.join(ROOT, f))) published.add(f);

// ------------------------------------------------ rewriting and checking

const ASSET_REF = new RegExp(`^(?:\\./|/)?((?:${ASSET_DIRS.join('|')})/.+)$`);

// Returns the /v/<hash>/ address for a reference into css/, js/ or assets/
// (null for anything else) and records the reference if the file is missing.
function versioned(url, page) {
  if (isExternal(url)) return null;
  const m = ASSET_REF.exec(url);
  if (!m) return null;
  if (!isDynamic(m[1]) && !assets.has(safeDecode(stripQuery(m[1])))) errors.push(`${page}: "${url}" does not exist`);
  return `${V}/${m[1]}`;
}

// Checks a link or file reference that is not under css/, js/ or assets/.
// On the 404 page it also returns the address made root-relative, because
// that page is shown at any depth (/a/b/c) where "index.html" would resolve
// against the wrong folder.
function checkLink(url, page, attr) {
  if (!url || url.startsWith('#') || url.startsWith('?') || isExternal(url) || isDynamic(url)) return null;
  const clean = safeDecode(stripQuery(url)).replace(/^\.\//, '').replace(/^\//, '');
  if (clean.startsWith('api/') || clean.startsWith('.netlify/') || FUNCTION_ROUTES.has(clean)) return null;
  let file = clean;
  if (file === '') file = 'index.html';
  else if (file.endsWith('/')) file += 'index.html';
  else if (!path.posix.extname(file)) file += '.html';
  if (!published.has(file)) errors.push(`${page}: ${attr}="${url}" does not exist`);
  if (page === '404.html' && !url.startsWith('/')) {
    const rest = url.replace(/^\.\//, '');
    return /^index\.html(?=$|[?#])/.test(rest) ? '/' + rest.slice('index.html'.length) : '/' + rest;
  }
  return null;
}

const ATTR = /(?<![\w-])(href|src|poster|srcset|imagesrcset)(\s*=\s*)(["'])(.*?)\3/gis;
const CSS_URL = /url\(\s*(["']?)([^"')]+)\1\s*\)/gi;
const IMPORT_FROM = /(\bfrom\s*)(["'])([^"']+)\2/g;
const IMPORT_BARE = /(\bimport\s*\(?\s*)(["'])([^"']+)\2/g;

function rewriteMarkup(html, page, { strict }) {
  html = html.replace(ATTR, (all, name, eq, q, value) => {
    const lower = name.toLowerCase();
    if (lower === 'srcset' || lower === 'imagesrcset') {
      const out = value.split(',').map((part) => {
        const m = /^(\s*)(\S+)(.*)$/s.exec(part);
        if (!m) return part;
        const v = versioned(m[2], page);
        if (v) return m[1] + v + m[3];
        if (strict) checkLink(m[2], page, lower);
        return part;
      }).join(',');
      return `${name}${eq}${q}${out}${q}`;
    }
    const url = value.trim();
    const v = versioned(url, page);
    if (v) return `${name}${eq}${q}${v}${q}`;
    if (strict) {
      const fixed = checkLink(url, page, lower);
      if (fixed) return `${name}${eq}${q}${fixed}${q}`;
    }
    return all;
  });
  html = html.replace(CSS_URL, (all, q, url) => {
    const v = versioned(url.trim(), page);
    return v ? `url(${q}${v}${q})` : all;
  });
  return html;
}

function rewriteInlineScript(code, page) {
  const swap = (all, lead, q, spec) => {
    const v = versioned(spec, page);
    return v ? `${lead}${q}${v}${q}` : all;
  };
  code = code.replace(IMPORT_FROM, swap).replace(IMPORT_BARE, swap);
  // Markup inside strings (innerHTML templates): same rewrite, nothing checked
  // beyond references that are complete file names.
  return rewriteMarkup(code, page, { strict: false });
}

const SCRIPT_BLOCK = /(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi;

function rewritePage(html, page) {
  let out = '';
  let last = 0;
  for (const m of html.matchAll(SCRIPT_BLOCK)) {
    out += rewriteMarkup(html.slice(last, m.index), page, { strict: true });
    out += rewriteMarkup(m[1], page, { strict: true }) + rewriteInlineScript(m[2], page) + m[3];
    last = m.index + m[0].length;
  }
  return out + rewriteMarkup(html.slice(last), page, { strict: true });
}

// ------------------------------------------------------------- head tags

function parseAttrs(tag) {
  const attrs = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3];
  }
  return attrs;
}

// Tag bodies may hold ">" inside a quoted value.
const TAG_BODY = String.raw`(?:"[^"]*"|'[^']*'|[^>"'])*`;
const META_LINE = new RegExp(String.raw`(^[ \t]*)?(<meta\b${TAG_BODY}>)([ \t]*\r?\n)?`, 'gim');
const HEAD_TAG = new RegExp(String.raw`<(meta|link)\b${TAG_BODY}>`, 'gi');

function injectHead(html, page) {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(html);
  if (!headMatch) { errors.push(`${page}: no <head> found`); return html; }
  let head = headMatch[1];

  // Tags whose value is decided here: drop whatever the page has. On a page
  // that must not be listed, a robots tag that does not say noindex goes too.
  const OWNED = new Set(['og:image', 'og:image:width', 'og:image:height', 'og:image:secure_url', 'twitter:image', 'twitter:card']);
  const keyOf = (attrs) => (attrs.property || attrs.name || '').toLowerCase();
  head = head.replace(META_LINE, (all, indent, tag, lineEnd) => {
    const a = parseAttrs(tag);
    const key = keyOf(a);
    const drop = OWNED.has(key) || (key === 'robots' && NOINDEX.has(page) && !/noindex/i.test(a.content || ''));
    if (!drop) return all;
    return indent !== undefined && lineEnd !== undefined ? '' : (indent || '') + (lineEnd || '');
  });

  const metas = new Map();
  let canonical = false;
  for (const m of head.matchAll(HEAD_TAG)) {
    const a = parseAttrs(m[0]);
    if (m[1].toLowerCase() === 'meta') { const k = keyOf(a); if (k && !metas.has(k)) metas.set(k, a.content || ''); }
    else if ((a.rel || '').toLowerCase().split(/\s+/).includes('canonical')) canonical = true;
  }

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(head);
  const title = (titleMatch ? titleMatch[1] : '').replace(/\s+/g, ' ').trim();
  if (!title) errors.push(`${page}: no <title>`);
  const description = (metas.get('description') || '').trim() || DEFAULT_DESCRIPTION;
  const ogTitle = metas.get('og:title') || title;
  const ogDescription = metas.get('og:description') || description;

  const tags = [];
  const meta = (attr, key, content) => { if (!metas.has(key)) tags.push(`<meta ${attr}="${key}" content="${escapeAttr(content)}">`); };

  if (!NO_CANONICAL.has(page)) {
    if (!canonical) tags.push(`<link rel="canonical" href="${pageUrl(page)}">`);
    meta('property', 'og:url', pageUrl(page));
  }
  if (NOINDEX.has(page)) meta('name', 'robots', 'noindex');
  meta('property', 'og:site_name', SITE_NAME);
  meta('property', 'og:type', 'website');
  meta('property', 'og:title', ogTitle);
  meta('property', 'og:description', ogDescription);
  meta('property', 'og:image', OG_IMAGE.url);
  meta('property', 'og:image:width', String(OG_IMAGE.width));
  meta('property', 'og:image:height', String(OG_IMAGE.height));
  meta('name', 'twitter:card', 'summary_large_image');
  meta('name', 'twitter:title', ogTitle);
  meta('name', 'twitter:description', ogDescription);
  meta('name', 'twitter:image', OG_IMAGE.url);

  // Put them before the first <link> (after the page's own meta tags), or at
  // the end of the head when there is none.
  const eol = head.includes('\r\n') ? '\r\n' : '\n';
  const at = /^([ \t]*)<link\b/im.exec(head);
  if (at) {
    const block = tags.map((t) => at[1] + t + eol).join('');
    head = head.slice(0, at.index) + block + head.slice(at.index);
  } else {
    head = head.replace(/\s*$/, '') + eol + tags.map((t) => '  ' + t + eol).join('');
  }

  const start = headMatch.index + headMatch[0].indexOf(headMatch[1]);
  return html.slice(0, start) + head + html.slice(start + headMatch[1].length);
}

// Relative imports between the scripts, and relative url()s in the stylesheets,
// must resolve too: a missing module stops the whole page from running.
function checkAssetInternals() {
  for (const [rel, data] of assets) {
    const dir = path.posix.dirname(rel);
    const refs = [];
    if (/\.m?js$/i.test(rel)) {
      // Comments are dropped first so an example in a comment is not taken
      // for an import ("//" only counts at the start of a line or after a
      // space, which leaves "https://" alone).
      const code = data.toString('utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|\s)\/\/.*$/gm, '$1');
      const patterns = [
        /(?:^|[\n;])\s*(?:import|export)\b[^'"`;]*?\bfrom\s*["']([^"']+)["']/g,
        /(?:^|[\n;])\s*import\s*["']([^"']+)["']/g,
        /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
      ];
      for (const re of patterns) for (const m of code.matchAll(re)) refs.push(m[1]);
    } else if (/\.css$/i.test(rel)) {
      for (const m of data.toString('utf8').matchAll(CSS_URL)) refs.push(m[2].trim());
      for (const m of data.toString('utf8').matchAll(/@import\s+["']([^"']+)["']/g)) refs.push(m[1]);
    }
    for (const ref of refs) {
      if (isExternal(ref) || ref.startsWith('#') || ref.startsWith('%23') || ref.startsWith('data:') || isDynamic(ref)) continue;
      const clean = safeDecode(stripQuery(ref));
      if (!clean) continue;
      const target = clean.startsWith('/')
        ? clean.slice(1)
        : path.posix.normalize(path.posix.join(dir, clean));
      if (/\.m?js$/i.test(rel) && !/^\.{0,2}\//.test(clean)) {
        errors.push(`${rel}: import "${ref}" is not a relative path or a full address, a browser cannot load it`);
      } else if (!published.has(target)) {
        errors.push(`${rel}: "${ref}" does not exist`);
      }
    }
  }
}

// A PNG wrapped in an .ico container (valid since Windows Vista, understood by
// every browser), so /favicon.ico is a real icon file and not a renamed PNG.
function pngToIco(png) {
  const isPng = png.length > 24 && png.readUInt32BE(0) === 0x89504e47;
  if (!isPng) return png;
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width > 256 || height > 256) return png;
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0);            // reserved
  header.writeUInt16LE(1, 2);            // type: icon
  header.writeUInt16LE(1, 4);            // one picture
  header.writeUInt8(width % 256, 6);     // 0 means 256
  header.writeUInt8(height % 256, 7);
  header.writeUInt8(0, 8);               // no palette
  header.writeUInt8(0, 9);               // reserved
  header.writeUInt16LE(1, 10);           // colour planes
  header.writeUInt16LE(32, 12);          // bits per pixel
  header.writeUInt32LE(png.length, 14);  // size of the picture data
  header.writeUInt32LE(22, 18);          // where it starts
  return Buffer.concat([header, png]);
}

// ------------------------------------------------------------------ build

const builtPages = new Map();
for (const page of pages) {
  const source = fs.readFileSync(path.join(ROOT, page), 'utf8');
  builtPages.set(page, rewritePage(injectHead(source, page), page));
}
checkAssetInternals();

const sitemapPages = SITEMAP_PAGES.filter((p) => {
  if (!pages.includes(p)) { warnings.push(`sitemap: ${p} does not exist, left out`); return false; }
  if (/<meta\b[^>]*name=["']robots["'][^>]*noindex/i.test(builtPages.get(p))) { warnings.push(`sitemap: ${p} is marked noindex, left out`); return false; }
  return true;
});
const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...sitemapPages.map((p) => `  <url><loc>${pageUrl(p)}</loc></url>`),
  '</urlset>',
  '',
].join('\n');

if (errors.length) {
  const unique = [...new Set(errors)];
  console.error(`\nBuild failed: ${unique.length} problem${unique.length === 1 ? '' : 's'}\n`);
  for (const e of unique) console.error('  - ' + e);
  console.error('\nNothing was written to dist/.\n');
  process.exit(1);
}

fs.rmSync(DIST, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
fs.mkdirSync(DIST, { recursive: true });

let fileCount = 0;
let byteCount = 0;
const emit = (rel, data) => { writeFile(rel, data); fileCount += 1; byteCount += Buffer.byteLength(data); };

for (const [page, html] of builtPages) emit(page, html);
for (const f of ROOT_FILES) {
  const full = path.join(ROOT, f);
  if (fs.existsSync(full)) emit(f, fs.readFileSync(full));
  else warnings.push(`${f} does not exist, not published`);
}
for (const [rel, data] of assets) {
  emit(rel, data);
  emit(`v/${HASH}/${rel}`, data);
}
emit('sitemap.xml', sitemap);

const favicon = assets.get('assets/favicon.png');
if (favicon) emit('favicon.ico', pngToIco(favicon));
else warnings.push('assets/favicon.png does not exist, no /favicon.ico written');
const touchIcon = assets.get('assets/apple-touch-icon.png') || favicon;
if (touchIcon) {
  emit('apple-touch-icon.png', touchIcon);
  emit('apple-touch-icon-precomposed.png', touchIcon);
}

for (const w of [...new Set(warnings)]) console.warn('warning: ' + w);
console.log(
  `Built dist/: ${builtPages.size} pages, ${assets.size} css/js/asset files (also under ${V}/), ` +
  `${sitemapPages.length} sitemap entries. ${fileCount} files, ${byteCount.toLocaleString('en-US')} bytes. Hash ${HASH}.`
);
