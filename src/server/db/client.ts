import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { fileURLToPath } from "node:url";
import { FOOD_SEED, seedSourceNote } from "./foods-seed";
import * as schema from "./schema";

const migrationsFolder = fileURLToPath(new URL("../../../drizzle", import.meta.url));

export function openDb(file: string) {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });
  db.insert(schema.foods)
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
    })
    .run();
  return db;
}

export type Db = ReturnType<typeof openDb>;
