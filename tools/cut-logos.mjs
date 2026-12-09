// Cuts the Exile logo and banner (tools/brand/, both on black) into the files the site uses:
// the logos, favicon, app icon and assets/og-card.jpg (the link preview).
// Needs sharp, which the site itself doesn't use, so install it somewhere else first:
//   npm install sharp   (in any scratch folder), copy this file there, then from that folder:
//   node cut-logos.mjs <repo>/tools/brand/exile-logo.jpg <repo>/tools/brand/exile-banner.jpg <repo>/assets
import sharp from 'sharp';
import { join } from 'node:path';
import { statSync } from 'node:fs';

const [logoSrc, bannerSrc, OUT] = process.argv.slice(2);

// The black around the logo -> transparent. Only black that reaches the edge of the
// picture is cut (a flood fill from the border), so the dark carbon inside the shield
// stays solid. Dim pixels at the boundary (the glow, the sparks' halos) keep partial
// opacity, colours un-multiplied, so the glow fades out smoothly over any dark page.
const DARK = 70;   // a pixel this dim or dimmer can be background
async function cutout(src) {
  const { data, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const bright = new Uint8Array(W * H);
  for (let p = 0, i = 0; p < W * H; p++, i += 3) bright[p] = Math.max(data[i], data[i + 1], data[i + 2]);
  const outside = new Uint8Array(W * H);
  const stack = [];
  const seed = (p) => { if (!outside[p] && bright[p] <= DARK) { outside[p] = 1; stack.push(p); } };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  while (stack.length) {
    const p = stack.pop(); const x = p % W, y = (p - x) / W;
    if (x > 0) seed(p - 1); if (x < W - 1) seed(p + 1);
    if (y > 0) seed(p - W); if (y < H - 1) seed(p + W);
  }
  const out = Buffer.alloc(W * H * 4);
  for (let p = 0, i = 0, o = 0; p < W * H; p++, i += 3, o += 4) {
    const a = outside[p] ? Math.min(1, Math.max(0, (bright[p] - 8) / (DARK - 8))) : 1;
    if (a <= 0) continue;
    out[o] = Math.min(255, Math.round(data[i] / a));
    out[o + 1] = Math.min(255, Math.round(data[i + 1] / a));
    out[o + 2] = Math.min(255, Math.round(data[i + 2] / a));
    out[o + 3] = Math.round(a * 255);
  }
  // Trim the empty edges, then square it with a little air round it.
  const trimmed = await sharp(out, { raw: { width: W, height: H, channels: 4 } }).trim({ threshold: 1 }).png().toBuffer({ resolveWithObject: true });
  const side = Math.round(Math.max(trimmed.info.width, trimmed.info.height) * 1.02);
  return sharp(trimmed.data).resize({ width: side, height: side, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
}

const logo = await cutout(logoSrc);
const write = async (name, pipeline) => {
  await pipeline.toFile(join(OUT, name));
  console.log(name.padEnd(24), statSync(join(OUT, name)).size, 'bytes');
};

await write('logo-full.webp', sharp(logo).resize(720, 720).webp({ quality: 74, alphaQuality: 80, effort: 6 }));
await write('logo-emblem.webp', sharp(logo).resize(96, 96).webp({ quality: 90, alphaQuality: 92 }));
await write('logo-emblem.png', sharp(logo).resize(128, 128).png({ compressionLevel: 9 }));
await write('favicon.png', sharp(logo).resize(64, 64).png({ compressionLevel: 9 }));
// iOS fills transparent icons with black anyway: give it a deliberate dark tile.
await write('apple-touch-icon.png', sharp({ create: { width: 180, height: 180, channels: 4, background: '#0b0b0d' } })
  .composite([{ input: await sharp(logo).resize(160, 160).toBuffer(), gravity: 'centre' }]).png({ compressionLevel: 9 }));

// Link preview card, 1200x630: the banner is wider than that, so it sits across the
// middle, over a blurred, darkened copy of itself filling the rest.
const back = await sharp(bannerSrc).resize(1200, 630, { fit: 'cover' }).blur(28).modulate({ brightness: 0.45 }).toBuffer();
const front = await sharp(bannerSrc).resize({ width: 1200 }).toBuffer();
await write('og-card.jpg', sharp(back).composite([{ input: front, gravity: 'centre' }]).jpeg({ quality: 86, mozjpeg: true }));
