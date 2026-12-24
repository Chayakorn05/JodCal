import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApi } from "../src/server/app";
import { loadConfig } from "../src/server/config";
import type { Db } from "../src/server/db/client";
import { foods, rateLimitHits } from "../src/server/db/schema";
import { LocalImageStore } from "../src/server/images";
import { LIMITS } from "../src/shared/constants";
import { addDays, localToday } from "../src/shared/dates";
import { closeDb, createTestDb, resetTestDb } from "./db-helper";

// ข้อที่พบจากการตรวจทั้งระบบ 24 ธ.ค. 2026 (ดู docs/AUDIT.md) ทุกข้อล้มก่อนแก้
const today = localToday();
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]).toString("base64");
const manual = { name: "แกงบ้าน", amount: 200, refAmount: 100, ref: { kcal: 80, carbG: 5, sugarG: 2, proteinG: 6, fatG: 4 }, source: "manual" };
const meal = (over: object = {}) => ({ name: "แกงบ้าน", mealType: "lunch", date: today, ingredients: [manual], ...over });

let db: Db;
let dataDir: string;
beforeAll(async () => {
  db = await createTestDb();
  dataDir = mkdtempSync(path.join(tmpdir(), "jodcal-audit-"));
});
beforeEach(() => resetTestDb(db));
afterAll(async () => {
  await closeDb(db);
  rmSync(dataDir, { recursive: true, force: true });
});

