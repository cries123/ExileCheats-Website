/* ============================================================
   Exile Cheats — email templates.
   Every email the site sends is built here: one shared layout and
   three messages (confirm your email, reset your password, your key).
   Each returns { subject, html, text }.

   Written for email clients, not browsers: tables for layout, every
   style inline, no <style> block, no web fonts, one image (the logo).
   Colours are the site's own (css/styles.css :root), flattened to
   solid hex because many clients ignore rgba():
     page  #06060b  --bg-primary        text      #f0f0f5  --text-primary
     card  #0c0c14  --bg-secondary      secondary #a9a9b0  --text-secondary on the card
     inset #12121c  --bg-tertiary       tertiary  #85858d  --text-tertiary on the page
     red   #EF4444  --red               border    #1e1e28  --border-glass on the card
   ============================================================ */
import { siteUrl } from './config.mjs';

const C = Object.freeze({
  page: '#06060b',
  card: '#0c0c14',
  inset: '#12121c',
  border: '#1e1e28',
  text: '#f0f0f5',
  secondary: '#a9a9b0',
  tertiary: '#85858d',
  red: '#EF4444'
});

const FONT = "'JetBrains Mono', Consolas, 'Courier New', monospace";

/* Escapes a value for use in HTML text or inside a double-quoted attribute. */
export function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* Only http(s) links may go into an email; anything else becomes the home page. */
function safeUrl(url) {
  const text = String(url || '');
  return /^https?:\/\//i.test(text) ? text : siteUrl() + '/';
}

/* Line breaks and tabs would break the layout of the plain-text version. */
const oneLine = (value) => String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim();

const hostOf = (url) => { try { return new URL(url).host; } catch { return 'exilecheats.net'; } };

function paragraph(html, { color = C.secondary, size = 14, bottom = 16 } = {}) {
  return `<p style="margin:0 0 ${bottom}px 0;font-family:${FONT};font-size:${size}px;line-height:1.65;color:${color};">${html}</p>`;
}

function button(label, url) {
  const href = esc(safeUrl(url));
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">
  <tr>
    <td align="center" bgcolor="${C.red}" style="background-color:${C.red};border-radius:8px;">
      <a href="${href}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:14px;font-weight:700;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:8px;">${esc(label)}</a>
    </td>
  </tr>
</table>`;
}

function linkFallback(url) {
  const href = esc(safeUrl(url));
  return paragraph(
    `If the button doesn't work, copy this address into your browser:<br><a href="${href}" target="_blank" style="color:${C.red};text-decoration:underline;word-break:break-all;">${href}</a>`,
    { color: C.tertiary, size: 12, bottom: 0 }
  );
}

/* The shared layout. `body` is trusted HTML built by the functions below;
   everything dynamic inside it has already been escaped. */
