// สร้างไอคอน PNG ของแอปจากรูปทรงเดียวกับ public/icon.svg (ไม่ต้องใช้ไลบรารีเพิ่ม)
// ใช้: node scripts/make-icons.mjs
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const GREEN = [0x1f, 0x7a, 0x5c];
const SS = 4; // สุ่มตัวอย่างย่อยต่อแกน เพื่อให้ขอบเรียบ

// พิกัดในกรอบ 512x512 เหมือน icon.svg
const dist = (x1, y1, x2, y2) => Math.hypot(x1 - x2, y1 - y2);
function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return dist(px, py, ax + t * dx, ay + t * dy);
}

/** ความทึบของสีขาว ณ จุดหนึ่ง (0–1) */
function white(x, y) {
  const r = dist(x, y, 256, 256);
  if (Math.abs(r - 150) <= 18) return 1; // วงแหวน
  if (distToSegment(x, y, [256, 150], [256, 256]) <= 18) return 1; // เข็มยาว
  if (distToSegment(x, y, [256, 256], [326, 300]) <= 18) return 1; // เข็มสั้น
  if (r <= 78) return 0.22; // วงกลมจางตรงกลาง
  return 0;
}

function render(size) {
  const rows = [];
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 3); // ไบต์แรกของแถวคือชนิด filter (0)
    for (let px = 0; px < size; px++) {
      let a = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) a += white(((px + (sx + 0.5) / SS) * 512) / size, ((py + (sy + 0.5) / SS) * 512) / size);
      a /= SS * SS;
      for (let c = 0; c < 3; c++) row[1 + px * 3 + c] = Math.round(GREEN[c] + (255 - GREEN[c]) * a);
    }
    rows.push(row);
  }
  return png(size, Buffer.concat(rows));
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8 บิตต่อช่องสี
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const [name, size] of [
  ["icon-192.png", 192],
  ["icon-512.png", 512],
  ["apple-touch-icon.png", 180],
]) {
  writeFileSync(new URL(`../public/${name}`, import.meta.url), render(size));
  console.log(`public/${name}`);
}
