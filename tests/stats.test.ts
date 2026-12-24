import { afterAll, beforeAll, expect, it } from "vitest";
import { createApi } from "../src/server/app";
import { loadConfig } from "../src/server/config";
import type { Db } from "../src/server/db/client";
import { exercises, mealIngredients, meals, users } from "../src/server/db/schema";
import { LocalImageStore } from "../src/server/images";
import { addDays, localToday } from "../src/shared/dates";
import type { RangeSummary } from "../src/shared/schemas";
import { rangeStats, weeklyAverages, weeklyWeightChange, weightTrend } from "../src/shared/stats";
import { closeDb, createTestDb, resetTestDb } from "./db-helper";

const today = localToday();
let db: Db;
beforeAll(async () => {
  db = await createTestDb();
  await resetTestDb(db);
});
afterAll(() => closeDb(db));

/** ตัวเลขสุ่มแบบกำหนด seed เพื่อให้เทสต์ได้ผลเดิมทุกครั้ง */
function random(seed: number) {
  return () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
}

it("สรุป 7/30/90 วันตรงกับที่คำนวณแยกจากข้อมูลจำลอง 1 ปี", async () => {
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
  await call("POST", "/auth/register", { email: "year@example.com", password: "password123", name: "ปี" });
  const [{ id: userId }] = await db.select({ id: users.id }).from(users);

  // 365 วัน: ราวหนึ่งในสี่ไม่ได้บันทึก แต่ละวันมี 1–4 มื้อ และออกกำลังกายบางวัน
  const rand = random(42);
  const truth = new Map<string, { kcal: number; protein: number; burned: number }>();
  const mealRows: (typeof meals.$inferInsert)[] = [];
  const ingredientRows: (typeof mealIngredients.$inferInsert)[] = [];
  const exerciseRows: (typeof exercises.$inferInsert)[] = [];
  for (let i = 0; i < 365; i++) {
    const date = addDays(today, -i);
    const day = { kcal: 0, protein: 0, burned: 0 };
    if (rand() > 0.25)
      for (let m = 0; m < 1 + Math.floor(rand() * 4); m++) {
        const id = `m-${i}-${m}`;
        const kcal = 200 + Math.floor(rand() * 700);
        const protein = Math.floor(rand() * 40);
        day.kcal += kcal;
        day.protein += protein;
        mealRows.push({ id, userId, name: "มื้อ", mealType: "lunch", date, kcal, createdAt: i * 10 + m });
        ingredientRows.push({
          id: `i-${i}-${m}`, mealId: id, position: 0, name: "ของ", amount: 1, refAmount: 1, unit: "serving", source: "manual",
          refKcal: kcal, refCarbG: 0, refSugarG: 0, refProteinG: protein, refFatG: 0, kcal, carbG: 0, sugarG: 0, proteinG: protein, fatG: 0,
        });
      }
    if (rand() > 0.6) {
      day.burned = 100 + Math.floor(rand() * 300);
      exerciseRows.push({ id: `e-${i}`, userId, activity: "run", minutes: 30, date, kcal: day.burned, met: 8.3, weightKg: 70, createdAt: i } as typeof exercises.$inferInsert);
    }
    truth.set(date, day);
  }
  for (let i = 0; i < mealRows.length; i += 300) await db.insert(meals).values(mealRows.slice(i, i + 300));
  for (let i = 0; i < ingredientRows.length; i += 300) await db.insert(mealIngredients).values(ingredientRows.slice(i, i + 300));
  await db.insert(exercises).values(exerciseRows);

  const goal = 1500;
  for (const days of [7, 30, 90])
    for (const end of [today, addDays(today, -45)]) {
      const { json } = (await call("GET", `/summary/range?date=${end}&days=${days}`)) as { json: RangeSummary };
      const parts: [RangeSummary["days"], string][] = [[json.days, end], [json.previous, addDays(end, -days)]];
      for (const [got, last] of parts) {
        expect(got).toHaveLength(days);
        expect(got[days - 1].date).toBe(last);
        let kcal = 0, protein = 0, burned = 0, logged = 0, near = 0;
        for (let i = 0; i < days; i++) {
          const t = truth.get(addDays(last, -i))!;
          burned += t.burned;
          if (t.kcal === 0) continue;
          logged++;
          kcal += t.kcal;
          protein += t.protein;
          if (t.kcal >= 1350 && t.kcal <= 1650) near++;
        }
        const s = rangeStats(got, goal);
        expect(s.loggedDays).toBe(logged);
        expect(s.kcal).toBeCloseTo(kcal / logged, 6);
        expect(s.proteinG).toBeCloseTo(protein / logged, 6);
        expect(s.burnedKcal).toBe(burned);
        expect(s.onTargetDays).toBe(near);
      }
    }
  for (const bad of ["8", "0", "abc", ""]) expect((await call("GET", `/summary/range?date=${today}&days=${bad}`)).status).toBe(400);
});

it("รายสัปดาห์: นับถอยจากวันสุดท้าย และเฉลี่ยเฉพาะวันที่บันทึก", () => {
  const days = Array.from({ length: 90 }, (_, i) => ({ date: addDays("2026-01-01", i), kcal: i % 2 ? 2000 : 0, carbG: 0, proteinG: 0, fatG: 0, burnedKcal: 0 }));
  const weeks = weeklyAverages(days);
  expect(weeks).toHaveLength(13);
  expect(weeks[12]).toMatchObject({ from: days[83].date, to: days[89].date, kcal: 2000 });
  expect(weeks[0]).toMatchObject({ from: days[0].date, to: days[5].date });
});

it("แนวโน้มน้ำหนัก: ลดความแกว่ง และบอกอัตราต่อสัปดาห์ได้ใกล้ค่าจริง", () => {
  // ลดจริงสัปดาห์ละ 0.5 กก. แต่แกว่งวันละ ±1 กก.
  const rand = random(7);
  const logs = Array.from({ length: 60 }, (_, i) => ({ date: addDays("2026-01-01", i), weightKg: 80 - (i * 0.5) / 7 + (rand() * 2 - 1) }));
  const trend = weightTrend(logs);
  const swing = (v: number[]) => Math.max(...v.slice(1).map((x, i) => Math.abs(x - v[i])));
  expect(trend.map((t) => t.date)).toEqual(logs.map((l) => l.date));
  expect(swing(trend.map((t) => t.value))).toBeLessThan(swing(logs.map((l) => l.weightKg)) / 4);
  const change = weeklyWeightChange(logs)!;
  expect(change).toBeGreaterThan(-0.8);
  expect(change).toBeLessThan(-0.2);
  // เส้นตรงไม่มีความแกว่งต้องได้ค่าเป๊ะ
  expect(weeklyWeightChange(logs.map((l, i) => ({ ...l, weightKg: 80 - (i * 0.7) / 7 })))).toBeCloseTo(-0.7, 2);
  // เว้นไปนานแล้วกลับมาชั่ง ต้องเข้าใกล้ค่าใหม่ ไม่ค้างที่ค่าเก่า
  expect(weightTrend([{ date: "2026-01-01", weightKg: 80 }, { date: "2026-04-01", weightKg: 70 }])[1].value).toBeCloseTo(70, 1);
  expect(weeklyWeightChange(logs.slice(0, 3))).toBeNull();
  expect(weightTrend([])).toEqual([]);
});
