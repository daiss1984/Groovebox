// Reproduce the six audio bars and palette of desktop/Groovebox.icns on an
// opaque full-bleed background. The OS applies its own Home Screen icon mask.
// All bars fit inside the maskable icon's central 80% safe circle.
import { writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const crc32 = bytes => {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
};
function chunk(type, bytes) {
  const label = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([label, bytes])));
  return Buffer.concat([length, label, bytes, checksum]);
}
function icon(size) {
  const background = [250, 156, 113];
  const ink = [29, 20, 15];
  const bars = [[.265, .49, .11], [.359, .49, .31], [.453, .49, .45],
    [.547, .49, .22], [.641, .49, .36], [.735, .49, .11]];
  const radius = .025;
  const raw = Buffer.alloc(size * (size * 3 + 1));
  // Four-by-four supersampling keeps the rounded bar edges smooth at all sizes.
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let coverage = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = (x + (sx + .5) / 4) / size;
      const py = (y + (sy + .5) / 4) / size;
      if (bars.some(([cx, cy, height]) => {
        const dy = Math.max(0, Math.abs(py - cy) - height / 2 + radius);
        return (px - cx) ** 2 + dy ** 2 <= radius ** 2;
      })) coverage++;
    }
    const offset = y * (size * 3 + 1) + 1 + x * 3;
    for (let c = 0; c < 3; c++) raw[offset + c] = Math.round(background[c] + (ink[c] - background[c]) * coverage / 16);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4);
  header[8] = 8; header[9] = 2; // 8-bit opaque RGB; no unwanted iOS transparency.
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const [name, size] of [['apple-touch-icon.png', 180], ['assets/icon-192.png', 192], ['assets/icon-512.png', 512]]) {
  await writeFile(new URL('../public/' + name, import.meta.url), icon(size));
}
