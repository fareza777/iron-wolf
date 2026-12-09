// Optimizes web textures, sky dome, and HDR IBL for fast CrazyGames loading.
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

// 1. Remove unused legacy models from public/models
for (const old of ['ruin_building.glb', 'ruin_building_far.glb', 'factory_ruin.glb']) {
  const p = path.join('public/models', old);
  if (fs.existsSync(p)) {
    fs.unlinkSync(p);
    console.log('removed unused', p);
  }
}

// 2. Convert terrain JPGs -> WebP 1024px (diff/nor/arm)
const texDir = 'public/tex';
for (const f of fs.readdirSync(texDir)) {
  if (!f.endsWith('.jpg')) continue;
  const src = path.join(texDir, f);
  const dst = path.join(texDir, f.replace(/\.jpg$/, '.webp'));
  const isNor = f.includes('_nor');
  const isArm = f.includes('_arm');
  await sharp(src)
    .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: isNor ? 84 : isArm ? 76 : 80, effort: 5 })
    .toFile(dst);
  const before = (fs.statSync(src).size / 1024).toFixed(1);
  const after = (fs.statSync(dst).size / 1024).toFixed(1);
  fs.unlinkSync(src);
  console.log(`tex ${f}: ${before} KB -> ${after} KB`);
}

// 3. Convert sky_4k.jpg -> sky_2k.webp
if (fs.existsSync('public/env/sky_4k.jpg')) {
  await sharp('public/env/sky_4k.jpg')
    .resize(2048, 1024, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82, effort: 5 })
    .toFile('public/env/sky_2k.webp');
  console.log(
    `sky: ${(fs.statSync('public/env/sky_4k.jpg').size / 1024).toFixed(1)} KB -> ${(fs.statSync('public/env/sky_2k.webp').size / 1024).toFixed(1)} KB`,
  );
  fs.unlinkSync('public/env/sky_4k.jpg');
}

// 4. Downsample Radiance RGBE HDR sky_1k.hdr -> sky_256.hdr (256x128 for fast PMREM IBL)
function decodeHDR(buf) {
  let i = 0;
  const readLine = () => {
    const start = i;
    while (i < buf.length && buf[i] !== 10) i++;
    const line = buf.subarray(start, i).toString('ascii').replace(/\r$/, '');
    i++;
    return line;
  };
  let line = '';
  while (i < buf.length) {
    line = readLine();
    if (line === '') break;
  }
  const resLine = readLine();
  const m = /-Y (\d+) \+X (\d+)/.exec(resLine);
  if (!m) throw new Error('Unsupported HDR header: ' + resLine);
  const h = Number(m[1]), w = Number(m[2]);
  const rgb = new Float32Array(w * h * 3);
  const scan = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    if (buf[i] === 2 && buf[i + 1] === 2 && ((buf[i + 2] << 8) | buf[i + 3]) === w) {
      i += 4;
      for (let c = 0; c < 4; c++) {
        let x = 0;
        while (x < w) {
          const code = buf[i++];
          if (code > 128) {
            const run = code - 128;
            const val = buf[i++];
            for (let k = 0; k < run; k++) scan[c * w + x++] = val;
          } else {
            for (let k = 0; k < code; k++) scan[c * w + x++] = buf[i++];
          }
        }
      }
      for (let x = 0; x < w; x++) {
        const e = scan[3 * w + x];
        const idx = (y * w + x) * 3;
        if (e) {
          const f = Math.pow(2, e - 136);
          rgb[idx] = scan[x] * f;
          rgb[idx + 1] = scan[w + x] * f;
          rgb[idx + 2] = scan[2 * w + x] * f;
        }
      }
    } else {
      for (let x = 0; x < w; x++) {
        const r = buf[i++], g = buf[i++], b = buf[i++], e = buf[i++];
        const idx = (y * w + x) * 3;
        if (e) {
          const f = Math.pow(2, e - 136);
          rgb[idx] = r * f; rgb[idx + 1] = g * f; rgb[idx + 2] = b * f;
        }
      }
    }
  }
  return { w, h, rgb };
}

function encodeHDR(w, h, rgb) {
  const header = Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`, 'ascii');
  const data = Buffer.alloc(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2];
    const v = Math.max(r, g, b);
    if (v < 1e-32) {
      data[p * 4] = data[p * 4 + 1] = data[p * 4 + 2] = data[p * 4 + 3] = 0;
    } else {
      const e = Math.floor(Math.log2(v)) + 1;
      const f = Math.pow(2, -e) * 256;
      data[p * 4] = Math.min(255, Math.max(0, Math.floor(r * f)));
      data[p * 4 + 1] = Math.min(255, Math.max(0, Math.floor(g * f)));
      data[p * 4 + 2] = Math.min(255, Math.max(0, Math.floor(b * f)));
      data[p * 4 + 3] = e + 128;
    }
  }
  return Buffer.concat([header, data]);
}

if (fs.existsSync('public/env/sky_1k.hdr')) {
  const { w, h, rgb } = decodeHDR(fs.readFileSync('public/env/sky_1k.hdr'));
  const nw = 256, nh = 128;
  const out = new Float32Array(nw * nh * 3);
  const bx = w / nw, by = h / nh;
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      let r = 0, g = 0, b = 0, cnt = 0;
      const y0 = Math.floor(y * by), y1 = Math.max(y0 + 1, Math.floor((y + 1) * by));
      const x0 = Math.floor(x * bx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * bx));
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const idx = (sy * w + sx) * 3;
          r += rgb[idx]; g += rgb[idx + 1]; b += rgb[idx + 2]; cnt++;
        }
      }
      const oidx = (y * nw + x) * 3;
      out[oidx] = r / cnt; out[oidx + 1] = g / cnt; out[oidx + 2] = b / cnt;
    }
  }
  const encoded = encodeHDR(nw, nh, out);
  fs.writeFileSync('public/env/sky_256.hdr', encoded);
  console.log(
    `hdr: ${(fs.statSync('public/env/sky_1k.hdr').size / 1024).toFixed(1)} KB -> ${(encoded.length / 1024).toFixed(1)} KB`,
  );
  fs.unlinkSync('public/env/sky_1k.hdr');
}
