// จุดเริ่มของ Vercel Function: คำขอ /api/* ทั้งหมดเข้าที่นี่ (ดู scripts/build-vercel.mjs)
// ไม่ migrate ตอนทำงาน เพราะทำไปแล้วตอน build (scripts/setup-production.ts)
import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import { createApi } from "./app";
import { loadConfig } from "./config";
import { openPostgres } from "./db/client";
import { SupabaseImageStore } from "./images";

const config = loadConfig();
if (!config.databaseUrl || !config.supabaseUrl || !config.supabaseSecretKey)
  throw new Error("ยังไม่ได้เชื่อม Supabase กับโปรเจกต์ Vercel: ต้องมี POSTGRES_URL, SUPABASE_URL และ SUPABASE_SECRET_KEY");

const app = new Hono();
app.route(
  "/api",
  createApi({
    db: openPostgres(config.databaseUrl),
    config,
    images: new SupabaseImageStore(config.supabaseUrl, config.supabaseSecretKey),
  }),
);

export default getRequestListener(app.fetch);
