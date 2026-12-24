import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateVAPIDKeys, type sendNotification } from "web-push";
import { createApi } from "../src/server/app";
import { loadConfig, type Config } from "../src/server/config";
import { cleanPostgresUrl, openPostgres, type Db } from "../src/server/db/client";
import { appSettings, mealReminders, pushSubscriptions, rateLimitHits } from "../src/server/db/schema";
import { LocalImageStore } from "../src/server/images";
import { createWebPushSender, loadVapidDetails, runReminders, type PushPayload, type PushSender, type PushSubscriptionData } from "../src/server/push";
import { CRON_SECRET_KEY, ensureCronSecret } from "../src/server/routes/cron";
import { closeDb, createTestDb, resetTestDb } from "./db-helper";

const ORIGIN = "http://localhost";

const b64 = (bytes: number) => randomBytes(bytes).toString("base64url");
const makeSub = (endpoint = "https://fcm.googleapis.com/fcm/send/sub-1") => ({
  endpoint,
  keys: {
    p256dh: b64(65),
    auth: b64(16),
  },
});

let testDb: Db;
const tempDirs: string[] = [];

beforeAll(async () => {
  testDb = await createTestDb();
});

beforeEach(async () => {
  await resetTestDb(testDb);
});

afterAll(async () => {
  await closeDb(testDb);
});

function makeTempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "jodcal-push-"));
  tempDirs.push(dir);
  return dir;
}

