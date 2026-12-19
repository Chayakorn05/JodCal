import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { REMINDER_MEALS } from "../../shared/constants";
import {
  pushRemindersSchema,
  pushSubscriptionSchema,
  pushUnsubscribeSchema,
  type MealReminderDto,
  type PushSettingsDto,
} from "../../shared/schemas";
import { mealReminders, pushSubscriptions } from "../db/schema";
import { createLimiter, HttpError, parseBody, type AppEnv, type Deps } from "../http";
import { createWebPushSender, loadVapidDetails, sendPushToSubscription, type VapidDetails } from "../push";

const MAX_SUBSCRIPTIONS_PER_USER = 10;

export function registerPushRoutes(api: Hono<AppEnv>, deps: Deps) {
  const { db, config } = deps;
  // โหลดคีย์ VAPID แบบ lazy เพื่อไม่ให้ createApi ต้องเป็น async
  let vapidPromise: Promise<VapidDetails> | null = null;
  const getVapid = () => {
    if (!vapidPromise) {
      vapidPromise = loadVapidDetails(db, config).catch((err) => {
        vapidPromise = null;
        throw err;
      });
    }
    return vapidPromise;
  };
  const getSender = async () => deps.pushSender ?? createWebPushSender(await getVapid());
  const allowTest = createLimiter(db, "push", config.pushTestLimit);

  const loadSettings = async (userId: string): Promise<PushSettingsDto> => {
    const [vapid, rows] = await Promise.all([
      getVapid(),
      db.select().from(mealReminders).where(eq(mealReminders.userId, userId)),
    ]);
    const byType = new Map(rows.map((r) => [r.mealType, r]));
    const reminders: MealReminderDto[] = REMINDER_MEALS.map((m) => {
      const row = byType.get(m.mealType);
      return {
        mealType: m.mealType,
        time: row?.time ?? m.defaultTime,
        enabled: row?.enabled ?? false,
      };
    });
    const timeZone = rows[0]?.timeZone ?? config.timeZone;
    return {
      publicKey: vapid.publicKey,
      timeZone,
      reminders,
    };
  };

  api.get("/push/settings", async (c) => {
    return c.json(await loadSettings(c.get("user").id));
  });

  api.put("/push/reminders", async (c) => {
    const input = await parseBody(c, pushRemindersSchema);
    const userId = c.get("user").id;

    await db.transaction(async (tx) => {
      for (const item of input.reminders) {
        const [existing] = await tx
          .select()
          .from(mealReminders)
          .where(and(eq(mealReminders.userId, userId), eq(mealReminders.mealType, item.mealType)))
          .limit(1);
        if (!existing) {
          await tx.insert(mealReminders).values({
            userId,
            mealType: item.mealType,
            time: item.time,
            enabled: item.enabled,
            timeZone: input.timeZone,
            lastSentDay: null,
          });
        } else {
          // รีเซ็ตวันที่ส่งล่าสุดเฉพาะเมื่อเวลาหรือสถานะเปิด/ปิดเปลี่ยน
          const resetLastSent = existing.time !== item.time || existing.enabled !== item.enabled;
          await tx
            .update(mealReminders)
            .set({
              time: item.time,
              enabled: item.enabled,
              timeZone: input.timeZone,
              ...(resetLastSent ? { lastSentDay: null } : {}),
            })
            .where(and(eq(mealReminders.userId, userId), eq(mealReminders.mealType, item.mealType)));
        }
      }
    });

    return c.json(await loadSettings(userId));
  });

  api.post("/push/subscribe", async (c) => {
    const input = await parseBody(c, pushSubscriptionSchema);
    const userId = c.get("user").id;
    const now = Date.now();

    await db.transaction(async (tx) => {
      // ล็อกระดับผู้ใช้เพื่อกันการ subscribe พร้อมกันหลายเครื่องทำให้เกินขีดจำกัด 10 เครื่อง
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`push-sub:${userId}`}, 0))`);
      await tx
        .insert(pushSubscriptions)
        .values({
          id: randomUUID(),
          userId,
          endpoint: input.endpoint,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
          createdAt: now,
        })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: {
            userId,
            p256dh: input.keys.p256dh,
            auth: input.keys.auth,
            createdAt: now,
          },
        });

      const own = await tx
        .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId))
        .orderBy(asc(pushSubscriptions.createdAt), asc(pushSubscriptions.id));

      const excess = own.length - MAX_SUBSCRIPTIONS_PER_USER;
      if (excess > 0) {
        const toDelete = own
          .filter((r) => r.endpoint !== input.endpoint)
          .slice(0, excess)
          .map((r) => r.id);
        if (toDelete.length > 0) {
          await tx
            .delete(pushSubscriptions)
            .where(
              and(
                eq(pushSubscriptions.userId, userId),
                ne(pushSubscriptions.endpoint, input.endpoint),
                inArray(pushSubscriptions.id, toDelete),
              ),
            );
        }
      }
    });

    return c.json({ ok: true });
  });

  api.post("/push/unsubscribe", async (c) => {
    const input = await parseBody(c, pushUnsubscribeSchema);
    await db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, c.get("user").id), eq(pushSubscriptions.endpoint, input.endpoint)));
    return c.json({ ok: true });
  });

  api.post("/push/test", async (c) => {
    const userId = c.get("user").id;
    if (!(await allowTest(userId))) {
      throw new HttpError(429, "too-many-requests", "ส่งแจ้งเตือนทดสอบบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่");
    }
    const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    const sender = await getSender();
    let sent = 0;
    let failed = 0;
    const payload = {
      title: "ทดสอบแจ้งเตือน JodCal",
      body: "การแจ้งเตือนมื้ออาหารบนอุปกรณ์นี้พร้อมใช้งานแล้ว",
      url: "/#/log",
      tag: "meal-test",
    };
    for (const sub of subs) {
      if (await sendPushToSubscription(db, sender, sub, payload)) sent += 1;
      else failed += 1;
    }
    return c.json({ sent, failed });
  });
}
