import { sql } from "drizzle-orm";
import { closeDb, migrateDb, openPglite, openPostgres, seedFoods, type Db } from "../src/server/db/client";

/**
 * ปกติใช้ PGlite ในหน่วยความจำ ตั้ง TEST_DATABASE_URL เพื่อรันกับ Postgres จริง (เช่น image supabase/postgres)
 * PGlite ทำทีละคำสั่ง จึงจับปัญหาคำขอพร้อมกันได้ไม่หมด แต่ละไฟล์เทสต์ได้ฐานข้อมูลใหม่ของตัวเอง
 */
async function openTestDb(): Promise<Db> {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) return openPglite("memory");
  const name = `jodcal_test_${process.pid}_${Date.now()}`;
  const admin = openPostgres(base);
  await admin.execute(sql.raw(`CREATE DATABASE ${name}`));
  await closeDb(admin);
  const url = new URL(base);
  url.pathname = `/${name}`;
  return openPostgres(url.toString());
}

export async function createTestDb(): Promise<Db> {
  const db = await openTestDb();
  await migrateDb(db);
  await seedFoods(db);
  return db;
}

export async function resetTestDb(db: Db): Promise<void> {
  await db.execute(
    sql.raw(
      "TRUNCATE TABLE jodcal.users, jodcal.sessions, jodcal.weight_logs, jodcal.images, jodcal.meals, jodcal.meal_ingredients, jodcal.exercises, jodcal.ai_quota, jodcal.user_foods, jodcal.rate_limit_hits, jodcal.ai_scans, jodcal.push_subscriptions, jodcal.meal_reminders, jodcal.barcode_products, jodcal.app_settings RESTART IDENTITY CASCADE",
    ),
  );
}

export { closeDb };
