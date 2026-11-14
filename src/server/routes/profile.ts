import { and, asc, eq, gte } from "drizzle-orm";
import type { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { bmi, GOAL_BLOCK_MESSAGES, loseModeBlock, suggestGoal, type GoalTargets } from "../../shared/calc";
import { LIMITS } from "../../shared/constants";
import { addDays, latestDateOnEarth } from "../../shared/dates";
import { goalSchema, profileSchema, weightLogSchema, type WeightLogDto } from "../../shared/schemas";
import { users, weightLogs } from "../db/schema";
import { assertLoggableDate, HttpError, notFound, parseBody, type AppEnv, type Deps } from "../http";
import { latestWeight, toMe } from "./auth";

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
      targets = { kcal: input.kcal, carbG: input.carbG, proteinG: input.proteinG, fatG: input.fatG };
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
}
