// The editor's icon (the one in index.html) as .png, .ico and .icns, drawn here so that no image tool is needed.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";

const BOXES = [[6, 11, 9, 10, 0x8b9098], [17, 11, 9, 10, 0x8b9098], [15, 5, 2, 22, 0xff6a3d]];
const inside = (x, y) => { const r = 7, dx = Math.max(r - x, x - (32 - r), 0), dy = Math.max(r - y, y - (32 - r), 0); return Math.hypot(dx, dy) <= r; };
function png(n) {
  const S = 4, raw = Buffer.alloc(n * (n * 4 + 1)); // S x S samples for every pixel
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let a = 0; const c = [0, 0, 0];
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const u = ((x + (i + 0.5) / S) * 32) / n, v = ((y + (j + 0.5) / S) * 32) / n;
      if (!inside(u, v)) continue;
      const hit = BOXES.findLast(([l, t, w, h]) => u >= l && u < l + w && v >= t && v < t + h)?.[4] ?? 0x191a1c;
      a++; c[0] += hit >> 16; c[1] += (hit >> 8) & 255; c[2] += hit & 255;
    }
    const o = y * (n * 4 + 1) + 1 + x * 4;
    if (a) { for (let k = 0; k < 3; k++) raw[o + k] = Math.round(c[k] / a); raw[o + 3] = Math.round((a / (S * S)) * 255); }
  }
  const part = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(b.length + 8); out.writeUInt32BE(data.length, 0); b.copy(out, 4); out.writeUInt32BE(crc32(b), b.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(n, 0); head.writeUInt32BE(n, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", deflateSync(raw)), part("IEND", Buffer.alloc(0))]);
}
export function icons(dir) {
  const ico = [16, 24, 32, 48, 256].map((n) => [n, png(n)]), head = Buffer.alloc(6 + 16 * ico.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(ico.length, 4);
  let at = head.length;
  ico.forEach(([n, b], i) => { const o = 6 + i * 16; head[o] = head[o + 1] = n & 255; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(at, o + 12); at += b.length; });
  writeFileSync(path.join(dir, "icon.ico"), Buffer.concat([head, ...ico.map(([, b]) => b)]));
  const parts = [["ic07", 128], ["ic08", 256], ["ic09", 512], ["ic10", 1024], ["ic11", 32], ["ic12", 64]].map(([t, n]) => { const b = png(n), h = Buffer.alloc(8); h.write(t, 0); h.writeUInt32BE(b.length + 8, 4); return Buffer.concat([h, b]); });
  const all = Buffer.alloc(8); all.write("icns", 0); all.writeUInt32BE(8 + parts.reduce((s, b) => s + b.length, 0), 4);
  writeFileSync(path.join(dir, "icon.icns"), Buffer.concat([all, ...parts]));
  writeFileSync(path.join(dir, "icon.png"), png(256));
}
if (process.argv[1] === import.meta.filename) icons(process.argv[2] ?? ".");
