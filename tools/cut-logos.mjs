// Cuts the two logo pictures (on black) into the sizes the site uses.
// node cut.mjs <emblem.jpg> <wordmark.jpg> <assets dir>
import sharp from 'sharp';
import { join } from 'node:path';
import { statSync } from 'node:fs';

const [emblemSrc, wordSrc, OUT] = process.argv.slice(2);

// Black background -> transparent. Dark pixels keep partial opacity so the glow fades out
// smoothly; colours are un-multiplied so the picture looks the same over a near-black page.
async function cutout(src, { trim = true, pad = 0 } = {}) {
  let img = sharp(src);
  if (trim) img = sharp(await img.trim({ background: '#000000', threshold: 18 }).toBuffer());
  const { data, info } = await img.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0, o = 0; i < data.length; i += 3, o += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const m = Math.max(r, g, b);
    let a = Math.min(1, Math.max(0, (m - 5) / 80));
    if (a <= 0) { out[o + 3] = 0; continue; }
    out[o] = Math.min(255, Math.round(r / a));
    out[o + 1] = Math.min(255, Math.round(g / a));
    out[o + 2] = Math.min(255, Math.round(b / a));
    out[o + 3] = Math.round(a * 255);
  }
  let res = sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } });
  // make it square with a little air round it
  const side = Math.round(Math.max(info.width, info.height) * (1 + pad * 2));
  res = sharp(await res.png().toBuffer()).resize({ width: side, height: side, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
  return res.png().toBuffer();
}

const emblem = await cutout(emblemSrc, { pad: 0.02 });
const word = await cutout(wordSrc, { pad: 0.01 });

const write = async (name, pipeline) => {
  await pipeline.toFile(join(OUT, name));
  console.log(name.padEnd(28), statSync(join(OUT, name)).size, 'bytes');
};

await write('logo-emblem.png', sharp(emblem).resize(128, 128).png({ compressionLevel: 9 }));
await write('logo-full.webp', sharp(word).resize(720, 720).webp({ quality: 82, alphaQuality: 88 }));
await write('logo-emblem.webp', sharp(emblem).resize(96, 96).webp({ quality: 88, alphaQuality: 92 }));
await write('favicon.png', sharp(emblem).resize(64, 64).png({ compressionLevel: 9 }));
// iOS fills transparent icons with black anyway; give it a deliberate dark tile.
const tile = sharp({ create: { width: 180, height: 180, channels: 4, background: '#0b0b0d' } })
  .composite([{ input: await sharp(emblem).resize(156, 156).toBuffer(), gravity: 'centre' }]);
await write('apple-touch-icon.png', tile.png({ compressionLevel: 9 }));
