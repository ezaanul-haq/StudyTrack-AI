import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function generatePng(size, outPath) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const ny = y / size;
      // Rounded square gradient + crisp geometric checkmark badge
      const dx = Math.abs(nx - 0.5);
      const dy = Math.abs(ny - 0.5);
      const corner = Math.max(0, dx - 0.34) ** 2 + Math.max(0, dy - 0.34) ** 2;
      const inside = corner <= 0.16 ** 2;

      let r = Math.round(49 + nx * 18 + ny * (-35 + 115));
      let g = Math.round(46 + nx * 90 + ny * 80);
      let b = Math.round(129 + nx * 90 + ny * 40);
      let a = inside ? 255 : 0;

      // White inner book/badge
      if (nx > 0.24 && nx < 0.76 && ny > 0.24 && ny < 0.76) {
        r = 248; g = 250; b = 252;
      }
      // Emerald checkmark circle bottom-right
      const cx = nx - 0.68, cy = ny - 0.68;
      if (cx * cx + cy * cy < 0.15 * 0.15) {
        r = 16; g = 185; b = 129;
      }
      // Indigo check stroke
      const d1 = Math.abs((ny - 0.50) - (nx - 0.44)) < 0.045 && nx >= 0.33 && nx <= 0.46;
      const d2 = Math.abs((ny - 0.52) + (nx - 0.46)) < 0.045 && nx >= 0.44 && nx <= 0.66;
      if (d1 || d2) {
        r = 49; g = 46; b = 129;
      }

      const px = rowStart + 1 + x * 4;
      raw[px] = Math.max(0, Math.min(255, r));
      raw[px + 1] = Math.max(0, Math.min(255, g));
      raw[px + 2] = Math.max(0, Math.min(255, b));
      raw[px + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, png);
}

generatePng(192, 'public/icons/icon-192.png');
generatePng(512, 'public/icons/icon-512.png');
console.log('Generated PWA PNG icons.');
