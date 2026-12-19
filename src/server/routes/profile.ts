import { and, asc, eq, gte } from "drizzle-orm";
import type { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { bmi, GOAL_BLOCK_MESSAGES, loseModeBlock, macrosFromKcal, suggestGoal, type GoalTargets } from "../../shared/calc";
import { LIMITS } from "../../shared/constants";
import { addDays, dateInZone, latestDateOnEarth } from "../../shared/dates";
import { goalSchema, profileSchema, weightLogSchema, type WeightLogDto } from "../../shared/schemas";
import { aiScans, exercises, mealReminders, meals, pushSubscriptions, userFoods, users, weightLogs } from "../db/schema";
import { assertLoggableDate, HttpError, notFound, parseBody, type AppEnv, type Deps } from "../http";
import { latestWeight, toMe } from "./auth";
import { loadMeals } from "./meals";

export function registerProfileRoutes(api: Hono<AppEnv>, deps: Deps) {
  const { db } = deps;

  // แก้โปรไฟล์ไม่สร้างรายการน้ำหนัก น้ำหนักมาจาก weight-logs เท่านั้น
  api.put("/profile", async (c) => {
    const input = await parseBody(c, profileSchema);
    const user = db.update(users).set(input).where(eq(users.id, c.get("user").id)).returning().get();
    return c.json(toMe(deps, user));
  });

  api.put("/goals", async (c) => {
    const input = await parseBody(c, goalSchema);
    const u = c.get("user");
    const weightKg = latestWeight(db, u.id)?.weightKg ?? null;

    let targets: GoalTargets;
    if (input.source === "suggested") {
      if (u.sex == null || u.age == null || u.heightCm == null || weightKg == null)
        throw new HttpError(400, "profile-incomplete", "กรอกเพศ อายุ ส่วนสูง และบันทึกน้ำหนักก่อน จึงจะประมาณเป้าหมายได้");
      const s = suggestGoal(
        { sex: u.sex, age: u.age, heightCm: u.heightCm, weightKg },
        input.activity,
        input.mode,
        input.targetWeightKg,
      );
      if (!s.ok) throw new HttpError(400, s.reason, GOAL_BLOCK_MESSAGES[s.reason]);
      targets = s.targets;
    } else {
      const block = loseModeBlock(input.mode, weightKg, u.heightCm, input.targetWeightKg);
      if (block) throw new HttpError(400, block, GOAL_BLOCK_MESSAGES[block]);
      targets = macrosFromKcal(input.kcal, input.mode);
    }

    const user = db
      .update(users)
      .set({
        goalKcal: targets.kcal,
        goalCarbG: targets.carbG,
        goalProteinG: targets.proteinG,
        goalFatG: targets.fatG,
        goalSettings: {
          source: input.source,
          mode: input.mode,
          activity: input.activity,
          targetWeightKg: input.targetWeightKg,
          snapshot: { sex: u.sex, age: u.age, weightKg, heightCm: u.heightCm },
          savedAt: Date.now(),
        },
      })
      .where(eq(users.id, u.id))
      .returning()
      .get();
    return c.json(toMe(deps, user));
  });

  api.get("/weight-logs", (c) => {
    const since = addDays(latestDateOnEarth(), -LIMITS.historyDays);
    const rows = db
      .select()
      .from(weightLogs)
      .where(and(eq(weightLogs.userId, c.get("user").id), gte(weightLogs.date, since)))
      .orderBy(asc(weightLogs.date))
      .all();
    const logs: WeightLogDto[] = rows.map((r) => ({
      id: r.id,
      date: r.date,
      weightKg: r.weightKg,
      heightCm: r.heightCm,
      bmi: bmi(r.weightKg, r.heightCm),
    }));
    return c.json({ logs });
  });

  // วันละหนึ่งรายการ: บันทึกซ้ำวันเดิมคือการแก้ค่า
  api.put("/weight-logs", async (c) => {
    const input = await parseBody(c, weightLogSchema);
    assertLoggableDate(input.date);
    const u = c.get("user");
    if (u.heightCm == null) throw new HttpError(400, "height-required", "กรอกส่วนสูงในหน้าบัญชีก่อนบันทึกน้ำหนัก");
    db.insert(weightLogs)
      .values({ id: randomUUID(), userId: u.id, date: input.date, weightKg: input.weightKg, heightCm: u.heightCm })
      .onConflictDoUpdate({
        target: [weightLogs.userId, weightLogs.date],
        set: { weightKg: input.weightKg, heightCm: u.heightCm },
      })
      .run();
    return c.json(toMe(deps, u));
  });

  api.delete("/weight-logs/:id", (c) => {
    const u = c.get("user");
    const res = db
      .delete(weightLogs)
      .where(and(eq(weightLogs.id, c.req.param("id")), eq(weightLogs.userId, u.id)))
      .run();
    if (res.changes === 0) throw notFound();
    return c.json(toMe(deps, u));
  });

  // ส่งออกข้อมูลทั้งหมดของผู้ใช้เป็น JSON (PDPA)
  api.get("/account/export", (c) => {
    const u = c.get("user");
    // เลือกฟิลด์โปรไฟล์ทีละตัวแบบ allowlist เพื่อไม่ให้หลุด passwordHash
    const profile = {
      id: u.id,
      email: u.email,
      name: u.name,
      sex: u.sex,
      age: u.age,
      heightCm: u.heightCm,
      goal:
        u.goalKcal != null && u.goalSettings
          ? {
              kcal: u.goalKcal,
              carbG: u.goalCarbG ?? 0,
              proteinG: u.goalProteinG ?? 0,
              fatG: u.goalFatG ?? 0,
              settings: u.goalSettings,
            }
          : null,
      createdAt: u.createdAt,
    };

    const weightRows: WeightLogDto[] = db
      .select()
      .from(weightLogs)
      .where(eq(weightLogs.userId, u.id))
      .orderBy(asc(weightLogs.date))
      .all()
      .map((r) => ({
        id: r.id,
        date: r.date,
        weightKg: r.weightKg,
        heightCm: r.heightCm,
        bmi: bmi(r.weightKg, r.heightCm),
      }));

    const mealRows = db
      .select()
      .from(meals)
      .where(eq(meals.userId, u.id))
      .orderBy(asc(meals.date), asc(meals.createdAt))
      .all();

    const exerciseRows = db
      .select()
      .from(exercises)
      .where(eq(exercises.userId, u.id))
      .orderBy(asc(exercises.date), asc(exercises.createdAt))
      .all()
      .map((r) => ({
        id: r.id,
        activity: r.activity,
        minutes: r.minutes,
        weightKg: r.weightKg,
        kcal: r.kcal,
        customKcal: r.customKcal,
        date: r.date,
        createdAt: r.createdAt,
      }));

    const userFoodRows = db
      .select()
      .from(userFoods)
      .where(eq(userFoods.userId, u.id))
      .orderBy(asc(userFoods.createdAt))
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        unit: r.unit,
        refAmount: r.refAmount,
        ref: { kcal: r.kcal, carbG: r.carbG, sugarG: r.sugarG, proteinG: r.proteinG, fatG: r.fatG },
        createdAt: r.createdAt,
      }));

    const aiScanRows = db
      .select()
      .from(aiScans)
      .where(eq(aiScans.userId, u.id))
      .orderBy(asc(aiScans.createdAt))
      .all()
      .map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        model: r.model,
        hadDishHint: r.hadDishHint,
        aiDishName: r.aiDishName,
        aiIngredients: r.aiIngredients,
        aiKcal: r.aiKcal,
        savedAt: r.savedAt,
        finalKcal: r.finalKcal,
        dishChanged: r.dishChanged,
        kept: r.kept,
        amountChanged: r.amountChanged,
        removedNames: r.removedNames,
        addedNames: r.addedNames,
      }));

    const mealReminderRows = db
      .select()
      .from(mealReminders)
      .where(eq(mealReminders.userId, u.id))
      .orderBy(asc(mealReminders.mealType))
      .all()
      .map((r) => ({
        mealType: r.mealType,
        time: r.time,
        enabled: r.enabled,
        timeZone: r.timeZone,
        lastSentDay: r.lastSentDay,
      }));

    const pushSubscriptionRows = db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, u.id))
      .orderBy(asc(pushSubscriptions.createdAt))
      .all()
      .map((r) => {
        let hostname = "unknown";
        try {
          hostname = new URL(r.endpoint).hostname;
        } catch {
          // endpoint ผิดรูปแบบ
        }
        return { hostname, createdAt: r.createdAt };
      });

    const today = dateInZone(deps.config.timeZone);
    c.header("Content-Disposition", `attachment; filename="jodcal-export-${today}.json"`);
    c.header("Cache-Control", "no-store");
    return c.json({
      exportedAt: new Date().toISOString(),
      profile,
      weightLogs: weightRows,
      meals: loadMeals(db, mealRows),
      exercises: exerciseRows,
      userFoods: userFoodRows,
      aiScans: aiScanRows,
      mealReminders: mealReminderRows,
      pushSubscriptions: pushSubscriptionRows,
    });
  });
}