async function user(email = "a@example.com") {
  const api = createApi({ db, config: { ...loadConfig({}), dataDir }, images: new LocalImageStore(dataDir) });
  let cookie = "";
  const call = async (method: string, url: string, body?: unknown) => {
    const res = await api.request(url, {
      method,
      headers: { Origin: "http://localhost", Host: "localhost", "Content-Type": "application/json", Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return { status: res.status, json: (await res.json()) as any };
  };
  expect((await call("POST", "/auth/register", { email, password: "password123", name: "ทดสอบ" })).status).toBe(201);
  return call;
}

describe("ค่าที่ผิดปกติต้องได้ 4xx ไม่ใช่ 500", () => {
  it("อักขระ NUL ในชื่อ คำค้น และ id", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const call = await user();
    const results = await Promise.all([
      call("POST", "/meals", meal({ name: "ก\u0000ข" })),
      call("PUT", "/profile", { name: "ก\u0000", sex: "male", age: 30, heightCm: 170 }),
      call("POST", "/my-foods", { name: "ก\u0000", unit: "g", refAmount: 100, ref: manual.ref }),
      call("GET", "/foods/search?q=%00"),
      call("GET", "/meals/history?q=%00"),
      call("GET", "/my-foods?q=%00"),
      call("DELETE", "/meals/a%00b"),
      call("PUT", "/exercises/a%00b", { activity: "run", minutes: 10, date: today, kcal: 100 }),
      call("POST", "/meals", meal({ scanId: "a\u0000" })),
    ]);
    expect(results.map((r) => r.status).filter((s) => s >= 500)).toEqual([]);
  });

  it("เลขหน้าของประวัติที่ใหญ่เกินจริง", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const call = await user();
    for (const page of ["Infinity", "1e300", "99999999999999999999", "-5", "abc"])
      expect((await call("GET", `/meals/history?page=${page}`)).status, page).toBe(200);
  });

  it("พลังงานรวมของมื้อสูงเกินจริง เช่น ใส่ 500 จานแทน 500 กรัม", async () => {
    const call = await user();
    const r = await call("POST", "/meals", meal({ ingredients: [{ ...manual, amount: 5000, refAmount: 0.1, ref: { ...manual.ref, kcal: 20000 } }] }));
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe("too-much-energy");
  });
});

describe("กันพื้นที่ฟรีเต็มจากบัญชีเดียว", () => {
  it("จำกัดจำนวนมื้อต่อวัน ทั้งบันทึกตรงและคัดลอกไปมา", async () => {
    const call = await user();
    const yesterday = addDays(today, -1);
    for (let i = 0; i < 5; i++) await call("POST", "/meals", meal());
    let last = 201;
    // คัดลอกสลับสองวันทำให้จำนวนมื้อเพิ่มเป็นทวีคูณ
    for (let i = 0; i < 8 && last === 201; i++)
      last = (await call("POST", "/meals/copy", i % 2 ? { fromDate: yesterday, toDate: today } : { fromDate: today, toDate: yesterday })).status;
    expect(last).toBe(400);
    for (const d of [today, yesterday]) expect((await call("GET", `/meals?date=${d}`)).json.meals.length).toBeLessThanOrEqual(LIMITS.maxMealsPerDay);
    const room = LIMITS.maxMealsPerDay - (await call("GET", `/meals?date=${today}`)).json.meals.length;
    for (let i = 0; i < room; i++) expect((await call("POST", "/meals", meal())).status).toBe(201);
    expect((await call("POST", "/meals", meal())).json.error.code).toBe("too-many-meals");
  });

  it("จำกัดจำนวนรูปที่อัปโหลดต่อวัน และลบบัญชีแล้วไม่เหลือร่องรอย", async () => {
    const call = await user();
    let status = 201;
    let n = 0;
    while (status === 201 && n <= 200) {
      status = (await call("POST", "/images", { imageBase64: JPEG })).status;
      n++;
    }
    expect(status).toBe(429);
    expect((await call("POST", "/account/delete", { currentPassword: "password123" })).status).toBe(200);
    const left = await db.select().from(rateLimitHits);
    expect(left.filter((r) => r.key.startsWith("image:"))).toEqual([]);
  });
});

describe("แก้มื้อเก่าหลังค่าอาหารในฐานข้อมูลเปลี่ยน", () => {
  it("แก้แค่ชื่อหรือมื้อ พลังงานต้องเท่าเดิม ส่วนที่เพิ่มใหม่ใช้ค่าปัจจุบัน", async () => {
    const call = await user();
    const [original] = await db.select().from(foods).where(eq(foods.id, "seed-1"));
    const rice = { name: "ข้าวสวย", amount: 200, refAmount: 100, ref: { kcal: 1, carbG: 1, sugarG: 1, proteinG: 1, fatG: 1 }, source: "food-catalog", foodId: "seed-1" };
    const saved = (await call("POST", "/meals", meal({ ingredients: [rice] }))).json;
    expect(saved.totals.kcal).toBeCloseTo(original.kcal * 2, 1);
    try {
      await db.update(foods).set({ kcal: original.kcal + 50 }).where(eq(foods.id, "seed-1"));
      const same = saved.ingredients.map(({ nutrients: _n, serving: _s, ...i }: any) => i);
      const renamed = (await call("PUT", `/meals/${saved.id}`, meal({ name: "ข้าวเปล่า", mealType: "dinner", ingredients: same }))).json;
      expect(renamed.totals.kcal).toBeCloseTo(saved.totals.kcal, 1);
      // เปลี่ยนปริมาณ: ยังคิดจากค่าอ้างอิงเดิมที่หน้าเว็บแสดงอยู่
      const half = (await call("PUT", `/meals/${saved.id}`, meal({ ingredients: [{ ...same[0], amount: 100 }] }))).json;
      expect(half.totals.kcal).toBeCloseTo(original.kcal, 1);
      // ค่าที่หน้าเว็บแต่งเองต้องไม่ถูกใช้
      const forged = (await call("PUT", `/meals/${saved.id}`, meal({ ingredients: [{ ...rice, amount: 100 }] }))).json;
      expect(forged.totals.kcal).toBeCloseTo(original.kcal + 50, 1);
    } finally {
      await db.update(foods).set({ kcal: original.kcal }).where(eq(foods.id, "seed-1"));
    }
  });
});

describe("สิทธิ์เข้าถึง", () => {
  it("ทุก route ต้องล็อกอิน ยกเว้นรายการที่ตั้งใจเปิด", async () => {
    const api = createApi({ db, config: { ...loadConfig({}), dataDir }, images: new LocalImageStore(dataDir) });
    const open = new Set(["GET /health", "GET /auth/config", "POST /auth/register", "POST /auth/login"]);
    const routes = [...new Set(api.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`))];
    expect(routes.length).toBeGreaterThan(35);
    for (const route of routes.filter((r) => !open.has(r))) {
      const [method, url] = route.split(" ");
      const res = await api.request(url.replace(/:\w+/g, "x"), {
        method,
        headers: { Origin: "http://localhost", Host: "localhost", "Content-Type": "application/json" },
        body: method === "GET" ? undefined : "{}",
      });
      expect(res.status, route).toBe(401);
    }
  });

  it("ใช้ id ของคนอื่นได้ 404 และข้อมูลเจ้าของไม่เปลี่ยน", async () => {
    const owner = await user("owner@example.com");
    const other = await user("other@example.com");
    await owner("PUT", "/profile", { name: "เจ้าของ", sex: "male", age: 30, heightCm: 170 });
    await owner("PUT", "/weight-logs", { date: today, weightKg: 70 });
    const { imageId } = (await owner("POST", "/images", { imageBase64: JPEG })).json;
    const mealId = (await owner("POST", "/meals", meal({ imageId }))).json.id;
    const exercise = { activity: "run", minutes: 10, date: today, kcal: 100 };
    const exerciseId = (await owner("POST", "/exercises", exercise)).json.id;
    const food = { name: "ของเจ้าของ", unit: "g", refAmount: 100, ref: manual.ref };
    const foodId = (await owner("POST", "/my-foods", food)).json.id;
    const logId = (await owner("GET", "/weight-logs")).json.logs[0].id;
    const snapshot = async () =>
      JSON.stringify([
        (await owner("GET", `/summary/daily?date=${today}`)).json,
        (await owner("GET", "/my-foods")).json,
        (await owner("GET", "/weight-logs")).json,
      ]);
    const before = await snapshot();
    const attempts: [string, string, unknown?][] = [
      ["PUT", `/meals/${mealId}`, meal({ name: "โดนแก้" })],
      ["DELETE", `/meals/${mealId}`],
      ["GET", `/images/${imageId}`],
      ["PUT", `/exercises/${exerciseId}`, exercise],
      ["DELETE", `/exercises/${exerciseId}`],
      ["PUT", `/my-foods/${foodId}`, food],
      ["DELETE", `/my-foods/${foodId}`],
      ["DELETE", `/weight-logs/${logId}`],
    ];
    for (const [method, url, body] of attempts) expect((await other(method, url, body)).status, `${method} ${url}`).toBe(404);
    expect((await other("POST", "/meals", meal({ imageId }))).json.error.code).toBe("image-not-found");
    expect(await snapshot()).toBe(before);
  });
});
