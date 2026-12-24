import { sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { FOOD_SEED, seedSourceNote } from "./foods-seed";
import * as schema from "./schema";

const migrationsFolder = fileURLToPath(new URL("../../../drizzle", import.meta.url));

// type กลางที่ใช้ได้ทั้ง PostgresJsDatabase, PgliteDatabase และ PgTransaction
export type Db = PgDatabase<any, typeof schema>;

/**
 * postgres-js ส่งพารามิเตอร์ที่ไม่รู้จักใน URL ต่อให้เซิร์ฟเวอร์เป็นค่าตั้งของ session
 * URL จาก Supabase มีพารามิเตอร์เฉพาะทาง (เช่น supa, pgbouncer) ซึ่ง Postgres จะปฏิเสธ จึงเก็บไว้แค่ sslmode
 * ถ้า URL ไม่ระบุ sslmode ให้บังคับเข้ารหัส ยกเว้นฐานข้อมูลในเครื่อง
 */
export function cleanPostgresUrl(raw: string): string {
  const url = new URL(raw);
  for (const key of [...url.searchParams.keys()]) if (key !== "sslmode") url.searchParams.delete(key);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!local && !url.searchParams.has("sslmode")) url.searchParams.set("sslmode", "require");
  return url.toString();
}

export function openPostgres(url: string): PostgresJsDatabase<typeof schema> & { $client: postgres.Sql } {
  const client = postgres(cleanPostgresUrl(url), {
    // จำเป็นเมื่อต่อผ่าน transaction pooler (เช่น Supabase Supavisor)
    prepare: false,
    max: 5,
    // ห้ามส่งคำสั่งซ้อนในสายเดียวกัน: ผ่าน pooler แล้วบางคำสั่งค้างจนหมดเวลา เมื่อมีคำสั่งพร้อมกันเกิน max
    max_pipeline: 1,
    idle_timeout: 20,
    connect_timeout: 10,
    // ข้อความแจ้งทั่วไป เช่น "มีอยู่แล้ว ข้ามไป" ไม่ใช่ข้อผิดพลาด
    onnotice: () => {},
  });
  return drizzlePostgres(client, { schema });
}

/** สำหรับ dev/test เท่านั้น ใช้ dynamic import เพื่อไม่ให้ PGlite ติดใน bundle ใช้งานจริง */
export async function openPglite(target: string = "memory") {
  const pglitePkg = "@electric-sql/pglite";
  const drizzlePglitePkg = "drizzle-orm/pglite";
  const [{ PGlite }, { drizzle }] = (await Promise.all([
    import(/* @vite-ignore */ pglitePkg),
    import(/* @vite-ignore */ drizzlePglitePkg),
  ])) as [typeof import("@electric-sql/pglite"), typeof import("drizzle-orm/pglite")];
  const dataDir = target === "memory" || target === ":memory:" ? undefined : target;
  const client = await PGlite.create(dataDir);
  return drizzle(client, { schema });
}

export async function migrateDb(db: Db): Promise<void> {
  await migrate(db as PostgresJsDatabase<typeof schema>, {
    migrationsFolder,
    migrationsSchema: "drizzle",
  });
}

export async function seedFoods(db: Db): Promise<void> {
  await db
    .insert(schema.foods)
    .values(
      FOOD_SEED.map(([name, aliases, [kcal, carbG, sugarG, proteinG, fatG], serving], i) => ({
        id: `seed-${i + 1}`,
        name,
        aliases,
        kcal,
        carbG,
        sugarG,
        proteinG,
        fatG,
        servingLabel: serving?.[0] ?? null,
        servingG: serving?.[1] ?? null,
        sourceNote: seedSourceNote(i),
      })),
    )
    // รายการเริ่มต้นอัปเดตตามโค้ดทุกครั้งที่เปิดระบบ
    .onConflictDoUpdate({
      target: schema.foods.id,
      set: {
        name: sql`excluded.name`,
        aliases: sql`excluded.aliases`,
        kcal: sql`excluded.kcal`,
        carbG: sql`excluded.carb_g`,
        sugarG: sql`excluded.sugar_g`,
        proteinG: sql`excluded.protein_g`,
        fatG: sql`excluded.fat_g`,
        servingLabel: sql`excluded.serving_label`,
        servingG: sql`excluded.serving_g`,
        sourceNote: sql`excluded.source_note`,
      },
    });
}

export async function closeDb(db: Db): Promise<void> {
  const client = (db as { $client?: { end?: () => Promise<void>; close?: () => Promise<void> } }).$client;
  if (client?.end) await client.end();
  else if (client?.close) await client.close();
}