function setup(overrides: Partial<Config> = {}, pushSender?: PushSender, db: Db = testDb) {
  const dataDir = overrides.dataDir ?? makeTempDir();
  const config = { ...loadConfig({}), dataDir, ...overrides };
  const sent: { sub: PushSubscriptionData; payload: PushPayload }[] = [];
  const sender: PushSender = pushSender ?? {
    async send(sub, payload) {
      sent.push({ sub, payload });
    },
  };
  const images = new LocalImageStore(dataDir);
  const api = createApi({ db, config, images, pushSender: sender });

  const client = () => {
    let cookie = "";
    return async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await api.request(url, {
        method,
        headers: { Origin: ORIGIN, Host: "localhost", "Content-Type": "application/json", Cookie: cookie, ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      const json: any = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
      return { status: res.status, json };
    };
  };

  const signUp = async (email: string) => {
    const call = client();
    const res = await call("POST", "/auth/register", { email, password: "password123", name: "ผู้ใช้ทดสอบ" });
    expect(res.status).toBe(201);
    return call;
  };

  return { client, signUp, dataDir, api, db, config, images, sender, sent };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("VAPID keys และการตั้งค่า", () => {
  it("สร้างคีย์ใน app_settings ครั้งแรกและอ่านของเดิมในรอบถัดไป ไม่ log privateKey", async () => {
    const dataDir = makeTempDir();
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const config = { ...loadConfig({}), dataDir };

    const first = await loadVapidDetails(testDb, config);
    const rows = await testDb.select().from(appSettings).where(eq(appSettings.key, "vapid_keys"));
    expect(rows).toHaveLength(1);
    const stored = rows[0].value as { publicKey: string; privateKey: string };
    expect(stored.publicKey).toBe(first.publicKey);
    expect(stored.privateKey).toBe(first.privateKey);

    const second = await loadVapidDetails(testDb, config);
    expect(second).toEqual(first);

    const loggedText = [...logSpy.mock.calls.flat(), ...warnSpy.mock.calls.flat()].join(" ");
    expect(loggedText).not.toContain(first.privateKey);
  });

  it("สร้างคีย์ VAPID พร้อมกันหลายคำขอต้องได้คู่เดียวกันทั้งหมด", async () => {
    const config = { ...loadConfig({}), dataDir: makeTempDir() };
    const results = await Promise.all(Array.from({ length: 10 }, () => loadVapidDetails(testDb, config)));
    for (const r of results) {
      expect(r).toEqual(results[0]);
    }
    const rows = await testDb.select().from(appSettings).where(eq(appSettings.key, "vapid_keys"));
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toEqual({ publicKey: results[0].publicKey, privateKey: results[0].privateKey });
  });

  it("ใช้ env VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY เมื่อตั้งครบทั้งคู่ และคำนวณ subject ถูกต้อง", async () => {
    const dataDir = makeTempDir();
    const keys = generateVAPIDKeys();
    const cfg = loadConfig({
      DATA_DIR: dataDir,
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
      APP_ORIGIN: "https://jodcal.example.com",
    });
    const d1 = await loadVapidDetails(testDb, cfg);
    expect(d1).toEqual({ subject: "https://jodcal.example.com", publicKey: keys.publicKey, privateKey: keys.privateKey });
    expect(await testDb.select().from(appSettings).where(eq(appSettings.key, "vapid_keys"))).toHaveLength(0);

    // ถ้าตั้งไม่ครบทั้งคู่ต้องสร้างและเก็บใน app_settings แทน และ http:// appOrigin ต้องตกกลับเป็น mailto:admin@example.com
    const partial = loadConfig({
      DATA_DIR: dataDir,
      VAPID_PUBLIC_KEY: keys.publicKey,
      APP_ORIGIN: "http://localhost:5173",
    });
    const d2 = await loadVapidDetails(testDb, partial);
    expect(d2.subject).toBe("mailto:admin@example.com");
    expect(d2.publicKey).not.toBe(keys.publicKey);
    expect(await testDb.select().from(appSettings).where(eq(appSettings.key, "vapid_keys"))).toHaveLength(1);

    // VAPID_SUBJECT มีความสำคัญสูงสุด
    const withSubject = loadConfig({
      DATA_DIR: dataDir,
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
      VAPID_SUBJECT: "mailto:ops@jodcal.example",
      APP_ORIGIN: "https://jodcal.example.com",
    });
    expect((await loadVapidDetails(testDb, withSubject)).subject).toBe("mailto:ops@jodcal.example");
  });

  it("createApi ไม่เริ่ม timer และ createWebPushSender ส่งด้วย TTL 1800 และ timeout 10 วินาที", async () => {
    const intervalSpy = vi.spyOn(globalThis, "setInterval");
    const { config } = setup();
    expect(intervalSpy).not.toHaveBeenCalled();

    const vapid = await loadVapidDetails(testDb, config);
    const sendSpy = vi.fn<typeof sendNotification>().mockResolvedValueOnce({ statusCode: 201, body: "", headers: {} });
    const sender = createWebPushSender(vapid, sendSpy);
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: b64(65), auth: b64(16) };
    const payload: PushPayload = { title: "t", body: "b", url: "/#/log", tag: "meal-breakfast" };

    await sender.send(sub, payload);
    expect(sendSpy).toHaveBeenCalledWith(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
      { TTL: 1800, timeout: 10_000, vapidDetails: vapid },
    );
  });
});

describe("การตรวจ endpoint (SSRF) และ schema", () => {
  it("ปฏิเสธ SSRF ทุกแบบ รวมถึง fcm.googleapis.com.evil.com, port, userinfo, non-https และ key ผิดรูปแบบ", async () => {
    const { signUp } = setup();
    const call = await signUp("ssrf@example.com");

    const badEndpoints = [
      "http://fcm.googleapis.com/fcm/send/1",
      "https://user:pass@fcm.googleapis.com/fcm/send/1",
      "https://user@fcm.googleapis.com/fcm/send/1",
      "https://fcm.googleapis.com:8443/fcm/send/1",
      "https://fcm.googleapis.com:8080/fcm/send/1",
      "https://fcm.googleapis.com.evil.com/fcm/send/1",
      "https://sub.fcm.googleapis.com/fcm/send/1",
      "https://evil.com/fcm.googleapis.com",
      "https://push.services.mozilla.com/wpush/v2/1",
      "https://evilpush.services.mozilla.com/wpush/v2/1",
      "https://web.push.apple.com.evil.com/1",
      "https://evilnotify.windows.com/1",
      "https://127.0.0.1/push",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/push",
      "not-a-url",
    ];

    for (const endpoint of badEndpoints) {
      const res = await call("POST", "/push/subscribe", makeSub(endpoint));
      expect(res.status, `endpoint ที่ควรไม่ผ่าน: ${endpoint}`).toBe(400);
    }

    // key ความยาวผิดหรือไม่ใช่ base64url
    expect((await call("POST", "/push/subscribe", { endpoint: "https://fcm.googleapis.com/fcm/send/1", keys: { p256dh: b64(32), auth: b64(16) } })).status).toBe(400);
    expect((await call("POST", "/push/subscribe", { endpoint: "https://fcm.googleapis.com/fcm/send/1", keys: { p256dh: b64(65), auth: b64(8) } })).status).toBe(400);
    expect((await call("POST", "/push/subscribe", { endpoint: "https://fcm.googleapis.com/fcm/send/1", keys: { p256dh: "!".repeat(87), auth: b64(16) } })).status).toBe(400);

    // ปลายทางที่อนุญาตทั้งหมด
    const goodEndpoints = [
      "https://fcm.googleapis.com/fcm/send/ok-1",
      "https://updates.push.services.mozilla.com/wpush/v2/ok-2",
      "https://web.push.apple.com/ok-3",
      "https://wns2-bl2p.notify.windows.com/w/?token=ok-4",
    ];
    for (const endpoint of goodEndpoints) {
      const res = await call("POST", "/push/subscribe", makeSub(endpoint));
      expect(res.status, `endpoint ที่ควรผ่าน: ${endpoint}`).toBe(200);
    }
  });
});

describe("การจัดการ subscription, สิทธิ์เจ้าของ และ reminders API", () => {
  it("ต้องล็อกอินก่อนใช้งานทุก endpoint และค่าเริ่มต้นเป็น 07:00/12:00/18:00 ปิดอยู่", async () => {
    const { client, signUp } = setup();
    expect((await client()("GET", "/push/settings")).status).toBe(401);
    expect((await client()("PUT", "/push/reminders", {})).status).toBe(401);
    expect((await client()("POST", "/push/subscribe", {})).status).toBe(401);
    expect((await client()("POST", "/push/unsubscribe", {})).status).toBe(401);
    expect((await client()("POST", "/push/test")).status).toBe(401);

    const call = await signUp("defaults@example.com");
    const res = await call("GET", "/push/settings");
    expect(res.status).toBe(200);
    expect(res.json.publicKey).toBeTypeOf("string");
    expect(res.json.reminders).toEqual([
      { mealType: "breakfast", time: "07:00", enabled: false },
      { mealType: "lunch", time: "12:00", enabled: false },
      { mealType: "dinner", time: "18:00", enabled: false },
    ]);
  });

  it("ย้ายเจ้าของเมื่อ subscribe endpoint เดิม, จำกัด 10 ต่อผู้ใช้, และ unsubscribe ลบเฉพาะของตัวเอง", async () => {
    const { signUp, db } = setup();
    const userA = await signUp("a@example.com");
    const userB = await signUp("b@example.com");

    const sharedEndpoint = "https://fcm.googleapis.com/fcm/send/shared-device";
    expect((await userA("POST", "/push/subscribe", makeSub(sharedEndpoint))).status).toBe(200);

    // A พยายาม unsubscribe ของ B ไม่ได้ แต่ตอนนี้ยังเป็นของ A -> ทดสอบย้ายเจ้าของไป B ก่อน
    expect((await userB("POST", "/push/subscribe", makeSub(sharedEndpoint))).status).toBe(200);
    const rowsAfterTransfer = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, sharedEndpoint));
    expect(rowsAfterTransfer).toHaveLength(1);
    const userBId = (await userB("GET", "/auth/me")).json.id;
    expect(rowsAfterTransfer[0].userId).toBe(userBId);

    // A ส่ง unsubscribe ของ sharedEndpoint ต้องไม่ลบของ B
    expect((await userA("POST", "/push/unsubscribe", { endpoint: sharedEndpoint })).status).toBe(200);
    expect(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, sharedEndpoint))).toHaveLength(1);

    // B ลบของตัวเองได้
    expect((await userB("POST", "/push/unsubscribe", { endpoint: sharedEndpoint })).status).toBe(200);
    expect(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, sharedEndpoint))).toHaveLength(0);

    // จำกัด 10 ต่อผู้ใช้: เพิ่ม 11 เครื่องต้องลบอันเก่าสุด (เครื่องแรก) ออก
    const nowSpy = vi.spyOn(Date, "now");
    for (let i = 1; i <= 11; i += 1) {
      nowSpy.mockReturnValue(1_000_000 + i * 100);
      expect((await userA("POST", "/push/subscribe", makeSub(`https://fcm.googleapis.com/fcm/send/dev-${i}`))).status).toBe(200);
    }
    const userAId = (await userA("GET", "/auth/me")).json.id;
    const subsA = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userAId));
    expect(subsA).toHaveLength(10);
    expect(subsA.some((s) => s.endpoint.endsWith("/dev-1"))).toBe(false);
    expect(subsA.some((s) => s.endpoint.endsWith("/dev-11"))).toBe(true);
  });

  it("PUT /push/reminders ตรวจ timeZone ด้วย Intl และ reset last_sent_day เฉพาะเมื่อเวลาหรือ enabled เปลี่ยน", async () => {
    const { signUp, db } = setup();
    const call = await signUp("tz@example.com");
    const me = (await call("GET", "/auth/me")).json;

    expect(
      (
        await call("PUT", "/push/reminders", {
          timeZone: "Mars/Phobos",
          reminders: [
            { mealType: "breakfast", time: "07:00", enabled: true },
            { mealType: "lunch", time: "12:00", enabled: false },
            { mealType: "dinner", time: "18:00", enabled: false },
          ],
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await call("PUT", "/push/reminders", {
          timeZone: "Asia/Bangkok",
          reminders: [
            { mealType: "breakfast", time: "07:00", enabled: true },
            { mealType: "lunch", time: "12:00", enabled: false },
            { mealType: "dinner", time: "18:00", enabled: false },
          ],
        })
      ).status,
    ).toBe(200);

    // จำลองว่าวันนี้ส่งมื้อเช้าและมื้อกลางวันแล้ว
    await db.update(mealReminders).set({ lastSentDay: "2026-12-19" }).where(eq(mealReminders.userId, me.id));

    // บันทึกซ้ำโดยแก้เฉพาะมื้อเช้า (เปลี่ยนเวลา) แต่กลางวันคงเดิม -> กลางวันต้องยังคง lastSentDay เดิม
    await call("PUT", "/push/reminders", {
      timeZone: "Asia/Bangkok",
      reminders: [
        { mealType: "breakfast", time: "07:30", enabled: true },
        { mealType: "lunch", time: "12:00", enabled: false },
        { mealType: "dinner", time: "18:00", enabled: false },
      ],
    });

    const rows = await db.select().from(mealReminders).where(eq(mealReminders.userId, me.id));
    const byType = new Map(rows.map((r) => [r.mealType, r]));
    expect(byType.get("breakfast")?.lastSentDay).toBeNull();
    expect(byType.get("lunch")?.lastSentDay).toBe("2026-12-19");

    // เปิดมื้อกลางวันใหม่ -> lastSentDay ต้องถูกรีเซ็ต
    await call("PUT", "/push/reminders", {
      timeZone: "Asia/Bangkok",
      reminders: [
        { mealType: "breakfast", time: "07:30", enabled: true },
        { mealType: "lunch", time: "12:00", enabled: true },
        { mealType: "dinner", time: "18:00", enabled: false },
      ],
    });
    const rows2 = await db.select().from(mealReminders).where(eq(mealReminders.userId, me.id));
    expect(rows2.find((r) => r.mealType === "lunch")?.lastSentDay).toBeNull();
  });

  it("POST /push/test จำกัดความถี่ 5 ครั้งต่อ 10 นาที และจัดการ 410 / error โดยไม่ log endpoint เต็ม", async () => {
    let failMode: "ok" | "gone" | "error" = "ok";
    const sentEndpoints: string[] = [];
    const customSender: PushSender = {
      async send(sub) {
        if (failMode === "gone") throw Object.assign(new Error("Gone"), { statusCode: 410 });
        if (failMode === "error") throw Object.assign(new Error("Upstream failed"), { statusCode: 503 });
        sentEndpoints.push(sub.endpoint);
      },
    };

    const { signUp, db } = setup({}, customSender);
    const call = await signUp("testpush@example.com");
    const secretPath = "secret-token-xyz";
    const sub1 = `https://fcm.googleapis.com/fcm/send/${secretPath}-1`;
    const sub2 = `https://updates.push.services.mozilla.com/wpush/v2/${secretPath}-2`;
    await call("POST", "/push/subscribe", makeSub(sub1));
    await call("POST", "/push/subscribe", makeSub(sub2));

    // ส่งได้ 2 เครื่อง
    const r1 = await call("POST", "/push/test");
    expect(r1.status).toBe(200);
    expect(r1.json).toEqual({ sent: 2, failed: 0 });
    expect(sentEndpoints).toEqual([sub1, sub2]);

    // error อื่น -> console.warn เฉพาะ status กับ hostname ห้ามมี path เต็ม
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    failMode = "error";
    const r2 = await call("POST", "/push/test");
    expect(r2.status).toBe(200);
    expect(r2.json).toEqual({ sent: 0, failed: 2 });
    const warnMsg = warnSpy.mock.calls.flat().join(" ");
    expect(warnMsg).toContain("503");
    expect(warnMsg).toContain("fcm.googleapis.com");
    expect(warnMsg).not.toContain(secretPath);

    // 410 -> ลบ subscription ออกจากฐานข้อมูล
    failMode = "gone";
    const r3 = await call("POST", "/push/test");
    expect(r3.status).toBe(200);
    expect(await db.select().from(pushSubscriptions)).toHaveLength(0);

    // ใช้ครบ 5 ครั้ง ครั้งที่ 6 ต้องติด 429
    failMode = "ok";
    expect((await call("POST", "/push/test")).status).toBe(200);
    expect((await call("POST", "/push/test")).status).toBe(200);
    expect((await call("POST", "/push/test")).status).toBe(429);
  });
});

