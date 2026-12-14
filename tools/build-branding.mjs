// Generates crisp web/mobile icons, real multi-size favicon.ico, OG card, and CrazyGames store cover kit via sharp.
import sharp from 'sharp';
import fs from 'node:fs';

const ART = 'C:/Users/ASUS/.gemini/antigravity/brain/7b956517-3674-4614-804f-b36f5fb07612';
const SRC_ICON = `${ART}/app_icon_master_1797213937441.jpg`;
const SRC_LAND = `${ART}/crazygames_cover_landscape_1797213942237.jpg`;
const SRC_PORT = `${ART}/crazygames_cover_portrait_1797213938631.jpg`;

fs.mkdirSync('public/icons', { recursive: true });
fs.mkdirSync('assets/store', { recursive: true });

// Helper: pack PNG buffers into a valid multi-size Windows/browser .ico file
function packIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);     // reserved
  header.writeUInt16LE(1, 2);     // type = 1 (ICO)
  header.writeUInt16LE(count, 4); // image count
  const entries = [];
  let offset = 6 + count * 16;
  for (const { size, buf } of pngBuffers) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e[2] = 0; // palette
    e[3] = 0; // reserved
    e.writeUInt16LE(1, 4);        // color planes
    e.writeUInt16LE(32, 6);       // bpp
    e.writeUInt32LE(buf.length, 8);
    e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += buf.length;
  }
  return Buffer.concat([header, ...entries, ...pngBuffers.map((p) => p.buf)]);
}

// 1. Runtime web/mobile app icons in public/ (compressed cleanly for lean CrazyGames bundle)
await sharp(SRC_ICON).resize(512, 512, { fit: 'cover' }).png({ compressionLevel: 9, palette: true, quality: 92 }).toFile('public/icons/icon-512.png');
await sharp(SRC_ICON).resize(192, 192, { fit: 'cover' }).png({ compressionLevel: 9, palette: true, quality: 92 }).toFile('public/icons/icon-192.png');
await sharp(SRC_ICON).resize(180, 180, { fit: 'cover' }).png({ compressionLevel: 9, palette: true, quality: 92 }).toFile('public/icons/apple-touch-icon.png');
await sharp(SRC_ICON).resize(64, 64, { fit: 'cover' }).png({ compressionLevel: 9 }).toFile('public/favicon.png');

const icoSizes = [16, 32, 48];
const icoPngs = [];
for (const size of icoSizes) {
  const buf = await sharp(SRC_ICON).resize(size, size, { fit: 'cover' }).png({ compressionLevel: 9 }).toBuffer();
  icoPngs.push({ size, buf });
}
fs.writeFileSync('public/favicon.ico', packIco(icoPngs));

// Open Graph / embed preview card
await sharp(SRC_LAND).resize(1200, 630, { fit: 'cover', position: 'center' }).jpeg({ quality: 84, mozjpeg: true }).toFile('public/og-cover.jpg');

// 2. Full-resolution CrazyGames Publisher Portal store kit in assets/store/ (outside dist/)
await sharp(SRC_ICON).resize(1024, 1024, { fit: 'cover' }).png({ compressionLevel: 8 }).toFile('assets/store/app_icon_1024.png');
await sharp(SRC_ICON).resize(512, 512, { fit: 'cover' }).png({ compressionLevel: 8 }).toFile('assets/store/app_icon_512.png');
await sharp(SRC_LAND).resize(1920, 1080, { fit: 'cover' }).jpeg({ quality: 92, mozjpeg: true }).toFile('assets/store/crazygames_cover_landscape_1920x1080.jpg');
await sharp(SRC_LAND).resize(1280, 720, { fit: 'cover' }).jpeg({ quality: 90, mozjpeg: true }).toFile('assets/store/crazygames_cover_landscape_1280x720.jpg');
await sharp(SRC_PORT).resize(800, 1200, { fit: 'cover' }).jpeg({ quality: 92, mozjpeg: true }).toFile('assets/store/crazygames_cover_portrait_800x1200.jpg');
await sharp(SRC_PORT).resize(1024, 1024, { fit: 'cover', position: 'top' }).jpeg({ quality: 92, mozjpeg: true }).toFile('assets/store/crazygames_cover_square_1024x1024.jpg');

const files = [
  'public/favicon.ico', 'public/favicon.png', 'public/og-cover.jpg',
  'public/icons/apple-touch-icon.png', 'public/icons/icon-192.png', 'public/icons/icon-512.png',
  'assets/store/app_icon_1024.png', 'assets/store/app_icon_512.png',
  'assets/store/crazygames_cover_landscape_1920x1080.jpg', 'assets/store/crazygames_cover_landscape_1280x720.jpg',
  'assets/store/crazygames_cover_portrait_800x1200.jpg', 'assets/store/crazygames_cover_square_1024x1024.jpg',
];
for (const f of files) {
  console.log(f.padEnd(55), `${Math.round(fs.statSync(f).size / 1024)} KB`);
}
