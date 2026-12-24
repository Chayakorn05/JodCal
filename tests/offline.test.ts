import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createApi } from "../src/server/app";
import { loadConfig } from "../src/server/config";
import type { Db } from "../src/server/db/client";
import { LocalImageStore } from "../src/server/images";
import { localToday } from "../src/shared/dates";
import { closeDb, createTestDb, resetTestDb } from "./db-helper";

const today = localToday();
const ingredient = { name: "แกงบ้าน", amount: 200, refAmount: 100, ref: { kcal: 80, carbG: 5, sugarG: 2, proteinG: 6, fatG: 4 }, source: "manual" };
const meal = (id?: unknown, name = "แกงบ้าน") => ({ id, name, mealType: "lunch", date: today, ingredients: [ingredient] });

let db: Db;
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(() => resetTestDb(db));
afterAll(() => closeDb(db));

async function user(email: string) {
  const api = createApi({ db, config: loadConfig({}), images: new LocalImageStore(".") });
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
const saved = async (call: Awaited<ReturnType<typeof user>>) => (await call("GET", `/summary/daily?date=${today}`)).json.meals;

it("ส่งมื้อรหัสเดิมซ้ำ ทั้งต่อกันและพร้อมกัน ได้มื้อเดียว และไม่ทับของที่แก้ไปแล้ว", async () => {
  const call = await user("a@example.com");
  const id = randomUUID();
  const results = await Promise.all([1, 2, 3, 4].map(() => call("POST", "/meals", meal(id))));
  expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 201]);
  expect((await call("PUT", `/meals/${id}`, { ...meal(undefined, "แก้แล้ว") })).status).toBe(200);
  const again = await call("POST", "/meals", meal(id));
  expect(again.status).toBe(200);
  expect(again.json).toMatchObject({ id, name: "แก้แล้ว" });
  expect(await saved(call)).toHaveLength(1);
});

it("รหัสของคนอื่นใช้ไม่ได้ ไม่เห็นข้อมูลเขา และรหัสผิดรูปแบบได้ 400", async () => {
  const a = await user("a@example.com");
  const b = await user("b@example.com");
  const id = randomUUID();
  await a("POST", "/meals", meal(id, "ความลับของ A"));
  const stolen = await b("POST", "/meals", meal(id));
  expect(stolen.status).toBe(409);
  expect(JSON.stringify(stolen.json)).not.toContain("ความลับ");
  expect(await saved(b)).toHaveLength(0);
  for (const bad of ["1", "x".repeat(500), 5]) expect((await b("POST", "/meals", meal(bad))).status).toBe(400);
});

it("รายชื่ออาหารทั้งหมดสำหรับค้นหาตอนไม่มีเน็ต ต้องล็อกอินก่อน", async () => {
  const call = await user("a@example.com");
  expect((await call("GET", "/foods")).json.foods.length).toBe(227);
  await call("POST", "/auth/logout");
  expect((await call("GET", "/foods")).status).toBe(401);
});
