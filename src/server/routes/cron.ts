import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Db } from "../db/client";
import { appSettings } from "../db/schema";
import { HttpError, type AppEnv, type Deps } from "../http";
import { createWebPushSender, loadVapidDetails, runReminders } from "../push";

export const CRON_SECRET_KEY = "cron_secret";

/** สร้างรหัสลับครั้งแรกและเก็บในฐานข้อมูล pg_cron อ่านจากที่เดียวกัน จึงไม่ต้องตั้งค่าเพิ่มที่ไหน */
export async function ensureCronSecret(db: Db): Promise<void> {
  await db
    .insert(appSettings)
    .values({ key: CRON_SECRET_KEY, value: randomBytes(32).toString("base64url") })
    .onConflictDoNothing({ target: appSettings.key });
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();

/** pg_cron ใน Supabase เรียกทุกนาที ลงทะเบียนก่อนตัวกัน CSRF และการล็อกอิน เพราะใช้รหัสลับของตัวเอง */
export function registerCronRoutes(api: Hono<AppEnv>, deps: Deps) {
  api.post("/cron/reminders", async (c) => {
    const token = /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "")?.[1];
    if (!token) throw new HttpError(401, "unauthenticated", "ไม่ได้รับอนุญาต");
    const [row] = await deps.db.select().from(appSettings).where(eq(appSettings.key, CRON_SECRET_KEY)).limit(1);
    if (typeof row?.value !== "string" || !timingSafeEqual(sha256(token), sha256(row.value)))
      throw new HttpError(401, "unauthenticated", "ไม่ได้รับอนุญาต");
    const sender = deps.pushSender ?? createWebPushSender(await loadVapidDetails(deps.db, deps.config));
    await runReminders(deps, sender);
    return c.json({ ok: true });
  });
}