describe("Scheduler runReminders", () => {
  it("ส่งเฉพาะในช่วง [time, time+10m), ไม่ส่งซ้ำ, ข้ามเมื่อบันทึกมื้อแล้ว, รองรับคนละ timezone และเที่ยงคืน h23", async () => {
    const { signUp, db, config, images, sender, sent } = setup();
    const bkkUser = await signUp("bkk@example.com");
    const nyUser = await signUp("ny@example.com");

    await bkkUser("POST", "/push/subscribe", makeSub("https://fcm.googleapis.com/fcm/send/bkk-1"));
    await nyUser("POST", "/push/subscribe", makeSub("https://fcm.googleapis.com/fcm/send/ny-1"));

    // BKK 07:00, NY 19:00
    await bkkUser("PUT", "/push/reminders", {
      timeZone: "Asia/Bangkok",
      reminders: [
        { mealType: "breakfast", time: "07:00", enabled: true },
        { mealType: "lunch", time: "12:00", enabled: true },
        { mealType: "dinner", time: "00:00", enabled: true },
      ],
    });
    await nyUser("PUT", "/push/reminders", {
      timeZone: "America/New_York",
      reminders: [
        { mealType: "breakfast", time: "07:00", enabled: true },
        { mealType: "lunch", time: "12:00", enabled: false },
        { mealType: "dinner", time: "19:00", enabled: true },
      ],
    });

    const deps = { db, config, images, pushSender: sender };

    // 2026-12-19 06:59 BKK = 2026-12-18 23:59:00Z (NY: 18:59) -> นอกช่วงทั้งคู่
    await runReminders(deps, sender, new Date("2026-12-18T23:59:00Z"));
    expect(sent).toHaveLength(0);

    // 2026-12-19 07:00 BKK = 2026-12-19T00:00:00Z (NY: 2026-12-18 19:00) -> ส่งทั้ง BKK (breakfast) และ NY (dinner)
    await runReminders(deps, sender, new Date("2026-12-19T00:00:00Z"));
    expect(sent).toHaveLength(2);
    expect(sent[0].payload).toMatchObject({ url: "/#/log", tag: "meal-breakfast" });
    expect(sent[1].payload).toMatchObject({ url: "/#/log", tag: "meal-dinner" });
    expect(JSON.stringify(sent)).not.toContain("ผู้ใช้ทดสอบ");

    // รอบถัดไปในหน้าต่าง 10 นาทีเดียวกัน (07:05 BKK) -> ต้องไม่ส่งซ้ำ
    await runReminders(deps, sender, new Date("2026-12-19T00:05:00Z"));
    expect(sent).toHaveLength(2);

    // นอกช่วง (07:10 BKK) และยังไม่ได้ส่ง lunch
    await runReminders(deps, sender, new Date("2026-12-19T00:10:00Z"));
    expect(sent).toHaveLength(2);

    // BKK บันทึกมื้อกลางวันของวันนี้แล้ว -> 12:00 BKK ต้องข้าม
    await bkkUser("POST", "/meals", {
      name: "ข้าวผัด",
      mealType: "lunch",
      date: "2026-12-19",
      imageId: null,
      ingredients: [{ name: "ข้าวผัด", amount: 1, refAmount: 1, unit: "serving", ref: { kcal: 500, carbG: 60, sugarG: 2, proteinG: 15, fatG: 18 }, source: "manual" }],
    });
    await runReminders(deps, sender, new Date("2026-12-19T05:00:00Z")); // 12:00 BKK
    expect(sent).toHaveLength(2);

    // เที่ยงคืน 00:00 BKK (2026-12-19T17:02:00Z = 2026-12-20 00:02 BKK) -> hourCycle h23 ต้องจับคู่ได้
    await runReminders(deps, sender, new Date("2026-12-19T17:02:00Z"));
    expect(sent).toHaveLength(3);
    expect(sent[2].payload.tag).toBe("meal-dinner");

    // วันถัดไป 07:09 BKK (2026-12-20T00:09:00Z) = 19:09 ของวันที่ 2026-12-19 ที่ NY -> ส่งทั้งคู่สำหรับวันใหม่ของแต่ละโซน
    await runReminders(deps, sender, new Date("2026-12-20T00:09:00Z"));
    expect(sent).toHaveLength(5);
    expect(sent[3].payload.tag).toBe("meal-breakfast");
    expect(sent[4].payload.tag).toBe("meal-dinner");
  });

  it("ไม่มี subscription ไม่ต้องส่ง และ 410 ระหว่าง runReminders ลบ subscription", async () => {
    const { signUp, db, config, images } = setup();
    const noSubUser = await signUp("nosub@example.com");
    const goneUser = await signUp("gone@example.com");

    await noSubUser("PUT", "/push/reminders", {
      timeZone: "Asia/Bangkok",
      reminders: [
        { mealType: "breakfast", time: "07:00", enabled: true },
        { mealType: "lunch", time: "12:00", enabled: false },
        { mealType: "dinner", time: "18:00", enabled: false },
      ],
    });
    await goneUser("PUT", "/push/reminders", {
      timeZone: "Asia/Bangkok",
      reminders: [
        { mealType: "breakfast", time: "07:00", enabled: true },
        { mealType: "lunch", time: "12:00", enabled: false },
        { mealType: "dinner", time: "18:00", enabled: false },
      ],
    });
    await goneUser("POST", "/push/subscribe", makeSub("https://fcm.googleapis.com/fcm/send/gone-sub"));

    const calls: string[] = [];
    const sender: PushSender = {
      async send(sub) {
        calls.push(sub.endpoint);
        throw Object.assign(new Error("Gone"), { statusCode: 410 });
      },
    };

    await runReminders({ db, config, images, pushSender: sender }, sender, new Date("2026-12-19T00:00:00Z"));
    expect(calls).toEqual(["https://fcm.googleapis.com/fcm/send/gone-sub"]);
    expect(await db.select().from(pushSubscriptions)).toHaveLength(0);

    // noSubUser ต้องไม่ถูกจอง lastSentDay
    const noSubMe = (await noSubUser("GET", "/auth/me")).json;
    const [row] = await db.select().from(mealReminders).where(eq(mealReminders.userId, noSubMe.id));
    expect(row?.lastSentDay).toBeNull();
  });
});

