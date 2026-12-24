import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createApi } from "./app";
import { loadConfig } from "./config";
import { closeDb, migrateDb, openPglite, openPostgres, seedFoods, type Db } from "./db/client";
import { securityHeaders } from "./http";
import { LocalImageStore, SupabaseImageStore, type ImageStore } from "./images";
import { createWebPushSender, loadVapidDetails, runReminders } from "./push";

try {
  // เทสต์หน้าเว็บตั้ง SKIP_ENV_FILE เพื่อไม่ให้ใช้ค่าจริงใน .env
  if (process.env.SKIP_ENV_FILE !== "1") process.loadEnvFile();
} catch {
  // ไม่มีไฟล์ .env ใช้ค่าเริ่มต้น
}

const config = loadConfig();

let db: Db;
if (config.databaseUrl) {
  db = openPostgres(config.databaseUrl);
} else {
  const pgDir = path.join(config.dataDir, "pg");
  mkdirSync(pgDir, { recursive: true });
  db = await openPglite(pgDir);
  await migrateDb(db);
  await seedFoods(db);
}

const images: ImageStore =
  config.supabaseUrl && config.supabaseSecretKey
    ? new SupabaseImageStore(config.supabaseUrl, config.supabaseSecretKey)
    : new LocalImageStore(config.dataDir);

const pushSender = createWebPushSender(await loadVapidDetails(db, config));
const deps = { db, config, images, pushSender };

if (config.production && !config.appOrigin)
  console.warn("[config] APP_ORIGIN ไม่ได้ตั้ง: ตัวกัน CSRF จะเทียบ Origin กับ Host แทน ควรตั้งเป็นที่อยู่จริงของเว็บ เช่น https://jodcal.example.com");
if (config.production && !config.signupCode)
  console.warn("[config] SIGNUP_CODE ไม่ได้ตั้ง: ใครที่เข้าเว็บได้ก็สมัครและใช้โควตา AI ได้ ถ้าใช้กันเองควรตั้งรหัสเชิญ");

const app = new Hono();
app.use("*", securityHeaders);
app.route("/api", createApi(deps));

// โหมดใช้งานจริง: เสิร์ฟหน้าเว็บที่ build แล้วจาก dist
if (existsSync("dist/index.html")) {
  app.use(
    "*",
    serveStatic({
      root: "./dist",
      // ไฟล์ใน assets มี hash ในชื่อ เก็บแคชได้นาน ส่วน index.html ต้องโหลดใหม่ทุกครั้งเพื่อรับเวอร์ชันล่าสุด
      onFound: (p, c) => c.header("Cache-Control", p.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache"),
    }),
  );
  app.get("*", serveStatic({ path: "./dist/index.html", onFound: (_p, c) => c.header("Cache-Control", "no-cache") }));
}

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`JodCal API พร้อมใช้งานที่ http://localhost:${info.port}${config.ai ? "" : " (ยังไม่ได้ตั้งค่า AI)"}`);
});

let runningReminders = false;
const tickReminders = async () => {
  if (runningReminders) return;
  runningReminders = true;
  try {
    await runReminders(deps, pushSender);
  } catch (e) {
    console.error("[push] รอบส่งแจ้งเตือนมื้ออาหารผิดพลาด:", e);
  } finally {
    runningReminders = false;
  }
};
const reminderTimer = setInterval(() => {
  void tickReminders();
}, 30_000);
reminderTimer.unref();

// ปิดอย่างเรียบร้อยเมื่อระบบสั่งหยุด: รับคำขอที่ค้างให้จบ แล้วปิดฐานข้อมูล
const shutdown = (signal: string) => {
  console.log(`[server] ได้รับ ${signal} กำลังปิด`);
  clearInterval(reminderTimer);
  server.close(() => {
    void closeDb(db).finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
