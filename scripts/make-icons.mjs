// Writes the placeholder icons: 64x64 circles for the SQLTools connection explorer and
// the 128x128 Marketplace icon (a database cylinder on a rounded square).
import { deflateSync } from 'zlib';
import { mkdirSync, writeFileSync } from 'fs';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function encode(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set(pixel(x + 0.5, y + 0.5), y * (size * 4 + 1) + 1 + x * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const circle = ([r, g, b], size = 64) =>
  encode(size, (x, y) => [r, g, b, Math.hypot(x - size / 2, y - size / 2) < size / 2 - 2 ? 255 : 0]);
const png = circle;

function marketplaceIcon(size = 128) {
  const bg = [31, 58, 95], fg = [255, 153, 0], rim = [255, 200, 120];
  const r = 22; // corner radius
  return encode(size, (x, y) => {
    const cx = Math.min(Math.max(x, r), size - r), cy = Math.min(Math.max(y, r), size - r);
    if (Math.hypot(x - cx, y - cy) > r) return [0, 0, 0, 0];
    // Cylinder: ellipses at top and bottom joined by straight sides, with two bands.
    const left = 34, right = 94, top = 34, bottom = 94, ry = 10, rx = (right - left) / 2, mx = size / 2;
    const inEllipse = (cyE) => ((x - mx) / rx) ** 2 + ((y - cyE) / ry) ** 2 <= 1;
    if (inEllipse(top)) return [...rim, 255];
    const body = x >= left && x <= right && y >= top && y <= bottom;
    if (body || inEllipse(bottom)) {
      const band = [54, 74].some((b) => Math.abs(y - (b + ry * Math.sqrt(Math.max(0, 1 - ((x - mx) / rx) ** 2)))) < 2);
      return band ? [...bg, 255] : [...fg, 255];
    }
    return [...bg, 255];
  });
}

mkdirSync('media', { recursive: true });
writeFileSync('media/icon.png', marketplaceIcon());
writeFileSync('icons/default.png', png([64, 83, 214]));
writeFileSync('icons/active.png', png([46, 160, 67]));
writeFileSync('icons/inactive.png', png([140, 140, 140]));
