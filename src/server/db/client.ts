import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { fileURLToPath } from "node:url";
import { FOOD_SEED, SEED_SOURCE } from "./foods-seed";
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
      FOOD_SEED.map(([name, aliases, [kcal, carbG, sugarG, proteinG, fatG]], i) => ({
        id: `seed-${i + 1}`,
        name,
        aliases,
        kcal,
        carbG,
        sugarG,
        proteinG,
        fatG,
        sourceNote: SEED_SOURCE,
      })),
    )
    .onConflictDoNothing()
    .run();
  return db;
}

export type Db = ReturnType<typeof openDb>;