export function layout({ title, preheader, heading, body }) {
  const site = siteUrl();
  const logo = esc(`${site}/assets/logo-emblem.png`);
  const home = esc(`${site}/`);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${esc(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:${C.page};">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${C.page};mso-hide:all;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background-color:${C.page};">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;">
        <tr>
          <td style="padding:0 4px 20px 4px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="vertical-align:middle;">
                  <a href="${home}" target="_blank" style="text-decoration:none;"><img src="${logo}" width="40" height="40" alt="Exile Cheats" style="display:block;border:0;outline:none;width:40px;height:40px;"></a>
                </td>
                <td style="vertical-align:middle;padding-left:12px;font-family:${FONT};font-size:16px;font-weight:700;color:${C.text};">
                  <a href="${home}" target="_blank" style="color:${C.text};text-decoration:none;">Exile Cheats</a>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td bgcolor="${C.card}" style="background-color:${C.card};border:1px solid ${C.border};border-top:2px solid ${C.red};border-radius:12px;padding:32px 28px;">
            <h1 style="margin:0 0 16px 0;font-family:${FONT};font-size:22px;line-height:1.3;font-weight:700;color:${C.text};">${esc(heading)}</h1>
            ${body}
          </td>
        </tr>
        <tr>
          <td style="padding:20px 4px 0 4px;font-family:${FONT};font-size:12px;line-height:1.7;color:${C.tertiary};">
            You're getting this because an Exile Cheats account uses this address.<br>
            <a href="${home}" target="_blank" style="color:${C.tertiary};text-decoration:underline;">${esc(hostOf(site))}</a><br>
            If this wasn't you, ignore this email.
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

function textFooter() {
  return [
    '--',
    "You're getting this because an Exile Cheats account uses this address.",
    siteUrl() + '/',
    "If this wasn't you, ignore this email."
  ].join('\n');
}

/* ---- Confirm your email ---- */
export function verifyEmail({ link }) {
  const url = safeUrl(link);
  const subject = 'Confirm your email address';
  const html = layout({
    title: subject,
    preheader: 'One step left: confirm this address to finish setting up your account.',
    heading: 'Confirm your email',
    body: [
      paragraph('Confirm this address to finish setting up your Exile Cheats account. You need a confirmed email to buy a key, link a key, download or reset your HWID.'),
      button('Confirm email', url),
      paragraph('The link works once and expires after a while. If it has stopped working, sign in and ask for a new one from your account page.'),
      linkFallback(url)
    ].join('\n')
  });
  const text = [
    'Confirm your email',
    '',
    'Confirm this address to finish setting up your Exile Cheats account. You need a confirmed email to buy a key, link a key, download or reset your HWID.',
    '',
    'Confirm email:',
    url,
    '',
    'The link works once and expires after a while. If it has stopped working, sign in and ask for a new one from your account page.',
    '',
    textFooter()
  ].join('\n');
  return { subject, html, text };
}

/* ---- Reset your password ---- */
export function resetPasswordEmail({ link }) {
  const url = safeUrl(link);
  const subject = 'Reset your Exile Cheats password';
  const html = layout({
    title: subject,
    preheader: 'Use the link inside to choose a new password.',
    heading: 'Reset your password',
    body: [
      paragraph('Someone asked to reset the password for the Exile Cheats account that uses this address. Use the button below to choose a new one.'),
      button('Choose a new password', url),
      paragraph("The link works once and expires after a while. If you didn't ask for this, you don't need to do anything: your password stays the same."),
      linkFallback(url)
    ].join('\n')
  });
  const text = [
    'Reset your password',
    '',
    'Someone asked to reset the password for the Exile Cheats account that uses this address. Use the link below to choose a new one.',
    '',
    'Choose a new password:',
    url,
    '',
    "The link works once and expires after a while. If you didn't ask for this, you don't need to do anything: your password stays the same.",
    '',
    textFooter()
  ].join('\n');
  return { subject, html, text };
}

/* ---- Your order / key delivery ---- */
function detailRow(label, value) {
  return `<tr>
  <td style="padding:6px 16px 6px 0;font-family:${FONT};font-size:13px;line-height:1.5;color:${C.tertiary};white-space:nowrap;vertical-align:top;">${esc(label)}</td>
  <td style="padding:6px 0;font-family:${FONT};font-size:13px;line-height:1.5;color:${C.text};vertical-align:top;">${esc(value)}</td>
</tr>`;
}

export function planLabel(days) {
  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) return '';
  return n + (n === 1 ? ' day' : ' days');
}

export function deliveryEmail({ productName, planDays, key, orderId }) {
  const site = siteUrl();
  const dashboard = `${site}/dashboard.html`;
  const product = oneLine(productName) || 'your product';
  const plan = planLabel(planDays);
  const licence = oneLine(key);
  const order = oneLine(orderId);

  const subject = `Your ${product} key (order ${order})`;

  const rows = [detailRow('Product', product)];
  if (plan) rows.push(detailRow('Plan', plan));
  rows.push(detailRow('Order number', order));

  const html = layout({
    title: subject,
    preheader: `Your ${product} key is inside, with where to find the download.`,
    heading: 'Your key is ready',
    body: [
      paragraph(`Thanks for your order. Here is your license key for ${esc(product)}.`),
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px 0;">
${rows.join('\n')}
</table>`,
      `<p style="margin:0 0 8px 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${C.tertiary};">License key</p>`,
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;">
  <tr>
    <td bgcolor="${C.inset}" style="background-color:${C.inset};border:1px solid ${C.border};border-radius:8px;padding:16px;font-family:${FONT};font-size:15px;line-height:1.5;font-weight:700;color:${C.text};word-break:break-all;">${esc(licence)}</td>
  </tr>
</table>`,
      button('Open your dashboard', dashboard),
      paragraph(`<strong style="color:${C.text};font-weight:700;">What to do next</strong>`, { bottom: 8 }),
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px 0;">
  ${step(1, `Sign in and open your dashboard. The download for ${esc(product)} and the setup steps are there.`)}
  ${step(2, 'Follow the setup steps, then start the loader and enter this key when it asks.')}
  ${step(3, 'The time on your plan starts when the key is first used, not when you bought it.')}
</table>`,
      paragraph('The key is also saved in your order history on the dashboard, so you can find it again without this email. Keep it to yourself: it works on one PC.', { bottom: 16 }),
      linkFallback(dashboard)
    ].join('\n')
  });

  const text = [
    'Your key is ready',
    '',
    `Thanks for your order. Here is your license key for ${product}.`,
    '',
    `Product: ${product}`,
    plan ? `Plan: ${plan}` : null,
    `Order number: ${order}`,
    '',
    'License key:',
    licence,
    '',
    'Open your dashboard:',
    dashboard,
    '',
    'What to do next',
    `1. Sign in and open your dashboard. The download for ${product} and the setup steps are there.`,
    '2. Follow the setup steps, then start the loader and enter this key when it asks.',
    '3. The time on your plan starts when the key is first used, not when you bought it.',
    '',
    'The key is also saved in your order history on the dashboard, so you can find it again without this email. Keep it to yourself: it works on one PC.',
    '',
    textFooter()
  ].filter(line => line !== null).join('\n');

  return { subject, html, text };
}

function step(number, html) {
  return `<tr>
    <td style="padding:0 10px 8px 0;font-family:${FONT};font-size:13px;line-height:1.6;color:${C.red};font-weight:700;vertical-align:top;">${number}.</td>
    <td style="padding:0 0 8px 0;font-family:${FONT};font-size:13px;line-height:1.6;color:${C.secondary};vertical-align:top;">${html}</td>
  </tr>`;
}

/* Sample data for previews and for the admin's "send me a test" button. */
export function sampleEmail(template) {
  const site = siteUrl();
  if (template === 'verify') {
    return verifyEmail({ link: `${site}/account.html?mode=verifyEmail&oobCode=SAMPLE-CODE-NOT-REAL` });
  }
  if (template === 'reset') {
    return resetPasswordEmail({ link: `${site}/account.html?mode=resetPassword&oobCode=SAMPLE-CODE-NOT-REAL` });
  }
  if (template === 'delivery') {
    return deliveryEmail({
      productName: 'Exile RR',
      planDays: 7,
      key: 'EXILE-SAMPLE-7K2M9-QF4XD-NOT-REAL',
      orderId: 'EX-SAMPLE01'
    });
  }
  return null;
}
