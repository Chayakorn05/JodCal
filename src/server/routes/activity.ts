import { and, asc, between, eq, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { exerciseKcal, round, sumNutrients } from "../../shared/calc";
import { EXERCISES } from "../../shared/constants";
import { addDays } from "../../shared/dates";
import { exerciseSchema, type DailySummary, type ExerciseDto, type RangeSummary, type WeeklyDay } from "../../shared/schemas";
import { RANGES } from "../../shared/stats";
import type { Db } from "../db/client";
import { exercises, mealIngredients, meals } from "../db/schema";
import { assertLoggableDate, dateQuery, HttpError, notFound, parseBody, type AppEnv, type Deps } from "../http";
import { latestWeight } from "./auth";
import { loadMeals } from "./meals";

const exerciseDto = (r: typeof exercises.$inferSelect): ExerciseDto => ({
  id: r.id,
  activity: r.activity,
  minutes: r.minutes,
  weightKg: r.weightKg,
  kcal: r.kcal,
  customKcal: r.customKcal,
  date: r.date,
});

async function exercisesOn(db: Db, userId: string, date: string): Promise<ExerciseDto[]> {
  const rows = await db
    .select()
    .from(exercises)
    .where(and(eq(exercises.userId, userId), eq(exercises.date, date)))
    .orderBy(asc(exercises.createdAt), asc(exercises.id));
  return rows.map(exerciseDto);
}

export function registerActivityRoutes(api: Hono<AppEnv>, { db }: Deps) {
  api.post("/exercises", async (c) => {
    const input = await parseBody(c, exerciseSchema);
    assertLoggableDate(input.date);
    const userId = c.get("user").id;
    const latestKg = (await latestWeight(db, userId))?.weightKg ?? null;
    let kcal: number;
    let customKcal = false;
    if (input.kcal != null) {
      kcal = round(input.kcal);
      customKcal = true;
    } else {
      if (latestKg == null) throw new HttpError(400, "weight-required", "บันทึกน้ำหนักก่อน จึงจะคำนวณพลังงานที่เผาได้");
      kcal = exerciseKcal(EXERCISES[input.activity].met, latestKg, input.minutes);
    }
    // เก็บน้ำหนักที่ใช้คำนวณไว้กับรายการ
    const [row] = await db
      .insert(exercises)
      .values({
        id: randomUUID(),
        userId,
        activity: input.activity,
        minutes: input.minutes,
        date: input.date,
        weightKg: latestKg,
        kcal,
        customKcal,
        createdAt: Date.now(),
      })
      .returning();
    return c.json(exerciseDto(row), 201);
  });

  api.put("/exercises/:id", async (c) => {
    const input = await parseBody(c, exerciseSchema);
    assertLoggableDate(input.date);
    const userId = c.get("user").id;
    const own = and(eq(exercises.id, c.req.param("id")), eq(exercises.userId, userId));
    const row = await db.transaction(async (tx) => {
      const [old] = await tx.select().from(exercises).where(own).for("update");
      if (!old) throw notFound();
      let weightKg = old.weightKg;
      let kcal: number;
      let customKcal = false;
      if (input.kcal != null) {
        kcal = round(input.kcal);
        customKcal = true;
      } else {
        weightKg = old.weightKg ?? (await latestWeight(tx, userId))?.weightKg ?? null;
        if (weightKg == null) throw new HttpError(400, "weight-required", "บันทึกน้ำหนักก่อน จึงจะคำนวณพลังงานที่เผาได้");
        kcal = exerciseKcal(EXERCISES[input.activity].met, weightKg, input.minutes);
      }
      const [updated] = await tx
        .update(exercises)
        .set({ activity: input.activity, minutes: input.minutes, date: input.date, weightKg, kcal, customKcal })
        .where(own)
        .returning();
      return updated;
    });
    return c.json(exerciseDto(row));
  });

  api.delete("/exercises/:id", async (c) => {
    const deleted = await db
      .delete(exercises)
      .where(and(eq(exercises.id, c.req.param("id")), eq(exercises.userId, c.get("user").id)))
      .returning({ id: exercises.id });
    if (deleted.length === 0) throw notFound();
    return c.json({ ok: true });
  });

  api.get("/summary/daily", async (c) => {
    const date = dateQuery(c);
    const u = c.get("user");
    const mealRows = await db
      .select()
      .from(meals)
      .where(and(eq(meals.userId, u.id), eq(meals.date, date)))
      .orderBy(asc(meals.createdAt), asc(meals.id));
    const [mealList, exerciseList] = await Promise.all([loadMeals(db, mealRows), exercisesOn(db, u.id, date)]);
    const totals = sumNutrients(mealList.map((m) => m.totals));
    const goal =
      u.goalKcal != null
        ? { kcal: u.goalKcal, carbG: u.goalCarbG ?? 0, proteinG: u.goalProteinG ?? 0, fatG: u.goalFatG ?? 0 }
        : null;
    const summary: DailySummary = {
      date,
      meals: mealList,
      exercises: exerciseList,
      totals,
      burnedKcal: exerciseList.reduce((s, e) => s + e.kcal, 0),
      goal,
      remainingKcal: goal ? round(goal.kcal - totals.kcal) : null,
    };
    return c.json(summary);
  });

  /** ยอดรายวันย้อนหลังนับจาก end วันที่ไม่มีข้อมูลเป็น 0 */
  const dailyTotals = async (userId: string, end: string, length: number): Promise<WeeklyDay[]> => {
    const start = addDays(end, 1 - length);
    const [eaten, burned] = await Promise.all([
      db
        .select({
          date: meals.date,
          kcal: sql<number>`sum(${mealIngredients.kcal})::double precision`,
          carbG: sql<number>`sum(${mealIngredients.carbG})::double precision`,
          proteinG: sql<number>`sum(${mealIngredients.proteinG})::double precision`,
          fatG: sql<number>`sum(${mealIngredients.fatG})::double precision`,
        })
        .from(meals)
        .innerJoin(mealIngredients, eq(mealIngredients.mealId, meals.id))
        .where(and(eq(meals.userId, userId), between(meals.date, start, end)))
        .groupBy(meals.date),
      db
        .select({
          date: exercises.date,
          kcal: sql<number>`sum(${exercises.kcal})::double precision`,
        })
        .from(exercises)
        .where(and(eq(exercises.userId, userId), between(exercises.date, start, end)))
        .groupBy(exercises.date),
    ]);
    const eatenBy = new Map(eaten.map((r) => [r.date, r]));
    const burnedBy = new Map(burned.map((r) => [r.date, r.kcal]));
    return Array.from({ length }, (_, i) => {
      const date = addDays(start, i);
      const e = eatenBy.get(date);
      return {
        date,
        kcal: round(e?.kcal ?? 0),
        carbG: round(e?.carbG ?? 0, 1),
        proteinG: round(e?.proteinG ?? 0, 1),
        fatG: round(e?.fatG ?? 0, 1),
        burnedKcal: round(burnedBy.get(date) ?? 0),
      };
    });
  };

  api.get("/summary/weekly", async (c) => c.json({ days: await dailyTotals(c.get("user").id, dateQuery(c), 7) }));

  // ช่วงที่เลือกและช่วงก่อนหน้าที่ยาวเท่ากัน สำหรับเทียบกัน
  api.get("/summary/range", async (c) => {
    const length = RANGES.find((r) => String(r) === c.req.query("days"));
    if (!length) throw new HttpError(400, "invalid", `ช่วงเวลาต้องเป็น ${RANGES.join(", ")} วัน`);
    const all = await dailyTotals(c.get("user").id, dateQuery(c), length * 2);
    const result: RangeSummary = { previous: all.slice(0, length), days: all.slice(length) };
    return c.json(result);
  });
}
