// สำรองและกู้คืนข้อมูลของ Supabase (แพ็กเกจฟรีไม่มีไฟล์สำรองให้)
//   npm run backup                          สำรองลง backups/jodcal-<เวลา>/
//   npm run backup -- --restore <โฟลเดอร์>   กู้คืนเข้าฐานข้อมูลที่ยังไม่มีผู้ใช้เท่านั้น
// อ่านค่าเชื่อมต่อจาก .env.backup ไม่ใช้ .env เพื่อไม่ให้ npm run dev ไปต่อฐานข้อมูลจริงโดยไม่ตั้งใจ
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { openPostgres } from "../src/server/db/client";
import { LocalImageStore, SupabaseImageStore } from "../src/server/images";

try {
  process.loadEnvFile(".env.backup");
} catch {
  // ใช้ค่าจาก environment แทน
}
const { POSTGRES_URL_NON_POOLING: url, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
if (!url || !SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error("ใส่ POSTGRES_URL_NON_POOLING, SUPABASE_URL และ SUPABASE_SECRET_KEY ในไฟล์ .env.backup ก่อน (ดู DEPLOY.md)");
  process.exit(1);
}

type Tables = Record<string, Record<string, unknown>[]>;
// session และตัวนับความถี่เป็นของชั่วคราว กู้คืนแล้วให้เข้าสู่ระบบใหม่
const SKIP = new Set(["sessions", "rate_limit_hits"]);
// ตารางที่ตารางอื่นอ้างถึงต้องใส่กลับก่อน
const FIRST = ["users", "meals"];

const client = openPostgres(url).$client;
const remote = new SupabaseImageStore(SUPABASE_URL, SUPABASE_SECRET_KEY);

async function backup() {
  const dir = path.join("backups", `jodcal-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`);
  // อ่านทุกตารางจากจุดเวลาเดียวกัน
  const tables = await client.begin("isolation level repeatable read read only", async (tx) => {
    const names = await tx<{ name: string }[]>`select tablename as name from pg_tables where schemaname = 'jodcal' order by 1`;
    const out: Tables = {};
    for (const { name } of names) {
      if (SKIP.has(name)) continue;
      const rows = await tx<{ row: Record<string, unknown> }[]>`select to_json(t) as row from ${tx(`jodcal.${name}`)} t`;
      out[name] = rows.map((r) => r.row);
    }
    return out;
  });
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "data.json"), JSON.stringify(tables));

  const local = new LocalImageStore(dir);
  let missing = 0;
  for (const img of tables.images as { id: string; user_id: string }[]) {
    const bytes = await remote.get(img.user_id, img.id);
    if (bytes) await local.put(img.user_id, img.id, bytes);
    else missing++;
  }
  console.log(`สำรองแล้วที่ ${dir}: ผู้ใช้ ${tables.users.length} มื้อ ${tables.meals.length} รูป ${tables.images.length - missing}`);
  if (missing) console.warn(`มีรูป ${missing} รูปที่ไม่พบไฟล์ใน Storage`);
}

async function restore(dir: string) {
  const tables = JSON.parse(await readFile(path.join(dir, "data.json"), "utf8")) as Tables;
  const names = [...FIRST, ...Object.keys(tables).filter((n) => !FIRST.includes(n))];
  await client.begin(async (tx) => {
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from jodcal.users`;
    if (n > 0) throw new Error(`ฐานข้อมูลปลายทางมีผู้ใช้อยู่แล้ว ${n} คน จึงไม่กู้คืนทับ`);
    // เหลือแค่ข้อมูลที่ระบบสร้างเอง (ฐานข้อมูลอาหารและกุญแจ) ซึ่งมีอยู่ในชุดสำรองครบ
    for (const name of names) await tx`delete from ${tx(`jodcal.${name}`)}`;
    for (const name of names) {
      const table = tx(`jodcal.${name}`);
      await tx`insert into ${table} select * from json_populate_recordset(null::${table}, ${JSON.stringify(tables[name])}::text::json)`;
    }
  });
  const local = new LocalImageStore(dir);
  for (const img of tables.images as { id: string; user_id: string }[]) {
    const bytes = await local.get(img.user_id, img.id);
    if (bytes && !(await remote.get(img.user_id, img.id))) await remote.put(img.user_id, img.id, bytes);
  }
  console.log(`กู้คืนแล้ว: ผู้ใช้ ${tables.users.length} มื้อ ${tables.meals.length} รูป ${tables.images.length}`);
}

try {
  const at = process.argv.indexOf("--restore");
  if (at < 0) await backup();
  else if (process.argv[at + 1]) await restore(process.argv[at + 1]);
  else throw new Error("ระบุโฟลเดอร์ที่จะกู้คืน เช่น --restore backups/jodcal-2026-12-20T10-00-00");
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await client.end();
}
