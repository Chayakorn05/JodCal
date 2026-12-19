import { and, eq, isNull, ne, or } from "drizzle-orm";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generateVAPIDKeys, sendNotification } from "web-push";
import type { ReminderMealType } from "../shared/constants";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { mealReminders, meals, pushSubscriptions, type PushSubscriptionRow } from "./db/schema";
import type { Deps } from "./http";

export interface VapidDetails {
  subject: string;
  publicKey: string;
  privateKey: string;
}

export interface PushSubscriptionData {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export interface PushSender {
  send(sub: PushSubscriptionData, payload: PushPayload): Promise<void>;
}

const REMINDER_MESSAGES: Record<ReminderMealType, { title: string; body: string }> = {
  breakfast: {
    title: "ได้เวลาบันทึกมื้อเช้าแล้ว",
    body: "อย่าลืมบันทึกอาหารมื้อเช้าใน JodCal",
  },
  lunch: {
    title: "ได้เวลาบันทึกมื้อกลางวันแล้ว",
    body: "อย่าลืมบันทึกอาหารมื้อกลางวันใน JodCal",
  },
  dinner: {
    title: "ได้เวลาบันทึกมื้อเย็นแล้ว",
    body: "อย่าลืมบันทึกอาหารมื้อเย็นใน JodCal",
  },
};

export function mealReminderPayload(mealType: ReminderMealType): PushPayload {
  const msg = REMINDER_MESSAGES[mealType];
  return {
    title: msg.title,
    body: msg.body,
    url: "/#/log",
    tag: `meal-${mealType}`,
  };
}

export function resolveVapidSubject(config: Config): string {
  if (config.vapidSubject) return config.vapidSubject;
  if (config.appOrigin) {
    try {
      if (new URL(config.appOrigin).protocol === "https:") return config.appOrigin;
    } catch {
      // appOrigin ไม่ถูกต้อง ใช้ค่าเริ่มต้น
    }
  }
  return "mailto:admin@example.com";
}

function readVapidFile(filePath: string): { publicKey: string; privateKey: string } {
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<{ publicKey: string; privateKey: string }>;
  if (!parsed.publicKey || !parsed.privateKey) {
    throw new Error(`ไฟล์ ${filePath} ไม่มี publicKey หรือ privateKey`);
  }
  return { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
}

/** อ่านคีย์ VAPID จาก env ถ้าตั้งครบทั้งคู่ มิฉะนั้นสร้างและเก็บที่ DATA_DIR/vapid.json */
export function loadVapidDetails(config: Config): VapidDetails {
  const subject = resolveVapidSubject(config);
  if (config.vapidPublicKey && config.vapidPrivateKey) {
    return {
      subject,
      publicKey: config.vapidPublicKey,
      privateKey: config.vapidPrivateKey,
    };
  }

  const vapidPath = path.join(config.dataDir, "vapid.json");
  if (existsSync(vapidPath)) {
    const keys = readVapidFile(vapidPath);
    return { subject, ...keys };
  }

  mkdirSync(config.dataDir, { recursive: true });
  const generated = generateVAPIDKeys();
  const content = JSON.stringify({ publicKey: generated.publicKey, privateKey: generated.privateKey }, null, 2);
  try {
    writeFileSync(vapidPath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    return { subject, publicKey: generated.publicKey, privateKey: generated.privateKey };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      const keys = readVapidFile(vapidPath);
      return { subject, ...keys };
    }
    throw err;
  }
}

export function createWebPushSender(vapid: VapidDetails, sendFn: typeof sendNotification = sendNotification): PushSender {
  return {
    async send(sub, payload) {
      await sendFn(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        JSON.stringify(payload),
        {
          TTL: 1800,
          timeout: 10_000,
          vapidDetails: vapid,
        },
      );
    },
  };
}

export async function sendPushToSubscription(
  db: Db,
  sender: PushSender,
  sub: Pick<PushSubscriptionRow, "id" | "endpoint" | "p256dh" | "auth">,
  payload: PushPayload,
): Promise<boolean> {
  try {
    await sender.send({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }, payload);
    return true;
  } catch (err) {
    const status =
      typeof (err as { statusCode?: unknown })?.statusCode === "number" ? (err as { statusCode: number }).statusCode : undefined;
    if (status === 404 || status === 410) {
      db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id)).run();
    } else {
      let hostname = "unknown";
      try {
        hostname = new URL(sub.endpoint).hostname;
      } catch {
        // endpoint ผิดรูปแบบ
      }
      console.warn(`[push] ส่งแจ้งเตือนไม่สำเร็จ status=${status ?? "error"} host=${hostname}`);
    }
    return false;
  }
}

function localDayAndMinutes(timeZone: string, now: Date): { day: string; minutes: number } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
    const year = get("year");
    const month = get("month");
    const day = get("day");
    const hour = Number(get("hour"));
    const minute = Number(get("minute"));
    if (!year || !month || !day || Number.isNaN(hour) || Number.isNaN(minute)) return null;
    return { day: `${year}-${month}-${day}`, minutes: hour * 60 + minute };
  } catch {
    return null;
  }
}

function parseTimeMinutes(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

const REMINDER_WINDOW_MINUTES = 10;
/** ส่งพร้อมกันเป็นชุด คนท้ายคิวจะได้ไม่ต้องรอปลายทางที่ช้าทีละราย */
const SEND_BATCH = 20;

export async function runReminders(deps: Deps, sender: PushSender, now = new Date()): Promise<void> {
  const { db } = deps;
  const rows = db.select().from(mealReminders).where(eq(mealReminders.enabled, true)).all();
  const queue: { sub: PushSubscriptionRow; payload: PushPayload }[] = [];
  for (const row of rows) {
    const targetMinutes = parseTimeMinutes(row.time);
    if (targetMinutes === null) continue;
    const local = localDayAndMinutes(row.timeZone, now);
    if (!local) continue;
    if (local.minutes < targetMinutes || local.minutes >= targetMinutes + REMINDER_WINDOW_MINUTES) continue;
    if (row.lastSentDay === local.day) continue;

    const logged = db
      .select({ id: meals.id })
      .from(meals)
      .where(and(eq(meals.userId, row.userId), eq(meals.date, local.day), eq(meals.mealType, row.mealType)))
      .limit(1)
      .get();
    if (logged) continue;

    const subs = db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, row.userId)).all();
    if (subs.length === 0) continue;

    // จองสิทธิ์ส่งของวันนี้ด้วย UPDATE แบบมีเงื่อนไขก่อนส่ง เพื่อกันการส่งซ้ำ
    const claimed = db
      .update(mealReminders)
      .set({ lastSentDay: local.day })
      .where(
        and(
          eq(mealReminders.userId, row.userId),
          eq(mealReminders.mealType, row.mealType),
          eq(mealReminders.enabled, true),
          or(isNull(mealReminders.lastSentDay), ne(mealReminders.lastSentDay, local.day)),
        ),
      )
      .run();
    if (claimed.changes === 0) continue;

    const payload = mealReminderPayload(row.mealType);
    for (const sub of subs) queue.push({ sub, payload });
  }

  for (let i = 0; i < queue.length; i += SEND_BATCH)
    await Promise.all(queue.slice(i, i + SEND_BATCH).map(({ sub, payload }) => sendPushToSubscription(db, sender, sub, payload)));
}
