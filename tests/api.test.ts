import { eq } from "drizzle-orm";
import { existsSync, mkdtempSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, dateInZone, localToday } from "../src/shared/dates";
import { createApi } from "../src/server/app";
import { loadConfig, type Config } from "../src/server/config";
import { openDb, type Db } from "../src/server/db/client";
import { FOOD_SEED, seedSourceNote, USDA_FDC_IDS } from "../src/server/db/foods-seed";
import { aiScans, mealIngredients, meals, rateLimitHits } from "../src/server/db/schema";
import { createLimiter, securityHeaders } from "../src/server/http";

const ORIGIN = "http://localhost";
const today = localToday();
// JPEG ปลอมขนาดเล็ก: มีแค่ magic bytes ก็พอสำหรับการตรวจฝั่ง server
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]).toString("base64");

function setup(overrides: Partial<Config> = {}, db: Db = openDb(":memory:")) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "jodcal-"));
  const config = { ...loadConfig({}), dataDir, ...overrides };
  const api = createApi({ db, config });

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
      return { status: res.status, json, setCookie: set, headers: res.headers };
    };
  };

  const signUp = async (email: string) => {
    const call = client();
    const res = await call("POST", "/auth/register", { email, password: "password123", name: "ทดสอบ" });
    expect(res.status).toBe(201);
    return call;
  };

  return { client, signUp, dataDir, api, db, config };
}

const readyUser = async (signUp: ReturnType<typeof setup>["signUp"], email = "a@example.com") => {
  const call = await signUp(email);
  await call("PUT", "/profile", { name: "เอ", sex: "male", age: 30, heightCm: 175 });
  await call("PUT", "/weight-logs", { date: today, weightKg: 70 });
  return call;
};

