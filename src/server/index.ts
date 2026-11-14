import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createApi } from "./app";
import { loadConfig } from "./config";
import { openDb } from "./db/client";

try {
  process.loadEnvFile();
} catch {
  // ไม่มีไฟล์ .env ใช้ค่าเริ่มต้น
}

const config = loadConfig();
mkdirSync(config.dataDir, { recursive: true });
const db = openDb(path.join(config.dataDir, "jodcal.db"));

const app = new Hono();
app.route("/api", createApi({ db, config }));

// โหมดใช้งานจริง: เสิร์ฟหน้าเว็บที่ build แล้วจาก dist
if (existsSync("dist/index.html")) {
  app.use("*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
}

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`JodCal API พร้อมใช้งานที่ http://localhost:${info.port}${config.ai ? "" : " (ยังไม่ได้ตั้งค่า AI)"}`);
});
