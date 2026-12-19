// สำรองฐานข้อมูลและรูปอาหาร: npm run backup
// ใช้ backup API ของ SQLite จึงสำรองได้ขณะเซิร์ฟเวอร์ทำงานอยู่ ไม่ต้องหยุดระบบ
// เก็บไว้ที่ BACKUP_DIR (ค่าเริ่มต้น <DATA_DIR>/backups) และลบชุดเก่าเกิน BACKUP_KEEP ชุด (ค่าเริ่มต้น 7)
import Database from "better-sqlite3";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

try {
  process.loadEnvFile();
} catch {
  // ไม่มีไฟล์ .env
}

const dataDir = process.env.DATA_DIR || "./data";
const backupDir = process.env.BACKUP_DIR || path.join(dataDir, "backups");
const keep = Math.max(1, Number(process.env.BACKUP_KEEP) || 7);
const dbFile = path.join(dataDir, "jodcal.db");

if (!existsSync(dbFile)) {
  console.error(`ไม่พบฐานข้อมูลที่ ${dbFile}`);
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const target = path.join(backupDir, `jodcal-${stamp}`);
mkdirSync(target, { recursive: true });

const db = new Database(dbFile, { readonly: true, fileMustExist: true });
await db.backup(path.join(target, "jodcal.db"));
db.close();

const uploads = path.join(dataDir, "uploads");
if (existsSync(uploads)) cpSync(uploads, path.join(target, "uploads"), { recursive: true });
const vapid = path.join(dataDir, "vapid.json");
if (existsSync(vapid)) cpSync(vapid, path.join(target, "vapid.json"));

const old = readdirSync(backupDir)
  .filter((n) => n.startsWith("jodcal-"))
  .sort()
  .slice(0, -keep);
for (const n of old) rmSync(path.join(backupDir, n), { recursive: true, force: true });

console.log(`สำรองข้อมูลแล้วที่ ${target}${old.length ? ` (ลบชุดเก่า ${old.length} ชุด)` : ""}`);
