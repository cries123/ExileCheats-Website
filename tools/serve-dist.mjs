// Serves dist/ on this machine roughly the way Netlify will, to check a build
// before it is pushed:
//
//   npm run build
//   node tools/serve-dist.mjs            -> http://localhost:3461
//   node tools/serve-dist.mjs 8080       -> another port
//
// Like Netlify it answers /products from products.html, shows 404.html (with
// a 404 status) for anything unknown, and sends the headers from netlify.toml.
// It does not run the functions: /api/* answers 404 here. HSTS is left out,
// because this server speaks plain http.
//
// With CSP_REPORT=1 the browser is also asked to report anything the
// Content-Security-Policy blocked, and each report is printed.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.argv[2]) || 3461;
const REPORT = process.env.CSP_REPORT === '1';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.zip': 'application/zip',
};

// The [[headers]] blocks of netlify.toml: [{ match: RegExp, values: {name: value} }]
function readHeaderRules() {
  const rules = [];
  let rule = null;
  let inValues = false;
  for (const raw of fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) {
      inValues = line === '[headers.values]';
      if (line === '[[headers]]') { rule = { match: null, values: {} }; rules.push(rule); }
      else if (!inValues) rule = null;
      continue;
    }
    const m = /^([\w-]+)\s*=\s*"((?:[^"\\]|\\.)*)"\s*$/.exec(line);
    if (!m || !rule) continue;
    if (m[1] === 'for' && !inValues) {
      const pattern = m[2].replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/:[\w]+/g, '[^/]+');
      rule.match = new RegExp('^' + pattern + '$');
    } else if (inValues) {
      rule.values[m[1]] = m[2];
    }
  }
  return rules.filter((r) => r.match);
}
const RULES = readHeaderRules();

function headersFor(urlPath) {
  const out = {};
  for (const rule of RULES) {
    if (!rule.match.test(urlPath)) continue;
    for (const [name, value] of Object.entries(rule.values)) {
      if (name.toLowerCase() === 'strict-transport-security') continue;
      out[name] = out[name] ? `${out[name]}, ${value}` : value;
    }
  }
  if (REPORT && out['Content-Security-Policy']) out['Content-Security-Policy'] += '; report-uri /__csp-report';
  return out;
}

function resolveFile(urlPath) {
  const rel = path.posix.normalize(decodeURIComponent(urlPath)).replace(/^\/+/, '');
  if (rel.startsWith('..')) return null;
  const candidates = rel === '' || rel.endsWith('/')
    ? [rel + 'index.html']
    : [rel, rel + '.html', rel + '/index.html'];
  for (const c of candidates) {
    const full = path.join(DIST, c);
    if (full.startsWith(DIST) && fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  }
  return null;
}

http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/__csp-report') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      try {
        const r = JSON.parse(body)['csp-report'] || {};
        console.log(`CSP-BLOCKED ${r['effective-directive'] || r['violated-directive']} ${r['blocked-uri']} on ${r['document-uri']}`);
      } catch { console.log('CSP-BLOCKED ' + body.slice(0, 300)); }
      res.writeHead(204).end();
    });
    return;
  }

  let file = null;
  try { file = resolveFile(urlPath); } catch { /* bad escape in the address */ }
  const status = file ? 200 : 404;
  if (!file) file = path.join(DIST, '404.html');
  if (!fs.existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found (run npm run build first)'); return; }

  const data = fs.readFileSync(file);
  res.writeHead(status, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': data.length,
    ...headersFor(urlPath),
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Serving dist/ at http://localhost:${PORT} (${RULES.length} header rules from netlify.toml${REPORT ? ', CSP reports on' : ''})`);
});