describe("Export และลบบัญชี", () => {
  it("export มี mealReminders และ pushSubscriptions เฉพาะ hostname กับ createdAt และลบบัญชีลบทุกแถวรวม rate limit", async () => {
    const { signUp, db } = setup();
    const owner = await signUp("owner@example.com");
    const other = await signUp("other@example.com");
    const ownerId = (await owner("GET", "/auth/me")).json.id;
    const otherId = (await other("GET", "/auth/me")).json.id;

    const secretSub = makeSub("https://fcm.googleapis.com/fcm/send/super-secret-endpoint");
    await owner("POST", "/push/subscribe", secretSub);
    await owner("PUT", "/push/reminders", {
      timeZone: "Asia/Bangkok",
      reminders: [
        { mealType: "breakfast", time: "07:15", enabled: true },
        { mealType: "lunch", time: "12:00", enabled: false },
        { mealType: "dinner", time: "18:00", enabled: false },
      ],
    });
    await owner("POST", "/push/test");

    await other("POST", "/push/subscribe", makeSub("https://web.push.apple.com/other-secret"));
    await other("PUT", "/push/reminders", {
      timeZone: "Asia/Bangkok",
      reminders: [
        { mealType: "breakfast", time: "08:00", enabled: true },
        { mealType: "lunch", time: "12:00", enabled: false },
        { mealType: "dinner", time: "18:00", enabled: false },
      ],
    });
    await other("POST", "/push/test");

    const exp = await owner("GET", "/account/export");
    expect(exp.status).toBe(200);
    expect(exp.json.mealReminders).toHaveLength(3);
    expect(exp.json.pushSubscriptions).toHaveLength(1);
    expect(Object.keys(exp.json.pushSubscriptions[0]).sort()).toEqual(["createdAt", "hostname"]);
    expect(exp.json.pushSubscriptions[0].hostname).toBe("fcm.googleapis.com");
    expect(exp.json.pushSubscriptions[0].createdAt).toBeTypeOf("number");
    const expText = JSON.stringify(exp.json);
    expect(expText).not.toContain("super-secret-endpoint");
    expect(expText).not.toContain(secretSub.keys.p256dh);
    expect(expText).not.toContain(secretSub.keys.auth);

    // ลบบัญชี owner
    const del = await owner("POST", "/account/delete", { currentPassword: "password123" });
    expect(del.status).toBe(200);

    expect(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, ownerId))).toHaveLength(0);
    expect(await db.select().from(mealReminders).where(eq(mealReminders.userId, ownerId))).toHaveLength(0);
    expect(await db.select().from(rateLimitHits).where(eq(rateLimitHits.key, `push:${ownerId}`))).toHaveLength(0);

    // ข้อมูลของ other ยังอยู่ครบ
    expect(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, otherId))).toHaveLength(1);
    expect(await db.select().from(mealReminders).where(eq(mealReminders.userId, otherId))).toHaveLength(3);
    expect(await db.select().from(rateLimitHits).where(eq(rateLimitHits.key, `push:${otherId}`))).toHaveLength(1);
  });
});

