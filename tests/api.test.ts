import { mkdtempSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, localToday } from "../src/shared/dates";
import { createApi } from "../src/server/app";
import { loadConfig, type Config } from "../src/server/config";
import { openDb } from "../src/server/db/client";
import { FOOD_SEED } from "../src/server/db/foods-seed";

const ORIGIN = "http://localhost";
const today = localToday();
// JPEG ปลอมขนาดเล็ก: มีแค่ magic bytes ก็พอสำหรับการตรวจฝั่ง server
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]).toString("base64");

function setup(overrides: Partial<Config> = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "jodcal-"));
  const config = { ...loadConfig({}), dataDir, ...overrides };
  const api = createApi({ db: openDb(":memory:"), config });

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
      return { status: res.status, json, setCookie: set };
    };
  };

  const signUp = async (email: string) => {
    const call = client();
    const res = await call("POST", "/auth/register", { email, password: "password123", name: "ทดสอบ" });
    expect(res.status).toBe(201);
    return call;
  };

  return { client, signUp, dataDir };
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
