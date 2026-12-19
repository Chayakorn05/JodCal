import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  schemaFilter: ["jodcal"],
  migrations: {
    schema: "drizzle",
    table: "__drizzle_migrations",
  },
});
