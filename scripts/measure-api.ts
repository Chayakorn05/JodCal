// วัดความเร็วของ API ที่อ่านข้อมูล ด้วยข้อมูลจำลอง 1 ปี 20 บัญชี ในฐานข้อมูลชั่วคราวในหน่วยความจำ
// ใช้: npx tsx scripts/measure-api.ts          (ไม่อ่าน .env และไม่แตะฐานข้อมูลจริง)
import { sql } from "drizzle-orm";
import { createApi } from "../src/server/app";
import { loadConfig } from "../src/server/config";
import { closeDb, migrateDb, openPglite, seedFoods } from "../src/server/db/client";
import { LocalImageStore } from "../src/server/images";
import { localToday } from "../src/shared/dates";

const USERS = 20;
const DAYS = 365;
const RUNS = 15;
const today = localToday();

const db = await openPglite("memory");
await migrateDb(db);
await seedFoods(db);
const api = createApi({ db, config: loadConfig({}), images: new LocalImageStore(".") });

let cookie = "";
const call = async (method: string, url: string, body?: unknown) => {
  const res = await api.request(url, {
    method,
    headers: { Origin: "http://localhost", Host: "localhost", "Content-Type": "application/json", Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${await res.text()}`);
  cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
  return res.text();
};
await call("POST", "/auth/register", { email: "measure@example.test", password: "measure-only-1", name: "วัด" });

// บัญชีแรกคือบัญชีที่ใช้วัด ที่เหลือมีไว้ให้ตารางใหญ่เหมือนมีหลายคนใช้
await db.execute(sql.raw(`
  INSERT INTO jodcal.users (id, email, password_hash, name, created_at)
    SELECT 'u' || u, 'u' || u || '@example.test', 'x', 'u', 0 FROM generate_series(2, ${USERS}) u;
`));
await db.execute(sql.raw(`
  INSERT INTO jodcal.meals (id, user_id, name, meal_type, date, kcal, created_at)
    SELECT us.id || '-' || d || '-' || m, us.id, 'เมนู ' || ((d * 7 + m) % 60), (ARRAY['breakfast','lunch','dinner'])[m], to_char(DATE '${today}' - d, 'YYYY-MM-DD'), 600, d * 10 + m
    FROM jodcal.users us, generate_series(0, ${DAYS - 1}) d, generate_series(1, 3) m;
`));
await db.execute(sql.raw(`
  INSERT INTO jodcal.meal_ingredients (id, meal_id, position, name, amount_g, unit, source, food_id, ref_amount_g, ref_kcal, kcal, carb_g, protein_g, fat_g, sugar_g)
    SELECT me.id || '-' || i, me.id, i, 'ของ ' || i, 100, 'g', 'food-catalog', 'seed-' || (1 + (me.created_at + i) % 200), 100, 200, 200, 20, 10, 5, 2
    FROM jodcal.meals me, generate_series(0, 2) i;
`));
await db.execute(sql.raw(`
  INSERT INTO jodcal.weight_logs (id, user_id, date, weight_kg, height_cm)
    SELECT us.id || '-w' || d, us.id, to_char(DATE '${today}' - d, 'YYYY-MM-DD'), 70 + d * 0.01, 170 FROM jodcal.users us, generate_series(0, ${DAYS - 1}) d;
`));
await db.execute(sql.raw("ANALYZE"));

const rows: { คำขอ: string; "กลาง (ms)": number; "ช้าสุด (ms)": number; "ขนาด (kB)": number }[] = [];
for (const url of [
  "/auth/me",
  `/summary/daily?date=${today}`,
  `/summary/weekly?date=${today}`,
  `/summary/range?date=${today}&days=30`,
  `/summary/range?date=${today}&days=90`,
  "/weight-logs",
  "/meals/frequent",
  "/meals/history?q=5&size=10",
  "/foods/search?q=%E0%B8%82%E0%B9%89%E0%B8%B2%E0%B8%A7",
  "/foods",
  "/my-foods",
  "/account/export",
]) {
  const times: number[] = [];
  let size = 0;
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    size = (await call("GET", url)).length;
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  rows.push({ คำขอ: decodeURIComponent(url).replace(today, "วันนี้"), "กลาง (ms)": Math.round(times[RUNS >> 1] * 10) / 10, "ช้าสุด (ms)": Math.round(times[RUNS - 1]), "ขนาด (kB)": Math.round(size / 1000) });
}
console.table(rows);
await closeDb(db);