const rice = (amount: number) => ({
  name: "ข้าวสวย",
  amount,
  refAmount: 100,
  // ค่าหลอกจากหน้าเว็บ server ต้องใช้ค่าจากฐานข้อมูลแทน
  ref: { kcal: 1, carbG: 1, sugarG: 1, proteinG: 1, fatG: 1 },
  source: "food-catalog",
  foodId: "seed-1",
});
const manual = { name: "แกงบ้าน", amount: 200, refAmount: 100, ref: { kcal: 80, carbG: 5, sugarG: 2, proteinG: 6, fatG: 4 }, source: "manual" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("บัญชีและ session", () => {
  it("ต้องล็อกอิน, กัน CSRF, และออกจากระบบแล้ว session ใช้ไม่ได้", async () => {
    const { client, signUp } = setup();
    expect((await client()("GET", "/auth/me")).status).toBe(401);

    const call = await signUp("a@example.com");
    expect((await call("GET", "/auth/me")).json.email).toBe("a@example.com");
    expect((await call("PUT", "/profile", {}, { Origin: "http://evil.example" })).status).toBe(403);
    expect((await call("PUT", "/profile", {}, { "Content-Type": "text/plain" })).status).toBe(415);

    expect((await client()("POST", "/auth/register", { email: "A@example.com", password: "password123", name: "x" })).status).toBe(409);
    expect((await client()("POST", "/auth/login", { email: "a@example.com", password: "wrong-password" })).status).toBe(401);
    expect((await client()("POST", "/auth/login", { email: "nobody@example.com", password: "wrong-password" })).status).toBe(401);
    expect((await client()("POST", "/auth/login", { email: "a@example.com", password: "password123" })).status).toBe(200);

    expect((await call("POST", "/auth/logout")).status).toBe(200);
    expect((await call("GET", "/auth/me")).status).toBe(401);
  });

  it("เปลี่ยนรหัสผ่าน: ต้องใช้รหัสเดิม และออกจากระบบเครื่องอื่น", async () => {
    const { client, signUp } = setup();
    const phone = await signUp("a@example.com");
    const laptop = client();
    await laptop("POST", "/auth/login", { email: "a@example.com", password: "password123" });

    const wrong = await phone("POST", "/auth/password", { currentPassword: "nope-nope", newPassword: "new-password-1" });
    expect(wrong.json.error.code).toBe("bad-current-password");
    expect((await phone("POST", "/auth/password", { currentPassword: "password123", newPassword: "short" })).status).toBe(400);

    expect((await phone("POST", "/auth/password", { currentPassword: "password123", newPassword: "new-password-1" })).status).toBe(200);
    expect((await phone("GET", "/auth/me")).status).toBe(200);
    expect((await laptop("GET", "/auth/me")).status).toBe(401);
    expect((await client()("POST", "/auth/login", { email: "a@example.com", password: "password123" })).status).toBe(401);
    expect((await client()("POST", "/auth/login", { email: "a@example.com", password: "new-password-1" })).status).toBe(200);
  });

  it("รหัสเชิญ: สมัครได้เฉพาะคนที่มีรหัส ไม่บอกว่าอีเมลไหนมีบัญชี และไม่กระทบการล็อกอิน", async () => {
    const { client } = setup({ signupCode: "family-2026" });
    const reg = (email: string, inviteCode?: string) =>
      client()("POST", "/auth/register", { email, password: "password123", name: "เอ", inviteCode });
    expect((await client()("GET", "/auth/config")).json).toEqual({ inviteRequired: true });

    expect((await reg("a@example.com")).json.error.code).toBe("bad-invite-code");
    expect((await reg("a@example.com", "family-2025")).status).toBe(403);
    expect((await reg("a@example.com", " family-2026 ")).status).toBe(201);
    // อีเมลที่มีบัญชีแล้ว: ไม่มีรหัสต้องได้คำตอบเดียวกับอีเมลใหม่
    expect((await reg("a@example.com", "wrong-code")).json.error.code).toBe("bad-invite-code");
    expect((await reg("a@example.com", "family-2026")).status).toBe(409);
    expect((await client()("POST", "/auth/login", { email: "a@example.com", password: "password123" })).status).toBe(200);

    expect((await setup().client()("GET", "/auth/config")).json).toEqual({ inviteRequired: false });
    expect(() => loadConfig({ SIGNUP_CODE: "short" })).toThrow("SIGNUP_CODE");
  });

  it("หลัง proxy: จำกัดการล็อกอินตาม IP ผู้ใช้ ไม่ใช่ IP ของ proxy", async () => {
    const { client } = setup({ trustProxy: true, loginLimit: { max: 2, windowMs: 60_000 } });
    const call = client();
    const attempt = (ip: string, n: number) =>
      call("POST", "/auth/login", { email: `user${n}@example.com`, password: "nope-nope" }, { "X-Forwarded-For": `203.0.113.9, ${ip}` });
    expect((await attempt("198.51.100.1", 1)).status).toBe(401);
    expect((await attempt("198.51.100.1", 2)).status).toBe(401);
    expect((await attempt("198.51.100.1", 3)).status).toBe(429);
    // ผู้ใช้อีกคนหลัง proxy เดียวกันยังล็อกอินได้ และค่าซ้ายสุดที่ผู้ใช้ปลอมมาไม่มีผล
    expect((await attempt("198.51.100.2", 4)).status).toBe(401);
  });

  it("จำกัดจำนวนครั้งที่ล็อกอิน", async () => {
    const { client } = setup({ loginLimit: { max: 2, windowMs: 60_000 } });
    const call = client();
    const attempt = () => call("POST", "/auth/login", { email: "x@example.com", password: "nope-nope" });
    expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
  });

  it("session มีอายุ 30 วัน และต่ออายุแบบ sliding เมื่อผ่านเกณฑ์", async () => {
    const defaultSetup = setup();
    const c1 = defaultSetup.client();
    const reg = await c1("POST", "/auth/register", { email: "ttl@example.com", password: "password123", name: "ที" });
    expect(reg.status).toBe(201);
    expect(reg.setCookie).toContain("Max-Age=2592000");

    const nowSpy = vi.spyOn(Date, "now");
    const shortSetup = setup({ sessionTtlMs: 1_000 });
    const c2 = shortSetup.client();
    nowSpy.mockReturnValue(1_000_000);
    await c2("POST", "/auth/register", { email: "slide@example.com", password: "password123", name: "ส" });

    // ผ่านไป 200ms (ยังไม่ถึงครึ่งของ 1,000ms): ยังไม่ต่ออายุ
    nowSpy.mockReturnValue(1_000_200);
    const early = await c2("GET", "/auth/me");
    expect(early.status).toBe(200);
    expect(early.setCookie).toBeNull();

    // ผ่านไป 700ms (เกิน 500ms): ต่ออายุ session และส่ง cookie ใหม่
    nowSpy.mockReturnValue(1_000_700);
    const refreshed = await c2("GET", "/auth/me");
    expect(refreshed.status).toBe(200);
    expect(refreshed.setCookie).toContain("Max-Age=1");

    // หลังอายุเดิม (1,001,000) แต่ยังไม่ถึงครึ่งอายุใหม่ (1,001,200): ยังใช้ต่อได้และยังไม่ต่ออายุซ้ำ
    nowSpy.mockReturnValue(1_001_100);
    const mid = await c2("GET", "/auth/me");
    expect(mid.status).toBe(200);
    expect(mid.setCookie).toBeNull();

    // เลยอายุที่ต่อแล้ว (1,001,700) ต้องหมดสิทธิ์
    nowSpy.mockReturnValue(1_001_800);
    expect((await c2("GET", "/auth/me")).status).toBe(401);
  });
});

describe("โปรไฟล์ น้ำหนัก และเป้าหมาย", () => {
  it("น้ำหนักปัจจุบันคือรายการล่าสุด และแก้โปรไฟล์ไม่สร้างรายการน้ำหนัก", async () => {
    const { signUp } = setup();
    const call = await signUp("a@example.com");
    expect((await call("PUT", "/weight-logs", { date: today, weightKg: 70 })).json.error.code).toBe("height-required");

    await call("PUT", "/profile", { name: "เอ", sex: "male", age: 30, heightCm: 175 });
    await call("PUT", "/weight-logs", { date: today, weightKg: 70 });
    const me = (await call("PUT", "/weight-logs", { date: today, weightKg: 71 })).json;
    expect(me).toMatchObject({ weightKg: 71, bmi: 23.2 });

    await call("PUT", "/profile", { name: "เอ ใหม่", sex: "male", age: 30, heightCm: 175 });
    const logs = (await call("GET", "/weight-logs")).json.logs;
    expect(logs).toHaveLength(1);

    expect((await call("PUT", "/weight-logs", { date: "2999-01-01", weightKg: 70 })).json.error.code).toBe("future-date");
    expect((await call("DELETE", `/weight-logs/${logs[0].id}`)).json.weightKg).toBeNull();
  });

  it("server คำนวณเป้าหมายเอง และบังคับข้อห้ามของโหมดลดน้ำหนัก", async () => {
    const { signUp } = setup();
    const call = await readyUser(signUp);
    const goal = { source: "suggested", mode: "maintain", activity: "moderate", targetWeightKg: null };
    const me = (await call("PUT", "/goals", goal)).json;
    expect(me.goal).toMatchObject({ kcal: 2638, carbG: 330, proteinG: 132, fatG: 88 });
    expect(me.goal.settings.snapshot).toEqual({ sex: "male", age: 30, weightKg: 70, heightCm: 175 });

    const blocked = await call("PUT", "/goals", { ...goal, mode: "lose", targetWeightKg: 50 });
    expect(blocked.json.error.code).toBe("target-bmi-too-low");
    const custom = { source: "custom", mode: "lose", activity: "low", targetWeightKg: 50, kcal: 1500 };
    expect((await call("PUT", "/goals", custom)).json.error.code).toBe("target-bmi-too-low");
    // กรอกเองแค่พลังงาน ระบบแบ่งสารอาหารตามโหมดลดน้ำหนัก (45 / 25 / 30)
    expect((await call("PUT", "/goals", { ...custom, targetWeightKg: 65 })).json.goal).toMatchObject({ kcal: 1500, carbG: 169, proteinG: 94, fatG: 50 });
  });
});

describe("อาหาร ออกกำลังกาย และสรุป", () => {
  it("คำนวณสารอาหารใหม่ที่ server และแก้มื้อได้เฉพาะเจ้าของ", async () => {
    const { signUp } = setup();
    const call = await readyUser(signUp);
    const other = await signUp("b@example.com");
    const meal = { name: "ข้าวแกง", mealType: "lunch", date: today, imageId: null, ingredients: [rice(150), manual] };

    const created = (await call("POST", "/meals", meal)).json;
    expect(created.ingredients[0]).toMatchObject({ refAmount: 100, ref: { kcal: 130 }, nutrients: { kcal: 195, carbG: 42.3 } });
    expect(created.totals.kcal).toBe(355);

    expect((await other("PUT", `/meals/${created.id}`, meal)).status).toBe(404);
    expect((await other("DELETE", `/meals/${created.id}`)).status).toBe(404);

    const edited = (await call("PUT", `/meals/${created.id}`, { ...meal, ingredients: [rice(100)] })).json;
    expect(edited.ingredients).toHaveLength(1);
    expect(edited.totals.kcal).toBe(130);

    const zero = { ...manual, ref: { kcal: 0, carbG: 0, sugarG: 0, proteinG: 0, fatG: 0 } };
    expect((await call("POST", "/meals", { ...meal, ingredients: [zero] })).json.error.code).toBe("zero-energy");
    expect((await call("POST", "/meals", { ...meal, ingredients: [{ ...rice(100), foodId: "nope" }] })).json.error.code).toBe("food-not-found");
    expect((await call("POST", "/meals", { ...meal, ingredients: [] })).status).toBe(400);

    expect((await call("GET", "/meals/history?q=" + encodeURIComponent("แกง"))).json.meals).toHaveLength(1);
    expect((await call("GET", "/meals/history?q=%25")).json.meals).toHaveLength(0);
    expect((await other("GET", `/meals?date=${today}`)).json.meals).toHaveLength(0);
  });

  it("รูปอาหารเก็บเป็นไฟล์ เปิดได้เฉพาะเจ้าของ และถูกลบพร้อมมื้อ", async () => {
    const { signUp } = setup();
    const call = await readyUser(signUp);
    const other = await signUp("b@example.com");
    const { imageId } = (await call("POST", "/images", { imageBase64: JPEG })).json;
    expect((await call("GET", `/images/${imageId}`)).status).toBe(200);
    expect((await other("GET", `/images/${imageId}`)).status).toBe(404);
    expect((await call("POST", "/images", { imageBase64: Buffer.alloc(200, 65).toString("base64") })).status).toBe(400);

    const meal = (await call("POST", "/meals", { name: "ข้าว", mealType: "dinner", date: today, imageId, ingredients: [rice(100)] })).json;
    await call("DELETE", `/meals/${meal.id}`);
    expect((await call("GET", `/images/${imageId}`)).status).toBe(404);
  });

  it("แก้ไขออกกำลังกาย: คิดพลังงานใหม่จากน้ำหนัก ณ ตอนบันทึก และแก้ได้เฉพาะเจ้าของ", async () => {
    const { signUp } = setup();
    const call = await readyUser(signUp);
    const other = await signUp("b@example.com");
    const ex = (await call("POST", "/exercises", { activity: "run", minutes: 30, date: today })).json;
    await call("PUT", "/weight-logs", { date: today, weightKg: 90 });

    const edited = (await call("PUT", `/exercises/${ex.id}`, { activity: "yoga", minutes: 60, date: today })).json;
    expect(edited).toMatchObject({ activity: "yoga", minutes: 60, weightKg: 70, kcal: 184 });
    expect((await other("PUT", `/exercises/${ex.id}`, { activity: "run", minutes: 10, date: today })).status).toBe(404);
  });

  it("สรุปรายวัน: เหลือ = เป้าหมาย − ที่กิน ไม่หักการออกกำลังกาย", async () => {
    const { signUp } = setup();
    const call = await readyUser(signUp);
    await call("PUT", "/goals", { source: "suggested", mode: "maintain", activity: "moderate", targetWeightKg: null });
    await call("POST", "/meals", { name: "ข้าว", mealType: "breakfast", date: today, imageId: null, ingredients: [rice(200)] });
    const ex = (await call("POST", "/exercises", { activity: "run", minutes: 30, date: today })).json;
    expect(ex).toMatchObject({ kcal: 305, weightKg: 70 });

    const day = (await call("GET", `/summary/daily?date=${today}`)).json;
    expect(day).toMatchObject({ totals: { kcal: 260 }, burnedKcal: 305, remainingKcal: 2378 });

    const week = (await call("GET", `/summary/weekly?date=${today}`)).json.days;
    expect(week).toHaveLength(7);
    expect(week[6]).toMatchObject({ date: today, kcal: 260, burnedKcal: 305 });
    expect(week[0]).toMatchObject({ kcal: 0, burnedKcal: 0 });
  });

  it("บันทึกด่วนด้วยพลังงานอย่างเดียว: สารอาหารอื่นเป็น null และผลรวมถูกทำเครื่องหมายว่าไม่ครบ", async () => {
    const { signUp } = setup();
    const call = await readyUser(signUp);
    const quick = {
      name: "ข้าวมันไก่",
      amount: 1,
      refAmount: 1,
      unit: "serving",
      ref: { kcal: 600, carbG: null, sugarG: null, proteinG: null, fatG: null },
      source: "manual",
    };
    const meal = (await call("POST", "/meals", { name: "ข้าวมันไก่", mealType: "lunch", date: today, imageId: null, ingredients: [quick] })).json;
    expect(meal.ingredients[0]).toMatchObject({ unit: "serving", nutrients: { kcal: 600, carbG: null } });
    expect(meal.totals).toMatchObject({ kcal: 600, carbG: 0, partial: true });

    // อาหารจากฐานข้อมูลคิดเป็นกรัมเสมอ แม้หน้าเว็บส่งหน่วยอื่นมา
    const full = (await call("POST", "/meals", { name: "ข้าว", mealType: "lunch", date: today, imageId: null, ingredients: [{ ...rice(100), unit: "serving" }] })).json;
    expect(full.ingredients[0].unit).toBe("g");
    expect(full.totals.partial).toBe(false);

    const day = (await call("GET", `/summary/daily?date=${today}`)).json;
    expect(day.totals).toMatchObject({ kcal: 730, carbG: 28.2, partial: true });
    expect((await call("GET", `/summary/weekly?date=${today}`)).json.days[6]).toMatchObject({ kcal: 730, carbG: 28.2 });

    const noEnergy = { ...quick, ref: { ...quick.ref, kcal: null } };
    expect((await call("POST", "/meals", { name: "x", mealType: "lunch", date: today, imageId: null, ingredients: [noEnergy] })).status).toBe(400);
  });

  it("กินบ่อย: เรียงตามจำนวนครั้ง และคืนครั้งล่าสุดของแต่ละชื่อ", async () => {
    const { signUp } = setup();
    const call = await readyUser(signUp);
    const log = (name: string, grams: number) =>
      call("POST", "/meals", { name, mealType: "lunch", date: today, imageId: null, ingredients: [rice(grams)] });
    await log("ข้าวเปล่า", 100);
    await log("ข้าวต้ม", 100);
    await log("ข้าวเปล่า", 200);
    const { frequent } = (await call("GET", "/meals/frequent")).json;
    expect(frequent.map((f: any) => [f.meal.name, f.count])).toEqual([["ข้าวเปล่า", 2], ["ข้าวต้ม", 1]]);
    expect(frequent[0].meal.ingredients[0].amount).toBe(200);
  });

  it("ฐานข้อมูลอาหารบอกหน่วยบริโภคเมื่อมี", async () => {
    const { signUp } = setup();
    const call = await signUp("a@example.com");
    const foods = (await call("GET", "/foods/search?q=" + encodeURIComponent("ไข่ต้ม"))).json.foods;
    expect(foods[0].serving).toEqual({ label: "ฟอง", grams: 50 });
    const chicken = (await call("GET", "/foods/search?q=" + encodeURIComponent("อกไก่"))).json.foods;
    expect(chicken[0].serving).toBeNull();
  });

  it("ค้นฐานข้อมูลอาหารด้วยชื่อหรือ alias แบบบางส่วนได้", async () => {
    const { signUp } = setup();
    const call = await signUp("a@example.com");
    const find = async (q: string) => (await call("GET", "/foods/search?q=" + encodeURIComponent(q))).json.foods.map((f: any) => f.name);
    expect(await find("ข้าว")).toContain("ข้าวสวย");
    expect(await find("Banana")).toEqual(["กล้วยหอม"]);
    expect(await find("ไข่ไก่")).toEqual(["ไข่ต้ม"]);
    expect(await find("ban")).toEqual(["กล้วยหอม"]);
    expect(await find("white")).toEqual(["ขนมปังขาว", "ข้าวสวย"]);
    expect(await find("%")).toEqual([]);
  });

  it("คงข้อมูลหน่วยบริโภคในมื้ออาหารและรายการกินบ่อย", async () => {
    const { signUp } = setup();
    const call = await readyUser(signUp);
    const created = (await call("POST", "/meals", { name: "ข้าวแกง", mealType: "lunch", date: today, imageId: null, ingredients: [rice(120), manual] })).json;
    expect(created.ingredients[0].serving).toEqual({ label: "ทัพพี", grams: 60 });
    expect(created.ingredients[1].serving).toBeNull();

    const fetched = (await call("GET", `/meals?date=${today}`)).json.meals;
    expect(fetched[0].ingredients[0].serving).toEqual({ label: "ทัพพี", grams: 60 });
    expect(fetched[0].ingredients[1].serving).toBeNull();

    const { frequent } = (await call("GET", "/meals/frequent")).json;
    expect(frequent[0].meal.ingredients[0].serving).toEqual({ label: "ทัพพี", grams: 60 });
  });

  it("กันรูปผูกซ้ำข้ามมื้อ และลบรูปกำพร้าที่เก่าเกิน 24 ชั่วโมงเมื่ออัปโหลดรูปใหม่", async () => {
    const { signUp, dataDir } = setup();
    const call = await readyUser(signUp);
    const userId = (await call("GET", "/auth/me")).json.id;

    const img1 = (await call("POST", "/images", { imageBase64: JPEG })).json.imageId;
    const meal1 = (await call("POST", "/meals", { name: "มื้อ 1", mealType: "lunch", date: today, imageId: img1, ingredients: [rice(100)] })).json;
    const dupPost = await call("POST", "/meals", { name: "มื้อ 2", mealType: "dinner", date: today, imageId: img1, ingredients: [rice(100)] });
    expect(dupPost.status).toBe(409);
    expect(dupPost.json.error.code).toBe("image-in-use");

    const meal2 = (await call("POST", "/meals", { name: "มื้อ 2", mealType: "dinner", date: today, imageId: null, ingredients: [rice(100)] })).json;
    const dupPut = await call("PUT", `/meals/${meal2.id}`, { name: "มื้อ 2", mealType: "dinner", date: today, imageId: img1, ingredients: [rice(100)] });
    expect(dupPut.status).toBe(409);
    expect(dupPut.json.error.code).toBe("image-in-use");

    // แก้มื้อเดิมที่ถือรูปนี้อยู่ต้องยังผ่าน
    expect((await call("PUT", `/meals/${meal1.id}`, { name: "มื้อ 1 แก้", mealType: "lunch", date: today, imageId: img1, ingredients: [rice(150)] })).status).toBe(200);

    // ทดสอบเก็บกวาดรูปกำพร้าเกิน 24 ชม.
    const orphanOld = (await call("POST", "/images", { imageBase64: JPEG })).json.imageId;
    const orphanFresh = (await call("POST", "/images", { imageBase64: JPEG })).json.imageId;
    const oldTime = new Date(Date.now() - 25 * 60 * 60_000);
    utimesSync(path.join(dataDir, "uploads", userId, `${orphanOld}.jpg`), oldTime, oldTime);
    utimesSync(path.join(dataDir, "uploads", userId, `${img1}.jpg`), oldTime, oldTime);

    await call("POST", "/images", { imageBase64: JPEG });
    expect((await call("GET", `/images/${orphanOld}`)).status).toBe(404);
    expect((await call("GET", `/images/${orphanFresh}`)).status).toBe(200);
    expect((await call("GET", `/images/${img1}`)).status).toBe(200);
  });

  it("ฐานข้อมูลอาหารมี 100 รายการ คงลำดับเดิม 28 รายการแรก และค้นหาเมนูไทยใหม่ได้", async () => {
    expect(FOOD_SEED).toHaveLength(100);
    expect(FOOD_SEED[0][0]).toBe("ข้าวสวย");
    expect(FOOD_SEED[27][0]).toBe("มันฝรั่งต้ม");
    // ป้ายแหล่งที่มาต้องไม่อ้าง USDA กับรายการที่ยังไม่ได้ตรวจ
    expect(new Set(USDA_FDC_IDS).size).toBe(28);
    expect(seedSourceNote(27)).toContain("170438");
    expect(seedSourceNote(28)).toContain("ยังไม่ได้ตรวจทาน");

    const names = new Set<string>();
    const aliases = new Set<string>();
    for (const [name, list, [kcal, carbG, sugarG, proteinG, fatG], serving] of FOOD_SEED) {
      const key = name.trim().toLowerCase();
      expect(names.has(key)).toBe(false);
      names.add(key);
      for (const a of list) {
        const ak = a.trim().toLowerCase();
        expect(aliases.has(ak)).toBe(false);
        aliases.add(ak);
      }
      expect(kcal).toBeGreaterThanOrEqual(0);
      expect(kcal).toBeLessThanOrEqual(900);
      expect(sugarG).toBeGreaterThanOrEqual(0);
      expect(sugarG).toBeLessThanOrEqual(carbG);
      expect(carbG).toBeLessThanOrEqual(100);
      expect(carbG + proteinG + fatG).toBeLessThanOrEqual(100);
      if (serving) expect(serving[1]).toBeGreaterThan(0);
    }

    const { signUp } = setup();
    const call = await signUp("a@example.com");
    const krapow = (await call("GET", "/foods/search?q=" + encodeURIComponent("กะเพรา"))).json.foods;
    expect(krapow.map((f: any) => f.name)).toContain("ข้าวกะเพราหมูสับ");
    expect(krapow.find((f: any) => f.name === "ข้าวกะเพราหมูสับ").serving).toEqual({ label: "จาน", grams: 320 });
    const thaiTea = (await call("GET", "/foods/search?q=" + encodeURIComponent("ชาไทย"))).json.foods;
    expect(thaiTea[0]).toMatchObject({ name: "ชาไทยเย็น", serving: { label: "แก้ว (350 มล.)", grams: 350 } });
  });

  it("อาหารของฉัน (Custom Foods): CRUD, ค้นหา, จำกัดสิทธิ์เฉพาะเจ้าของ, และตรวจ kcal > 0", async () => {
    const { signUp } = setup();
    const call = await readyUser(signUp);
    const other = await signUp("b@example.com");

    expect(
      (await call("POST", "/my-foods", { name: "น้ำเปล่า", unit: "serving", refAmount: 1, ref: { kcal: 0, carbG: 0, sugarG: 0, proteinG: 0, fatG: 0 } }))
        .status,
    ).toBe(400);

    const created = await call("POST", "/my-foods", {
      name: "อกไก่ปั่น",
      unit: "serving",
      refAmount: 1,
      ref: { kcal: 240, carbG: 8, sugarG: 2, proteinG: 42, fatG: 3 },
    });
    expect(created.status).toBe(201);
    const id = created.json.id;

    expect((await call("GET", "/my-foods")).json.foods).toHaveLength(1);
    expect((await call("GET", "/my-foods?q=" + encodeURIComponent("ไก่"))).json.foods).toHaveLength(1);
    expect((await call("GET", "/my-foods?q=%25")).json.foods).toHaveLength(0);

    expect((await other("GET", "/my-foods")).json.foods).toHaveLength(0);
    expect((await other("PUT", `/my-foods/${id}`, { name: "ขโมย", unit: "serving", refAmount: 1, ref: { kcal: 100, carbG: null, sugarG: null, proteinG: null, fatG: null } })).status).toBe(404);
    expect((await other("DELETE", `/my-foods/${id}`)).status).toBe(404);

    const updated = await call("PUT", `/my-foods/${id}`, {
      name: "อกไก่ปั่น สูตร 2",
      unit: "g",
      refAmount: 100,
      ref: { kcal: 120, carbG: 4, sugarG: 1, proteinG: 21, fatG: 1.5 },
    });
    expect(updated.status).toBe(200);
    expect(updated.json).toMatchObject({ name: "อกไก่ปั่น สูตร 2", unit: "g", refAmount: 100, ref: { kcal: 120 } });

    expect((await call("DELETE", `/my-foods/${id}`)).status).toBe(200);
    expect((await call("GET", "/my-foods")).json.foods).toHaveLength(0);
  });

  it("ออกกำลังกาย: รองรับชนิดกิจกรรมใหม่และกรอก kcal เองได้แม้ยังไม่บันทึกน้ำหนัก", async () => {
    const { signUp } = setup();
    const call = await signUp("a@example.com");

    const missingWeight = await call("POST", "/exercises", { activity: "swimming", minutes: 30, date: today });
    expect(missingWeight.status).toBe(400);
    expect(missingWeight.json.error.code).toBe("weight-required");

    const custom = await call("POST", "/exercises", { activity: "swimming", minutes: 30, date: today, kcal: 420 });
    expect(custom.status).toBe(201);
    expect(custom.json).toMatchObject({ activity: "swimming", minutes: 30, weightKg: null, kcal: 420, customKcal: true });

    const editedCustom = await call("PUT", `/exercises/${custom.json.id}`, { activity: "other", minutes: 45, date: today, kcal: 310 });
    expect(editedCustom.status).toBe(200);
    expect(editedCustom.json).toMatchObject({ activity: "other", minutes: 45, weightKg: null, kcal: 310, customKcal: true });

    expect((await call("PUT", `/exercises/${custom.json.id}`, { activity: "swimming", minutes: 30, date: today, kcal: null })).json.error.code).toBe(
      "weight-required",
    );

    await call("PUT", "/profile", { name: "เอ", sex: "male", age: 30, heightCm: 175 });
    await call("PUT", "/weight-logs", { date: today, weightKg: 70 });
    const switchedToMet = await call("PUT", `/exercises/${custom.json.id}`, { activity: "swimming", minutes: 30, date: today, kcal: null });
    expect(switchedToMet.status).toBe(200);
    // 7 * 3.5 * 70 / 200 * 30 = 257.25 -> 257
    expect(switchedToMet.json).toMatchObject({ activity: "swimming", minutes: 30, weightKg: 70, kcal: 257, customKcal: false });
  });

  it("POST /meals/copy: คัดลอกมื้อจากวันอื่นโดยไม่ผูกซ้ำรูปภาพและกรองตามมื้อได้", async () => {
    const { signUp } = setup();
    const call = await readyUser(signUp);
    const other = await signUp("b@example.com");
    const yesterday = addDays(today, -1);

    const img = (await call("POST", "/images", { imageBase64: JPEG })).json.imageId;
    await call("POST", "/meals", { name: "ข้าวเช้า", mealType: "breakfast", date: yesterday, imageId: img, ingredients: [rice(100)] });
    await call("POST", "/meals", { name: "แกงกลางวัน", mealType: "lunch", date: yesterday, imageId: null, ingredients: [manual] });

    expect((await other("POST", "/meals/copy", { fromDate: yesterday, toDate: today })).json.error.code).toBe("no-meals");
    expect((await call("POST", "/meals/copy", { fromDate: today, toDate: today })).json.error.code).toBe("same-date");
    expect((await call("POST", "/meals/copy", { fromDate: yesterday, toDate: "2999-01-01" })).json.error.code).toBe("future-date");

    const oneMeal = await call("POST", "/meals/copy", { fromDate: yesterday, toDate: today, mealType: "breakfast" });
    expect(oneMeal.status).toBe(201);
    expect(oneMeal.json.copied).toBe(1);
    expect(oneMeal.json.meals[0]).toMatchObject({ name: "ข้าวเช้า", mealType: "breakfast", date: today, imageId: null, totals: { kcal: 130 } });
    expect((await call("GET", `/images/${img}`)).status).toBe(200);

    const allMeals = await call("POST", "/meals/copy", { fromDate: yesterday, toDate: addDays(today, -2) });
    expect(allMeals.status).toBe(201);
    expect(allMeals.json.copied).toBe(2);
  });
});

describe("AI", () => {
  const ai = { baseUrl: "http://ai.test/v1", apiKey: "test-key", model: "test-model", timeoutMs: 1000 };
  const reply = (content: unknown, status = 200) =>
    new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status });

  it("คำตอบผิดรูปแบบ: ถามซ้ำหนึ่งครั้งโดยใช้โควตาครั้งเดียว", async () => {
    const { signUp } = setup({ ai, aiDailyLimit: 5 });
    const call = await signUp("a@example.com");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ok = { status: "ok", dishName: "ข้าว", ingredients: [{ name: "ข้าวสวย", amountG: 150, per100g: { kcal: 130, carbG: 28, sugarG: 0, proteinG: 3, fatG: 0 } }] };

    fetchMock.mockResolvedValueOnce(reply({ broken: true })).mockResolvedValueOnce(reply(ok));
    const res = (await call("POST", "/ai/analyze", { imageBase64: JPEG })).json;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.quotaRemaining).toBe(4);

    // ผิดรูปแบบทั้งสองครั้ง: แจ้งผู้ใช้และคืนโควตา
    fetchMock.mockResolvedValueOnce(reply({ broken: true })).mockResolvedValueOnce(reply({ broken: true }));
    expect((await call("POST", "/ai/analyze", { imageBase64: JPEG })).json.error.code).toBe("ai-bad-response");
    fetchMock.mockResolvedValueOnce(reply(ok));
    expect((await call("POST", "/ai/analyze", { imageBase64: JPEG })).json.quotaRemaining).toBe(3);
  });

  it("ไม่ได้ตั้งค่า AI ก็ตอบชัดเจน ส่วนอื่นใช้ได้ปกติ", async () => {
    const { signUp } = setup();
    const call = await signUp("a@example.com");
    expect((await call("GET", "/auth/me")).json.aiEnabled).toBe(false);
    expect((await call("POST", "/ai/analyze", { imageBase64: JPEG })).json.error.code).toBe("ai-not-configured");
  });

  it("ใช้ค่าจากฐานข้อมูลเมื่อชื่อตรง, คืนโควตาเมื่อ AI ล้มเหลว, และหยุดเมื่อครบโควตา", async () => {
    const { signUp } = setup({ ai, aiDailyLimit: 2 });
    const call = await signUp("a@example.com");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const ok = {
      status: "ok",
      dishName: "ข้าวมันไก่",
      ingredients: [
        { name: "ข้าวขาว", amountG: 180, per100g: { kcal: 800, carbG: 1, sugarG: 1, proteinG: 1, fatG: 1 } },
        { name: "ไก่ต้มติดหนัง", amountG: 90, per100g: { kcal: 190, carbG: 0, sugarG: null, proteinG: 25, fatG: 10 } },
      ],
    };

    // ล้มเหลว 3 แบบ ต้องไม่กินโควตา
    fetchMock.mockResolvedValueOnce(new Response("down", { status: 500 }));
    expect((await call("POST", "/ai/analyze", { imageBase64: JPEG })).json.error.code).toBe("ai-unavailable");
    fetchMock.mockResolvedValueOnce(reply({ ...ok, extra: "ผิดรูปแบบ" })).mockResolvedValueOnce(reply({ ...ok, extra: "ผิดรูปแบบ" }));
    expect((await call("POST", "/ai/analyze", { imageBase64: JPEG })).json.error.code).toBe("ai-bad-response");
    fetchMock.mockRejectedValueOnce(Object.assign(new Error("timeout"), { name: "TimeoutError" }));
    expect((await call("POST", "/ai/analyze", { imageBase64: JPEG })).json.error.code).toBe("ai-timeout");

    fetchMock.mockResolvedValueOnce(reply(ok));
    const res = (await call("POST", "/ai/analyze", { imageBase64: JPEG })).json;
    expect(res.quotaRemaining).toBe(1);
    expect(res.ingredients[0]).toMatchObject({ name: "ข้าวสวย", source: "food-catalog", foodId: "seed-1", ref: { kcal: 130 }, serving: { label: "ทัพพี", grams: 60 } });
    expect(res.ingredients[1]).toMatchObject({ source: "ai-estimate", ref: { kcal: 190, sugarG: null }, serving: null });

    // ชื่อที่มีในฐานข้อมูลไม่เรียก AI, ไม่ใช้โควตา, และใช้ปริมาณเริ่มต้นตามหน่วยบริโภคถ้ามี
    const before = fetchMock.mock.calls.length;
    const estCatalog = (await call("POST", "/ai/estimate", { name: "กล้วย" })).json.ingredient;
    expect(estCatalog).toMatchObject({ name: "กล้วยหอม", amount: 120, source: "food-catalog", foodId: "seed-9", serving: { label: "ผล", grams: 120 } });
    expect(fetchMock.mock.calls.length).toBe(before);

    fetchMock.mockResolvedValueOnce(reply({ status: "not-food", dishName: "", ingredients: [] }));
    expect((await call("POST", "/ai/analyze", { imageBase64: JPEG })).json.error.code).toBe("not-food");
    expect((await call("POST", "/ai/analyze", { imageBase64: JPEG })).json.error.code).toBe("ai-quota");
  });

  it("/ai/estimate ไม่จับคู่ partial alias กับฐานข้อมูล แต่ส่งต่อให้ AI", async () => {
    const { signUp } = setup({ ai, aiDailyLimit: 5 });
    const call = await signUp("a@example.com");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce(reply({ status: "ok", per100g: { kcal: 160, carbG: 1, sugarG: 1, proteinG: 13, fatG: 11 } }));

    const res = (await call("POST", "/ai/estimate", { name: "ไข่ไก่" })).json.ingredient;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ name: "ไข่ไก่", source: "ai-estimate", foodId: null, serving: null });
  });

  it("GET /ai/quota คืนโควตาคงเหลือและนับตามการใช้งานจริง", async () => {
    const noAi = await (await setup().signUp("noai@example.com"))("GET", "/ai/quota");
    expect(noAi.status).toBe(503);
    expect(noAi.json.error.code).toBe("ai-not-configured");

    const { signUp } = setup({ ai, aiDailyLimit: 3 });
    const call = await signUp("a@example.com");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect((await call("GET", "/ai/quota")).json).toEqual({ used: 0, limit: 3, remaining: 3 });

    // ค้นเจอในฐานข้อมูลไม่ลดโควตา
    expect((await call("POST", "/ai/estimate", { name: "กล้วย" })).json.quotaRemaining).toBeUndefined();
    expect((await call("GET", "/ai/quota")).json).toEqual({ used: 0, limit: 3, remaining: 3 });

    // AI ล้มเหลวคืนโควตา
    fetchMock.mockResolvedValueOnce(new Response("down", { status: 500 }));
    expect((await call("POST", "/ai/analyze", { imageBase64: JPEG })).status).toBe(502);
    expect((await call("GET", "/ai/quota")).json).toEqual({ used: 0, limit: 3, remaining: 3 });

    // วิเคราะห์รูปสำเร็จ ลดโควตา 1
    fetchMock.mockResolvedValueOnce(
      reply({ status: "ok", dishName: "ข้าว", ingredients: [{ name: "ข้าวสวย", amountG: 150, per100g: { kcal: 130, carbG: 28, sugarG: 0, proteinG: 3, fatG: 0 } }] }),
    );
    expect((await call("POST", "/ai/analyze", { imageBase64: JPEG })).json.quotaRemaining).toBe(2);
    expect((await call("GET", "/ai/quota")).json).toEqual({ used: 1, limit: 3, remaining: 2 });

    // ประมาณชื่อด้วย AI สำเร็จ ลดโควตา 1 และส่ง quotaRemaining กลับ
    fetchMock.mockResolvedValueOnce(reply({ status: "ok", per100g: { kcal: 160, carbG: 1, sugarG: 1, proteinG: 13, fatG: 11 } }));
    const est = await call("POST", "/ai/estimate", { name: "ไข่ไก่" });
    expect(est.status).toBe(200);
    expect(est.json.quotaRemaining).toBe(1);
    expect((await call("GET", "/ai/quota")).json).toEqual({ used: 2, limit: 3, remaining: 1 });
  });
});

