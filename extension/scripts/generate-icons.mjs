import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = resolve(__dirname, '../public/icons');

// Precompute CRC-32 lookup table for PNG chunks.
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function renderRadarIcon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const maxR = size / 2;

  for (let y = 0; y < size; y++) {
    const rowOffset = y * (size * 4 + 1);
    raw[rowOffset] = 0; // filter byte: None

    for (let x = 0; x < size; x++) {
      const idx = rowOffset + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      // Rounded-square dark navy background (#0f172a)
      const cornerRadius = size * 0.22;
      const rx = Math.max(Math.abs(dx) - (maxR - cornerRadius), 0);
      const ry = Math.max(Math.abs(dy) - (maxR - cornerRadius), 0);
      const inside = Math.hypot(rx, ry) <= cornerRadius;

      if (!inside) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      // Base slate-900 background
      let r = 15;
      let g = 23;
      let b = 42;

      const normR = dist / maxR;
      const ringStroke = Math.max(0.06, 1.1 / size);

      // Subtle green radar sweep wedge in top-right quadrant
      const angle = Math.atan2(dy, dx);
      if (normR < 0.72 && angle >= -Math.PI * 0.5 && angle <= 0) {
        const sweep = 1 - Math.abs(angle + Math.PI * 0.1) / (Math.PI * 0.45);
        const alpha = Math.max(0, Math.min(0.45, sweep * 0.45));
        r = Math.round(r * (1 - alpha) + 16 * alpha);
        g = Math.round(g * (1 - alpha) + 185 * alpha);
        b = Math.round(b * (1 - alpha) + 129 * alpha);
      }

      // Outer and inner concentric radar rings (#10b981 / #34d399)
      if (Math.abs(normR - 0.68) < ringStroke || Math.abs(normR - 0.4) < ringStroke * 0.8) {
        r = 16;
        g = 185;
        b = 129;
      }

      // Radar sweep arm
      if (normR < 0.68 && Math.abs(dx - (-dy) * 0.25) < Math.max(0.6, size * 0.04) && dy <= 0) {
        r = 52;
        g = 211;
        b = 153;
      }

      // Center pulse dot
      if (normR < 0.14) {
        r = 110;
        g = 231;
        b = 183;
      }

      // Highlighted blip
      const blipDist = Math.hypot(x - size * 0.68, y - size * 0.34) / maxR;
      if (blipDist < 0.12) {
        r = 250;
        g = 204;
        b = 21;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = deflateSync(raw);

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function generateIcons() {
  mkdirSync(ICONS_DIR, { recursive: true });
  for (const size of [16, 48, 128]) {
    writeFileSync(resolve(ICONS_DIR, `icon${size}.png`), renderRadarIcon(size));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateIcons();
  console.log('Generated icons in public/icons/');
}
