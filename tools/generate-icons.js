// Regenerates the extension icons without external packages.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const output = path.join(__dirname, "..", "icons");
fs.mkdirSync(output, { recursive: true });

function roundedRect(x, y, left, top, right, bottom, radius) {
  const dx = Math.max(left + radius - x, 0, x - (right - radius));
  const dy = Math.max(top + radius - y, 0, y - (bottom - radius));
  return dx * dx + dy * dy <= radius * radius;
}

function ellipse(x, y, cx, cy, rx, ry, angle) {
  const sine = Math.sin(angle);
  const cosine = Math.cos(angle);
  const dx = x - cx;
  const dy = y - cy;
  const localX = dx * cosine + dy * sine;
  const localY = -dx * sine + dy * cosine;
  return (localX / rx) ** 2 + (localY / ry) ** 2 <= 1;
}

function segment(x, y, x1, y1, x2, y2, radius) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - x1 - t * dx, y - y1 - t * dy) <= radius;
}

function sample(x, y) {
  if (!roundedRect(x, y, 4, 4, 124, 124, 27)) return [0, 0, 0, 0];
  const t = Math.min(1, Math.max(0, y / 128));
  let color = [Math.round(19 + 16 * t), Math.round(77 + 28 * t), Math.round(58 + 19 * t), 255];
  if (segment(x, y, 64, 98, 64, 55, 4.5) || segment(x, y, 64, 75, 51, 59, 3.2) || segment(x, y, 64, 68, 77, 52, 3.2)) color = [198, 238, 155, 255];
  if (ellipse(x, y, 47, 51, 11, 21, -0.67) || ellipse(x, y, 80, 44, 11, 21, 0.72)) color = [216, 247, 170, 255];
  if (ellipse(x, y, 64, 103, 17, 3.3, 0)) color = [149, 211, 122, 255];
  return color;
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  const payload = Buffer.concat([name, data]);
  let crc = 0xffffffff;
  for (const byte of payload) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, payload, checksum]);
}

function png(size) {
  const rows = Buffer.alloc(size * (size * 4 + 1));
  const scale = 128 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const totals = [0, 0, 0, 0];
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const color = sample((x + (sx + .5) / 4) * scale, (y + (sy + .5) / 4) * scale);
        for (let channel = 0; channel < 4; channel++) totals[channel] += color[channel];
      }
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      for (let channel = 0; channel < 4; channel++) rows[offset + channel] = Math.round(totals[channel] / 16);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

for (const size of [16, 32, 48, 128]) fs.writeFileSync(path.join(output, `icon-${size}.png`), png(size));