describe("ตัวตั้งเวลาสำหรับ Vercel", () => {
  it("POST /cron/reminders ต้องมีรหัสลับที่ถูก ไม่ต้องมี Origin และส่งแจ้งเตือนที่ถึงเวลาครั้งเดียว", async () => {
    const { api, signUp, sent } = setup();
    const cron = (auth?: string) => api.request("/cron/reminders", { method: "POST", headers: auth ? { Authorization: auth } : {} });
    expect((await cron("Bearer x")).status).toBe(401); // ยังไม่ได้สร้างรหัสลับ ต้องไม่เปิดให้ใครเรียก

    await ensureCronSecret(testDb);
    const [first] = await testDb.select().from(appSettings).where(eq(appSettings.key, CRON_SECRET_KEY));
    await ensureCronSecret(testDb);
    const [again] = await testDb.select().from(appSettings).where(eq(appSettings.key, CRON_SECRET_KEY));
    expect(again.value).toBe(first.value);
    expect((await cron()).status).toBe(401);
    expect((await cron("Bearer wrong")).status).toBe(401);

    const call = await signUp("cron@example.com");
    await call("POST", "/push/subscribe", makeSub());
    const now = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
    const off = { enabled: false, time: "12:00" };
    await call("PUT", "/push/reminders", {
      timeZone: "Asia/Bangkok",
      reminders: [{ mealType: "breakfast", ...off }, { mealType: "lunch", ...off }, { mealType: "dinner", enabled: true, time: now }],
    });
    // pg_cron อาจเรียกซ้อนกันได้
    const results = await Promise.all([1, 2, 3].map(() => cron(`Bearer ${first.value as string}`)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(sent).toHaveLength(1);
  });

  it("URL จาก Supabase: ตัดพารามิเตอร์เฉพาะทางที่ Postgres ไม่รู้จัก", () => {
    expect(cleanPostgresUrl("postgres://u.ref:p%40ss@h.example.com:6543/postgres?sslmode=require&supa=base-pooler.x&pgbouncer=true")).toBe(
      "postgres://u.ref:p%40ss@h.example.com:6543/postgres?sslmode=require",
    );
    expect(cleanPostgresUrl("postgresql://u:p@h.example.com:6543/postgres")).toBe("postgresql://u:p@h.example.com:6543/postgres?sslmode=require");
    expect(cleanPostgresUrl("postgres://u:p@127.0.0.1:5432/postgres")).toBe("postgres://u:p@127.0.0.1:5432/postgres");
  });

  it("ไม่ส่งคำสั่งซ้อนในสายเดียวกัน เพราะ pooler ทำให้บางคำสั่งค้าง", () => {
    // ยังไม่ต่อฐานข้อมูลจนกว่าจะมีคำสั่งแรก
    const { options } = openPostgres("postgres://u:p@127.0.0.1:1/none").$client;
    expect(options).toMatchObject({ prepare: false, max: 5, max_pipeline: 1 });
  });

  it("ค่าบน Vercel: ใช้โดเมน production เอง ส่วน preview เทียบกับ Host และเชื่อ IP จาก Vercel", () => {
    const base = { VERCEL: "1", VERCEL_PROJECT_PRODUCTION_URL: "jodcal.vercel.app" };
    expect(loadConfig({ ...base, VERCEL_ENV: "production" })).toMatchObject({ appOrigin: "https://jodcal.vercel.app", trustProxy: true, secureCookies: true });
    expect(loadConfig({ ...base, VERCEL_ENV: "preview" }).appOrigin).toBeNull();
    expect(loadConfig({ ...base, VERCEL_ENV: "production", APP_ORIGIN: "https://a.example/" }).appOrigin).toBe("https://a.example");
  });
});
