// สรุปสถิติการแก้ผลสแกน AI แบบภาพรวม: npm run scan-stats -- --days 30
// ไม่แสดงอีเมลหรือรหัสผู้ใช้
import { gte } from "drizzle-orm";
import { existsSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "../src/server/config";
import { closeDb, openPglite, openPostgres, type Db } from "../src/server/db/client";
import * as schema from "../src/server/db/schema";
import { summarizeScans } from "../src/shared/scan-stats";

try {
  process.loadEnvFile();
} catch {
  // ไม่มีไฟล์ .env
}

function parseDays(argv: string[]): number {
  let raw: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--days") {
      raw = argv[i + 1];
      if (raw === undefined) {
        console.error("กรุณาระบุจำนวนวันหลัง --days เช่น --days 30");
        process.exit(1);
      }
      i++;
    } else if (arg.startsWith("--days=")) {
      raw = arg.slice("--days=".length);
    }
  }
  if (raw === undefined) return 30;
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1) {
    console.error("ค่า --days ต้องเป็นจำนวนเต็มมากกว่า 0");
    process.exit(1);
  }
  return days;
}

const days = parseDays(process.argv.slice(2));
const config = loadConfig();

let db: Db;
if (config.databaseUrl) {
  db = openPostgres(config.databaseUrl);
} else {
  const pgDir = path.join(config.dataDir, "pg");
  if (!existsSync(pgDir)) {
    console.error(`ไม่พบฐานข้อมูลที่ ${pgDir}`);
    process.exit(1);
  }
  db = await openPglite(pgDir);
}

const since = Date.now() - days * 24 * 60 * 60_000;
let summary;
try {
  const rows = await db.select().from(schema.aiScans).where(gte(schema.aiScans.createdAt, since));
  summary = summarizeScans(rows);
} finally {
  await closeDb(db);
}

const pct = (part: number, total: number) => (total > 0 ? ` (${((part / total) * 100).toFixed(1)}%)` : "");
const signedPct = (v: number | null) => (v == null ? "ไม่มีข้อมูล" : `${v > 0 ? "+" : ""}${v}%`);
const absPct = (v: number | null) => (v == null ? "ไม่มีข้อมูล" : `${v}%`);

console.log(`=== สรุปสถิติการแก้ผลสแกน AI (ย้อนหลัง ${days} วัน) ===`);
console.log(`จำนวนการสแกนทั้งหมด: ${summary.totalScans} ครั้ง`);
console.log(`บันทึกเป็นมื้อ: ${summary.savedScans} ครั้ง${pct(summary.savedScans, summary.totalScans)}`);
console.log(`บันทึกโดยไม่แก้เลย: ${summary.uneditedScans} ครั้ง${pct(summary.uneditedScans, summary.savedScans)}`);
console.log(`เปลี่ยนชื่อเมนู: ${summary.dishChangedScans} ครั้ง${pct(summary.dishChangedScans, summary.savedScans)}`);
console.log(`ความคลาดเคลื่อนพลังงาน (Median |final - ai| / ai): ${absPct(summary.medianAbsKcalErrorPct)}`);
console.log(`ความเอนเอียงพลังงานเฉลี่ย (Signed mean, บวก = AI ประเมินต่ำไป): ${signedPct(summary.meanSignedKcalErrorPct)}`);

console.log("\n--- ชื่อส่วนประกอบที่ถูกเพิ่มบ่อย (10 อันดับ, อย่างน้อย 2 ผู้ใช้) ---");
if (summary.topAdded.length === 0) {
  console.log("(ไม่มีรายการที่ตรงเกณฑ์)");
} else {
  summary.topAdded.forEach((item, i) => {
    console.log(`${i + 1}. ${item.name} — ${item.count} ครั้ง (${item.users} ผู้ใช้)`);
  });
}

console.log("\n--- ชื่อส่วนประกอบที่ถูกลบบ่อย (10 อันดับ, อย่างน้อย 2 ผู้ใช้) ---");
if (summary.topRemoved.length === 0) {
  console.log("(ไม่มีรายการที่ตรงเกณฑ์)");
} else {
  summary.topRemoved.forEach((item, i) => {
    console.log(`${i + 1}. ${item.name} — ${item.count} ครั้ง (${item.users} ผู้ใช้)`);
  });
}
