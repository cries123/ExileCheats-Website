import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyEmail, resetPasswordEmail, deliveryEmail, sampleEmail, esc } from '../lib/emails.mjs';
import { writePreviews } from '../lib/preview-emails.mjs';

let savedSite;
beforeEach(() => { savedSite = process.env.SITE_URL; delete process.env.SITE_URL; });
afterEach(() => { if (savedSite === undefined) delete process.env.SITE_URL; else process.env.SITE_URL = savedSite; });

const VERIFY = 'https://exilecheats.net/account.html?mode=verifyEmail&oobCode=abc123';
const RESET = 'https://exilecheats.net/account.html?mode=resetPassword&oobCode=xyz789';

function sharedChecks(email) {
  assert.ok(email.subject && email.html && email.text);
  assert.match(email.html, /^<!DOCTYPE html>/);
  assert.ok(!/<style/i.test(email.html), 'inline CSS only');
  assert.ok(!/<script/i.test(email.html));
  assert.match(email.html, /max-width:560px/);
  assert.match(email.html, /font-family:'Segoe UI', Arial/);   // a system face: web fonts don't load in mail clients
  assert.match(email.html, /src="https:\/\/exilecheats\.net\/assets\/logo-emblem\.png"[^>]*alt="Exile Cheats"/);
  assert.equal((email.html.match(/<img/g) || []).length, 1, 'the logo is the only image');
  assert.match(email.html, /display:none/);   // the hidden preheader
  for (const body of [email.html, email.text]) {
    assert.match(body, /You(&#39;|')re getting this because an Exile Cheats account uses this address\./);
    assert.match(body, /If this wasn(&#39;|')t you, ignore this email\./);
    assert.ok(!/discord/i.test(body));
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(body), 'no emoji');
  }
  assert.ok(!/<[a-z]/i.test(email.text), 'the text version has no HTML');
}

test('confirm-email message has the button, the link and a text version', () => {
  const email = verifyEmail({ link: VERIFY });
  sharedChecks(email);
  assert.match(email.html, />Confirm email<\/a>/);
  assert.ok(email.html.includes(`href="${esc(VERIFY)}"`));
  assert.ok(email.text.includes(VERIFY));
});

test('reset-password message has the button, the link and a text version', () => {
  const email = resetPasswordEmail({ link: RESET });
  sharedChecks(email);
  assert.match(email.html, />Choose a new password<\/a>/);
  assert.ok(email.html.includes(`href="${esc(RESET)}"`));
  assert.ok(email.text.includes(RESET));
});

test('delivery message shows product, plan, key, order number and the dashboard link', () => {
  const email = deliveryEmail({ productName: 'Exile RR', planDays: 7, key: 'EXILE-AAAAA-BBBBB-CCCCC', orderId: 'EX-7K2M9QF4' });
  sharedChecks(email);
  assert.match(email.subject, /Exile RR/);
  assert.match(email.subject, /EX-7K2M9QF4/);
  for (const body of [email.html, email.text]) {
    assert.ok(body.includes('Exile RR'));
    assert.ok(body.includes('7 days'));
    assert.ok(body.includes('EXILE-AAAAA-BBBBB-CCCCC'));
    assert.ok(body.includes('EX-7K2M9QF4'));
    assert.ok(body.includes('https://exilecheats.net/dashboard.html'));
  }
  assert.match(email.html, />Open your dashboard<\/a>/);
  assert.equal(deliveryEmail({ productName: 'Exile RR', planDays: 1, key: 'K', orderId: 'EX-1' }).text.includes('1 day\n'), true);
});

test('a <script> in a product name, key or order number is escaped', () => {
  const email = deliveryEmail({
    productName: '<script>alert(1)</script>',
    planDays: 7,
    key: '"><script>alert(2)</script>',
    orderId: "EX-<img src=x onerror='x'>"
  });
  assert.ok(!email.html.includes('<script'));
  assert.ok(!email.html.includes('<img src=x'));
  assert.ok(email.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(email.html.includes('&quot;&gt;&lt;script&gt;alert(2)&lt;/script&gt;'));
  assert.equal((email.html.match(/<img/g) || []).length, 1);
});

test('a link that is not http(s), or tries to break out of the attribute, cannot be injected', () => {
  const js = verifyEmail({ link: 'javascript:alert(1)' });
  assert.ok(!js.html.includes('javascript:'));
  const quote = resetPasswordEmail({ link: 'https://exilecheats.net/account.html?x="><script>alert(1)</script>' });
  assert.ok(!quote.html.includes('<script'));
  assert.ok(quote.html.includes('&quot;&gt;&lt;script&gt;'));
});

test('SITE_URL changes the logo and dashboard addresses', () => {
  process.env.SITE_URL = 'http://localhost:3457/';
  const email = sampleEmail('delivery');
  assert.ok(email.html.includes('src="http://localhost:3457/assets/logo-emblem.png"'));
  assert.ok(email.text.includes('http://localhost:3457/dashboard.html'));
});

test('sample emails exist for the three templates only', () => {
  for (const name of ['verify', 'reset', 'delivery']) assert.ok(sampleEmail(name).html);
  assert.equal(sampleEmail('other'), null);
});

test('the preview script writes the three files', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'exile-emails-'));
  try {
    await writePreviews(folder);
    for (const name of ['verify', 'reset', 'delivery']) {
      const html = await readFile(join(folder, `${name}.html`), 'utf8');
      assert.match(html, /^<!DOCTYPE html>/);
      assert.ok((await readFile(join(folder, `${name}.txt`), 'utf8')).startsWith('Subject: '));
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