describe("PDPA และ Production Hardening", () => {
  const ai = { baseUrl: "http://ai.test/v1", apiKey: "test-key", model: "test-model", timeoutMs: 1000 };
  const reply = (content: unknown, status = 200) =>
    new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status });

  it("GET /api/account/export คืนข้อมูลเจ้าของครบถ้วน ไม่มี passwordHash ไม่มีข้อมูลผู้อื่น และรองรับมื้อเกิน 500 รายการ", async () => {
    const { signUp, db, config } = setup();
    const call = await readyUser(signUp, "owner@example.com");
    const other = await readyUser(signUp, "other@example.com");

    await call("PUT", "/goals", { source: "suggested", mode: "maintain", activity: "moderate", targetWeightKg: null });
    await call("POST", "/meals", { name: "มื้อเจ้าของ", mealType: "lunch", date: today, imageId: null, ingredients: [rice(150)] });
    await call("POST", "/exercises", { activity: "run", minutes: 30, date: today });
    await call("POST", "/my-foods", { name: "เวย์เจ้าของ", unit: "serving", refAmount: 1, ref: { kcal: 120, carbG: 3, sugarG: 1, proteinG: 24, fatG: 1 } });

    await other("POST", "/meals", { name: "มื้อคนอื่น", mealType: "dinner", date: today, imageId: null, ingredients: [manual] });
    await other("POST", "/exercises", { activity: "walk", minutes: 20, date: today });
    await other("POST", "/my-foods", { name: "อาหารคนอื่น", unit: "serving", refAmount: 1, ref: { kcal: 200, carbG: 10, sugarG: 2, proteinG: 10, fatG: 10 } });

    const res = await call("GET", "/account/export");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="jodcal-export-${dateInZone(config.timeZone)}.json"`);

    const raw = JSON.stringify(res.json);
    expect(raw).not.toContain("passwordHash");
    expect(raw).not.toContain("other@example.com");
    expect(raw).not.toContain("มื้อคนอื่น");
    expect(raw).not.toContain("อาหารคนอื่น");

    expect(res.json.profile).toMatchObject({
      email: "owner@example.com",
      name: "เอ",
      sex: "male",
      age: 30,
      heightCm: 175,
    });
    expect(res.json.profile.goal).toMatchObject({ kcal: 2638 });
    expect(res.json.profile.createdAt).toBeTypeOf("number");
    expect(res.json.weightLogs).toHaveLength(1);
    expect(res.json.meals).toHaveLength(1);
    expect(res.json.meals[0].ingredients).toHaveLength(1);
    expect(res.json.exercises).toHaveLength(1);
    expect(res.json.userFoods).toHaveLength(1);

    // ทดสอบแบ่งชุดละไม่เกิน 500 id เมื่อมีมื้ออาหารมากกว่า 500 มื้อ
    const ownerId = res.json.profile.id as string;
    db.transaction((tx) => {
      for (let i = 0; i < 505; i++) {
        const mealId = `bulk-meal-${i}`;
        tx.insert(meals)
          .values({ id: mealId, userId: ownerId, name: `มื้อ-${i}`, mealType: "lunch", date: today, imageId: null, kcal: 100, createdAt: i })
          .run();
        tx.insert(mealIngredients)
          .values({
            id: `bulk-ing-${i}`,
            mealId,
            position: 0,
            name: "ข้าว",
            amount: 100,
            refAmount: 100,
            unit: "g",
            refKcal: 100,
            refCarbG: null,
            refSugarG: null,
            refProteinG: null,
            refFatG: null,
            kcal: 100,
            carbG: null,
            sugarG: null,
            proteinG: null,
            fatG: null,
            source: "manual",
            foodId: null,
          })
          .run();
      }
    });
    const bulkRes = await call("GET", "/account/export");
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.json.meals).toHaveLength(506);
  });

  it("POST /api/account/delete ต้องยืนยันรหัสผ่าน ลบข้อมูล ไฟล์รูป และ rate limit ของ AI โดยไม่กระทบผู้ใช้อื่น", async () => {
    const { client, signUp, dataDir, db } = setup({ ai, aiDailyLimit: 5 });
    const call = await readyUser(signUp, "victim@example.com");
    const other = await readyUser(signUp, "keep@example.com");

    const userId = (await call("GET", "/auth/me")).json.id as string;
    const otherId = (await other("GET", "/auth/me")).json.id as string;

    const img = (await call("POST", "/images", { imageBase64: JPEG })).json.imageId as string;
    const otherImg = (await other("POST", "/images", { imageBase64: JPEG })).json.imageId as string;
    await call("POST", "/meals", { name: "มื้อ", mealType: "lunch", date: today, imageId: img, ingredients: [rice(100)] });
    await other("POST", "/meals", { name: "มื้ออื่น", mealType: "lunch", date: today, imageId: otherImg, ingredients: [rice(100)] });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => reply({ status: "ok", per100g: { kcal: 160, carbG: 1, sugarG: 1, proteinG: 13, fatG: 11 } })),
    );
    expect((await call("POST", "/ai/estimate", { name: "ไข่ไก่" })).status).toBe(200);
    expect(db.select().from(rateLimitHits).where(eq(rateLimitHits.key, `ai:${userId}`)).all()).toHaveLength(1);

    expect((await client()("POST", "/account/delete", { currentPassword: "password123" })).status).toBe(401);

    const badPw = await call("POST", "/account/delete", { currentPassword: "wrong-password" });
    expect(badPw.status).toBe(400);
    expect(badPw.json.error.code).toBe("bad-current-password");
    expect(existsSync(path.join(dataDir, "uploads", userId))).toBe(true);

    const del = await call("POST", "/account/delete", { currentPassword: "password123" });
    expect(del.status).toBe(200);
    expect(del.json).toEqual({ ok: true });
    expect(del.setCookie).toContain("Max-Age=0");
    // ตรวจก่อนลองล็อกอินซ้ำ เพราะการล็อกอินจะเพิ่มแถวอีเมลใหม่
    expect(JSON.stringify(db.select().from(rateLimitHits).all())).not.toContain("victim@example.com");

    expect((await call("GET", "/auth/me")).status).toBe(401);
    expect((await client()("POST", "/auth/login", { email: "victim@example.com", password: "password123" })).status).toBe(401);
    expect(existsSync(path.join(dataDir, "uploads", userId))).toBe(false);
    expect(db.select().from(rateLimitHits).where(eq(rateLimitHits.key, `ai:${userId}`)).all()).toHaveLength(0);

    // ข้อมูลและรูปของผู้ใช้อื่นยังอยู่ครบ
    expect((await other("GET", "/auth/me")).status).toBe(200);
    expect((await other("GET", `/images/${otherImg}`)).status).toBe(200);
    expect(existsSync(path.join(dataDir, "uploads", otherId))).toBe(true);
  });

  it("Rate limiter เก็บใน SQLite: คงอยู่หลังสร้าง createApi ใหม่ แยก scope และไม่เพิ่มแถวเมื่อครบ max", async () => {
    const db = openDb(":memory:");
    const opts = { ai, trustProxy: true, loginLimit: { max: 2, windowMs: 60_000 }, aiBurstLimit: { max: 2, windowMs: 60_000 } };

    // จำลองการรันรอบแรก (แยก IP ระหว่างการล็อกอินกับการสมัคร)
    const s1 = setup(opts, db);
    const c1 = s1.client();
    expect((await c1("POST", "/auth/login", { email: "a@example.com", password: "wrong" }, { "X-Forwarded-For": "198.51.100.1" })).status).toBe(401);

    const userCall = s1.client();
    expect((await userCall("POST", "/auth/register", { email: "aiuser@example.com", password: "password123", name: "เอ" }, { "X-Forwarded-For": "198.51.100.2" })).status).toBe(201);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => reply({ status: "ok", per100g: { kcal: 160, carbG: 1, sugarG: 1, proteinG: 13, fatG: 11 } })),
    );
    expect((await userCall("POST", "/ai/estimate", { name: "ไข่ไก่" })).status).toBe(200);

    // จำลองการรีสตาร์ตเซิร์ฟเวอร์โดยสร้าง createApi ใหม่บน db เดิม
    const s2 = setup(opts, db);
    const c2 = s2.client();
    expect((await c2("POST", "/auth/login", { email: "a@example.com", password: "wrong" }, { "X-Forwarded-For": "198.51.100.1" })).status).toBe(401);
    expect((await c2("POST", "/auth/login", { email: "a@example.com", password: "wrong" }, { "X-Forwarded-For": "198.51.100.1" })).status).toBe(429);

    // ล็อกอินด้วยบัญชี aiuser บนเซิร์ฟเวอร์ใหม่แล้วลองใช้ AI ต่อ ต้องนับต่อจากเดิม
    const cAi = s2.client();
    expect((await cAi("POST", "/auth/login", { email: "aiuser@example.com", password: "password123" }, { "X-Forwarded-For": "198.51.100.2" })).status).toBe(200);
    expect((await cAi("POST", "/ai/estimate", { name: "ไข่ไก่" })).status).toBe(200);
    const burst = await cAi("POST", "/ai/estimate", { name: "ไข่ไก่" });
    expect(burst.status).toBe(429);
    expect(burst.json.error.code).toBe("ai-burst");

    // ทดสอบแยก scope, วันหมดอายุ และไม่เพิ่มแถวเมื่อครบ max
    const nowSpy = vi.spyOn(Date, "now");
    const limitDb = openDb(":memory:");
    const loginLim = createLimiter(limitDb, "login", { max: 2, windowMs: 1_000 });
    const aiLim = createLimiter(limitDb, "ai", { max: 2, windowMs: 5_000 });

    nowSpy.mockReturnValue(10_000);
    expect(loginLim("same")).toBe(true);
    expect(aiLim("same")).toBe(true);
    expect(loginLim("same")).toBe(true);
    expect(loginLim("same")).toBe(false);
    // เมื่อครบ max แล้วต้องไม่เพิ่มแถวเกิน 2 แถว
    expect(limitDb.select().from(rateLimitHits).where(eq(rateLimitHits.key, "login:same")).all()).toHaveLength(2);

    // เลย windowMs ของ login (1,000ms) แต่ยังไม่เลยของ ai (5,000ms): login ลบเฉพาะของ scope ตัวเอง ไม่ลบของ ai
    nowSpy.mockReturnValue(11_000);
    expect(loginLim("same")).toBe(true);
    expect(limitDb.select().from(rateLimitHits).where(eq(rateLimitHits.key, "ai:same")).all()).toHaveLength(1);
    expect(aiLim("same")).toBe(true);
    expect(aiLim("same")).toBe(false);
  });

  it("Security headers ติดไปกับทุก response รวมถึงหน้า static และ error response", async () => {
    const { api, client, signUp } = setup();
    const expectedCsp =
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
    const assertHeaders = (headers: Headers) => {
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("x-frame-options")).toBe("DENY");
      expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
      expect(headers.get("permissions-policy")).toBe("camera=(self), microphone=(), geolocation=()");
      expect(headers.get("content-security-policy")).toBe(expectedCsp);
    };

    const okRes = await client()("GET", "/health");
    expect(okRes.status).toBe(200);
    assertHeaders(okRes.headers);

    const unauth = await client()("GET", "/auth/me");
    expect(unauth.status).toBe(401);
    assertHeaders(unauth.headers);

    const user = await signUp("hdr@example.com");
    const csrfErr = await user("PUT", "/profile", {}, { Origin: "http://evil.example" });
    expect(csrfErr.status).toBe(403);
    assertHeaders(csrfErr.headers);

    const notFoundRes = await user("GET", "/no-such-route");
    expect(notFoundRes.status).toBe(404);
    assertHeaders(notFoundRes.headers);

    // ทดสอบร่วมกับ app หลัก (เหมือน index.ts รวม static/root และ error)
    const app = new Hono();
    app.use("*", securityHeaders);
    app.route("/api", api);
    app.get("/", (c) => c.html("<html></html>"));
    app.get("/boom", () => {
      throw new Error("boom");
    });

    const staticRes = await app.request("/");
    expect(staticRes.status).toBe(200);
    assertHeaders(staticRes.headers);

    const apiErrRes = await app.request("/api/auth/me");
    expect(apiErrRes.status).toBe(401);
    assertHeaders(apiErrRes.headers);

    vi.spyOn(console, "error").mockImplementation(() => {});
    const appErrRes = await app.request("/boom");
    expect(appErrRes.status).toBe(500);
    assertHeaders(appErrRes.headers);
  });
});

describe("สถิติการแก้ผลสแกน AI", () => {
  const ai = { baseUrl: "http://ai.test/v1", apiKey: "test-key", model: "test-model", timeoutMs: 1000 };
  const reply = (content: unknown, status = 200) =>
    new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status });

  it("สแกน → แก้ → บันทึก (POST และ PUT) อัปเดต ai_scans ถูกต้อง และไม่คืน scanId ในมื้อ", async () => {
    const { signUp, db } = setup({ ai, aiDailyLimit: 10 });
    const call = await readyUser(signUp, "scan@example.com");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // 1) POST /ai/analyze แล้วแก้ก่อนบันทึกผ่าน POST /meals
    fetchMock.mockResolvedValueOnce(
      reply({
        status: "ok",
        dishName: "ข้าวมันไก่",
        ingredients: [
          { name: "ข้าวสวย", amountG: 150, per100g: { kcal: 800, carbG: 1, sugarG: 1, proteinG: 1, fatG: 1 } }, // ตรงฐานข้อมูล seed-1 (130 kcal/100g -> 195 kcal)
          { name: "ไก่ต้ม", amountG: 100, per100g: { kcal: 190, carbG: 0, sugarG: null, proteinG: 25, fatG: 10 } }, // 190 kcal
          { name: "แตงกวา", amountG: 30, per100g: { kcal: 15, carbG: 3, sugarG: 1, proteinG: 1, fatG: 0 } }, // 4.5 kcal
        ],
      }),
    );

    const analyzed = await call("POST", "/ai/analyze", { imageBase64: JPEG });
    expect(analyzed.status).toBe(200);
    const scanId = analyzed.json.scanId as string;
    expect(scanId).toBeTypeOf("string");

    const beforeSave = db.select().from(aiScans).where(eq(aiScans.id, scanId)).get()!;
    expect(beforeSave).toMatchObject({
      model: "test-model",
      hadDishHint: false,
      aiDishName: "ข้าวมันไก่",
      aiKcal: 389.5, // 195 + 190 + 4.5
      savedAt: null,
      finalKcal: null,
    });
    expect(beforeSave.aiIngredients).toEqual([
      { name: "ข้าวสวย", amount: 150, kcal: 195 },
      { name: "ไก่ต้ม", amount: 100, kcal: 190 },
      { name: "แตงกวา", amount: 30, kcal: 4.5 },
    ]);

    // แก้ชื่อเมนู, คงข้าวสวย 150g, เพิ่มไก่ต้มเป็น 150g, ลบแตงกวา, เพิ่มน้ำจิ้ม
    const saved = await call("POST", "/meals", {
      name: "ข้าวมันไก่พิเศษ",
      mealType: "lunch",
      date: today,
      imageId: null,
      scanId,
      ingredients: [
        rice(150), // 195 kcal
        { name: "ไก่ต้ม", amount: 150, refAmount: 100, unit: "g", ref: { kcal: 190, carbG: 0, sugarG: null, proteinG: 25, fatG: 10 }, source: "ai-estimate", foodId: null }, // 285 kcal
        { name: "น้ำจิ้ม", amount: 20, refAmount: 100, unit: "g", ref: { kcal: 100, carbG: 10, sugarG: 5, proteinG: 2, fatG: 5 }, source: "manual", foodId: null }, // 20 kcal
      ],
    });
    expect(saved.status).toBe(201);
    expect("scanId" in saved.json).toBe(false);

    const afterSave = db.select().from(aiScans).where(eq(aiScans.id, scanId)).get()!;
    expect(afterSave.savedAt).toBeTypeOf("number");
    expect(afterSave).toMatchObject({
      finalKcal: 500, // 195 + 285 + 20
      dishChanged: true,
      kept: 1,
      amountChanged: 1,
      removedNames: ["แตงกวา"],
      addedNames: ["น้ำจิ้ม"],
    });

    // 2) สแกนอีกครั้งพร้อม dishName hint แล้วบันทึกผ่าน PUT /meals/:id โดยใช้ unit "serving"
    fetchMock.mockResolvedValueOnce(
      reply({
        status: "ok",
        dishName: "ต้มยำ",
        ingredients: [{ name: "กุ้งแม่น้ำ", amountG: 100, per100g: { kcal: 100, carbG: 0, sugarG: 0, proteinG: 20, fatG: 1 } }],
      }),
    );
    const analyzed2 = await call("POST", "/ai/analyze", { imageBase64: JPEG, dishName: "ต้มยำกุ้ง" });
    const scanId2 = analyzed2.json.scanId as string;
    const updated = await call("PUT", `/meals/${saved.json.id}`, {
      name: "ต้มยำกุ้ง",
      mealType: "lunch",
      date: today,
      imageId: null,
      scanId: scanId2,
      ingredients: [
        { name: "กุ้งแม่น้ำ", amount: 1, refAmount: 1, unit: "serving", ref: { kcal: 120, carbG: 0, sugarG: 0, proteinG: 20, fatG: 2 }, source: "ai-estimate", foodId: null },
      ],
    });
    expect(updated.status).toBe(200);
    expect("scanId" in updated.json).toBe(false);

    const row2 = db.select().from(aiScans).where(eq(aiScans.id, scanId2)).get()!;
    expect(row2).toMatchObject({
      hadDishHint: true,
      aiDishName: "ต้มยำกุ้ง",
      aiKcal: 100,
      finalKcal: 120,
      dishChanged: false,
      kept: 0,
      amountChanged: 1, // unit "serving" ถือว่า amountChanged
      removedNames: [],
      addedNames: [],
    });
  });

  it("scanId ของคนอื่น / ไม่มีจริง / ใช้ซ้ำ ไม่มีผลต่อ ai_scans และมื้อยังบันทึกได้", async () => {
    const { signUp, db } = setup({ ai, aiDailyLimit: 5 });
    const owner = await readyUser(signUp, "owner-scan@example.com");
    const intruder = await readyUser(signUp, "intruder@example.com");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () =>
        reply({
          status: "ok",
          dishName: "ข้าวสวย",
          ingredients: [{ name: "ข้าวสวย", amountG: 100, per100g: { kcal: 130, carbG: 28, sugarG: 0, proteinG: 3, fatG: 0 } }],
        }),
      ),
    );

    const ownerScanId = (await owner("POST", "/ai/analyze", { imageBase64: JPEG })).json.scanId as string;

    // 1) คนอื่นส่ง scanId ของ owner -> มื้อของ intruder บันทึกได้ แต่แถวของ owner ยังไม่ถูกอัปเดต
    const resOther = await intruder("POST", "/meals", {
      name: "ข้าวปลอม",
      mealType: "lunch",
      date: today,
      imageId: null,
      scanId: ownerScanId,
      ingredients: [manual],
    });
    expect(resOther.status).toBe(201);
    expect(db.select().from(aiScans).where(eq(aiScans.id, ownerScanId)).get()!.savedAt).toBeNull();

    // 2) scanId ไม่มีจริง -> มื้อยังบันทึกได้ปกติ
    const resMissing = await owner("POST", "/meals", {
      name: "มื้อปกติ",
      mealType: "dinner",
      date: today,
      imageId: null,
      scanId: "non-existent-scan-id",
      ingredients: [rice(100)],
    });
    expect(resMissing.status).toBe(201);

    // 3) owner บันทึกครั้งแรกสำเร็จ แล้วนำ scanId เดิมมาใช้ซ้ำ -> มื้อที่สองบันทึกได้ และผลเทียบครั้งแรกไม่ถูกทับ
    const first = await owner("POST", "/meals", {
      name: "ข้าวสวย",
      mealType: "lunch",
      date: today,
      imageId: null,
      scanId: ownerScanId,
      ingredients: [rice(100)],
    });
    expect(first.status).toBe(201);
    const snapshot = db.select().from(aiScans).where(eq(aiScans.id, ownerScanId)).get()!;
    expect(snapshot.finalKcal).toBe(130);

    const reused = await owner("POST", "/meals", {
      name: "เปลี่ยนเป็นแกง",
      mealType: "dinner",
      date: today,
      imageId: null,
      scanId: ownerScanId,
      ingredients: [manual],
    });
    expect(reused.status).toBe(201);
    const afterReuse = db.select().from(aiScans).where(eq(aiScans.id, ownerScanId)).get()!;
    expect(afterReuse).toEqual(snapshot);
  });

  it("export มี aiScans ของเจ้าของเท่านั้น และลบบัญชีแล้วแถว ai_scans หาย", async () => {
    const { signUp, db } = setup({ ai, aiDailyLimit: 5 });
    const owner = await readyUser(signUp, "exp-owner@example.com");
    const other = await readyUser(signUp, "exp-other@example.com");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () =>
        reply({
          status: "ok",
          dishName: "ไข่ต้ม",
          ingredients: [{ name: "ไข่ต้ม", amountG: 50, per100g: { kcal: 155, carbG: 1, sugarG: 1, proteinG: 13, fatG: 11 } }],
        }),
      ),
    );

    const ownerScanId = (await owner("POST", "/ai/analyze", { imageBase64: JPEG })).json.scanId as string;
    const otherScanId = (await other("POST", "/ai/analyze", { imageBase64: JPEG })).json.scanId as string;
    await owner("POST", "/meals", {
      name: "ไข่ต้ม",
      mealType: "breakfast",
      date: today,
      imageId: null,
      scanId: ownerScanId,
      ingredients: [{ name: "ไข่ต้ม", amount: 50, refAmount: 100, unit: "g", ref: { kcal: 155, carbG: 1, sugarG: 1, proteinG: 13, fatG: 11 }, source: "ai-estimate", foodId: null }],
    });

    const exp = await owner("GET", "/account/export");
    expect(exp.status).toBe(200);
    expect(exp.json.aiScans).toHaveLength(1);
    expect(exp.json.aiScans[0]).toMatchObject({
      id: ownerScanId,
      aiDishName: "ไข่ต้ม",
      finalKcal: 77.5,
      kept: 1,
    });
    expect(JSON.stringify(exp.json)).not.toContain(otherScanId);

    const del = await owner("POST", "/account/delete", { currentPassword: "password123" });
    expect(del.status).toBe(200);
    expect(db.select().from(aiScans).where(eq(aiScans.id, ownerScanId)).all()).toHaveLength(0);
    expect(db.select().from(aiScans).where(eq(aiScans.id, otherScanId)).all()).toHaveLength(1);
  });

  it("ถ้า insert ai_scans ล้มเหลวตอนวิเคราะห์รูป ให้ warn และคืน scanId: null โดยการสแกนยังสำเร็จ", async () => {
    const { signUp, db } = setup({ ai, aiDailyLimit: 5 });
    const call = await readyUser(signUp, "warn@example.com");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        reply({
          status: "ok",
          dishName: "ข้าว",
          ingredients: [{ name: "ข้าวสวย", amountG: 100, per100g: { kcal: 130, carbG: 28, sugarG: 0, proteinG: 3, fatG: 0 } }],
        }),
      ),
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(db, "insert").mockImplementationOnce(() => {
      throw new Error("simulated db insert failure");
    });

    const res = await call("POST", "/ai/analyze", { imageBase64: JPEG });
    expect(res.status).toBe(200);
    expect(res.json.scanId).toBeNull();
    expect(res.json.dishName).toBe("ข้าว");
    expect(warnSpy).toHaveBeenCalled();
  });
});
