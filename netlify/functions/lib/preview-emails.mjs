/* ============================================================
   Exile Cheats — write the three emails to disk with sample data,
   so they can be opened in a browser and looked at.

     node netlify/functions/lib/preview-emails.mjs <folder>

   Writes verify.html, reset.html and delivery.html (plus the
   plain-text version of each as .txt) into <folder>. Nothing is
   sent anywhere. Set SITE_URL first to point the logo and links
   at another address, e.g. SITE_URL=http://localhost:3457.
   ============================================================ */
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sampleEmail } from './emails.mjs';

export const PREVIEW_TEMPLATES = ['verify', 'reset', 'delivery'];

export async function writePreviews(folder) {
  const target = resolve(folder);
  await mkdir(target, { recursive: true });
  const written = [];
  for (const name of PREVIEW_TEMPLATES) {
    const email = sampleEmail(name);
    const htmlPath = join(target, `${name}.html`);
    await writeFile(htmlPath, email.html, 'utf8');
    await writeFile(join(target, `${name}.txt`), `Subject: ${email.subject}\n\n${email.text}\n`, 'utf8');
    written.push(htmlPath);
  }
  return written;
}

const runDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (runDirectly) {
  const folder = process.argv[2];
  if (!folder) {
    console.error('Usage: node netlify/functions/lib/preview-emails.mjs <folder>');
    process.exit(1);
  }
  writePreviews(folder).then(files => {
    for (const file of files) console.log(file);
  }).catch(error => {
    console.error(error);
    process.exit(1);
  });
}
