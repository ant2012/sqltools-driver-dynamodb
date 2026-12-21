// Draws the extension's icons, all from one database-cylinder shape:
// - media/icon.png (128x128): the Marketplace icon, the cylinder on a dark rounded square
// - icons/{default,active,inactive}.png (64x64): the SQLTools connection icons, the cylinder on a
//   transparent background like the official drivers' icons; active adds a green dot, inactive is faded.
// Run with `npm run icons`.
import { deflateSync } from 'zlib';
import { mkdirSync, writeFileSync } from 'fs';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

/** Encodes an RGBA PNG. `paint(x, y)` returns [r, g, b, a] at a point; each pixel averages 4x4 samples. */
function png(size, paint) {
  const n = 4;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const [pr, pg, pb, pa] = paint(x + (sx + 0.5) / n, y + (sy + 0.5) / n);
          // Premultiply, so transparent samples don't darken the edges.
          r += pr * pa; g += pg * pa; b += pb * pa; a += pa;
        }
      }
      const px = a ? [r / a, g / a, b / a, a / (n * n)] : [0, 0, 0, 0];
      raw.set(px.map(Math.round), y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const ORANGE = [255, 153, 0];
const LIGHT_ORANGE = [255, 200, 120];
const NAVY = [31, 58, 95];
const GREEN = [0, 192, 0];
const TRANSPARENT = [0, 0, 0, 0];

/**
 * Which part of the cylinder a point is in: 'top' (the lid), 'body', 'band' (the two rings) or
 * undefined (outside). `box` is the cylinder's bounding box [left, top, right, bottom].
 */
function cylinder(x, y, [left, top, right, bottom]) {
  const w = right - left, mx = (left + right) / 2, rx = w / 2, ry = w / 6;
  const lidY = top + ry, baseY = bottom - ry;
  const inEllipse = (cy) => ((x - mx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  if (inEllipse(lidY)) return 'top';
  if (!((x >= left && x <= right && y >= lidY && y <= baseY) || inEllipse(baseY))) return undefined;
  // Each ring follows the curve of the cylinder's front edge.
  const curve = ry * Math.sqrt(Math.max(0, 1 - ((x - mx) / rx) ** 2));
  const gap = (baseY - lidY) / 3, thickness = w / 30;
  const onRing = [1, 2].some((i) => Math.abs(y - (lidY + i * gap + curve)) < thickness);
  return onRing ? 'band' : 'body';
}

function marketplaceIcon(size = 128) {
  const corner = 22;
  return png(size, (x, y) => {
    const cx = Math.min(Math.max(x, corner), size - corner), cy = Math.min(Math.max(y, corner), size - corner);
    if (Math.hypot(x - cx, y - cy) > corner) return TRANSPARENT;
    const part = cylinder(x, y, [34, 24, 94, 104]);
    if (part === 'top') return [...LIGHT_ORANGE, 255];
    if (part === 'body') return [...ORANGE, 255];
    return [...NAVY, 255];
  });
}

/** A 64x64 connection icon: the cylinder on transparency, rings left open. */
function connectionIcon({ faded = false, dot = false } = {}) {
  const size = 64;
  return png(size, (x, y) => {
    if (dot && Math.hypot(x - 52, y - 52) <= 10) return [...GREEN, 255];
    const part = cylinder(x, y, [10, 4, 54, 60]);
    if (!part || part === 'band') return TRANSPARENT;
    const color = part === 'top' ? LIGHT_ORANGE : ORANGE;
    // Faded: the official drivers' inactive icons are their logo at low contrast.
    return faded ? [...color, 90] : [...color, 255];
  });
}

mkdirSync('media', { recursive: true });
mkdirSync('icons', { recursive: true });
writeFileSync('media/icon.png', marketplaceIcon());
writeFileSync('icons/default.png', connectionIcon());
writeFileSync('icons/active.png', connectionIcon({ dot: true }));
writeFileSync('icons/inactive.png', connectionIcon({ faded: true }));
