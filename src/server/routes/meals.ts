import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { scaleNutrients, sumNutrients, type Nutrients } from "../../shared/calc";
import { LIMITS, type Unit } from "../../shared/constants";
import { compareScan, isDishNameChanged } from "../../shared/scan-stats";
import {
  copyMealsSchema,
  imageIdSchema,
  imageUploadSchema,
  mealSchema,
  userFoodSchema,
  type CopyMealsResult,
  type FoodDto,
  type FrequentMeal,
  type IngredientDto,
  type MealDto,
  type ServingInfo,
  type UserFoodDto,
} from "../../shared/schemas";
import type { z } from "zod";
import type { Db } from "../db/client";
import { aiScans, barcodeProducts, foods, mealIngredients, meals, userFoods, type FoodRow, type IngredientRow, type MealRow, type UserFoodRow } from "../db/schema";
import { assertLoggableDate, dateQuery, HttpError, notFound, parseBody, type AppEnv, type Deps } from "../http";

type MealData = z.output<typeof mealSchema>;

const escapeLike = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

const userFoodDto = (r: UserFoodRow): UserFoodDto => ({
  id: r.id,
  name: r.name,
  unit: r.unit,
  refAmount: r.refAmount,
  ref: { kcal: r.kcal, carbG: r.carbG, sugarG: r.sugarG, proteinG: r.proteinG, fatG: r.fatG },
});

const per100g = (f: FoodRow): Nutrients => ({
  kcal: f.kcal,
  carbG: f.carbG,
  sugarG: f.sugarG,
  proteinG: f.proteinG,
  fatG: f.fatG,
});

const servingOf = (servingLabel: string | null, servingG: number | null): ServingInfo | null =>
  servingLabel && servingG ? { label: servingLabel, grams: servingG } : null;

export const foodDto = (f: FoodRow): FoodDto => ({
  id: f.id,
  name: f.name,
  aliases: f.aliases,
  per100g: per100g(f),
  serving: servingOf(f.servingLabel, f.servingG),
  sourceNote: f.sourceNote,
});

const ORPHAN_IMAGE_MAX_AGE_MS = 24 * 60 * 60_000;

const aliasExact = (q: string) =>
  sql`EXISTS (SELECT 1 FROM json_each(${foods.aliases}) WHERE lower(value) = ${q.toLowerCase()})`;

const aliasContains = (like: string) =>
  sql`EXISTS (SELECT 1 FROM json_each(${foods.aliases}) WHERE lower(value) LIKE ${like.toLowerCase()} ESCAPE '\\')`;

/** จับคู่แบบตรงตัวกับชื่อหรือ alias */
export function findExactFoods(db: Db, name: string): FoodRow[] {
  const q = name.trim();
  return db
    .select()
    .from(foods)
    .where(or(sql`lower(${foods.name}) = ${q.toLowerCase()}`, aliasExact(q)))
    .all();
}

const ingredientDto = (
  r: IngredientRow,
  serving: ServingInfo | null,
  extra?: { packageG: number | null; isLiquid: boolean },
): IngredientDto => ({
  name: r.name,
  amount: r.amount,
  refAmount: r.refAmount,
  unit: r.unit,
  ref: { kcal: r.refKcal, carbG: r.refCarbG, sugarG: r.refSugarG, proteinG: r.refProteinG, fatG: r.refFatG },
  nutrients: { kcal: r.kcal, carbG: r.carbG, sugarG: r.sugarG, proteinG: r.proteinG, fatG: r.fatG },
  source: r.source,
  foodId: r.foodId,
  serving,
  ...(extra ?? {}),
});

export function loadMeals(db: Db, rows: MealRow[]): MealDto[] {
  if (rows.length === 0) return [];
  const parts: {
    ingredient: IngredientRow;
    servingLabel: string | null;
    servingG: number | null;
    barcodeServingG: number | null;
    barcodePackageG: number | null;
    barcodeIsLiquid: boolean | null;
  }[] = [];
  // แบ่งเป็นชุดละไม่เกิน 500 id เพื่อไม่ให้เกินขีดจำกัดตัวแปรของ SQLite
  for (let i = 0; i < rows.length; i += 500) {
    const ids = rows.slice(i, i + 500).map((m) => m.id);
    parts.push(
      ...db
        .select({
          ingredient: mealIngredients,
          servingLabel: foods.servingLabel,
          servingG: foods.servingG,
          barcodeServingG: barcodeProducts.servingG,
          barcodePackageG: barcodeProducts.packageG,
          barcodeIsLiquid: barcodeProducts.isLiquid,
        })
        .from(mealIngredients)
        .leftJoin(foods, eq(foods.id, mealIngredients.foodId))
        .leftJoin(barcodeProducts, eq(barcodeProducts.code, mealIngredients.foodId))
        .where(inArray(mealIngredients.mealId, ids))
        .orderBy(asc(mealIngredients.position))
        .all(),
    );
  }
  const byMeal = new Map<string, IngredientDto[]>();
  for (const p of parts) {
    const isBarcode = p.ingredient.source === "barcode";
    const serving =
      p.ingredient.source === "food-catalog"
        ? servingOf(p.servingLabel, p.servingG)
        : isBarcode && p.barcodeServingG != null
          ? { label: "หน่วยบริโภค", grams: p.barcodeServingG }
          : null;
    const extra = isBarcode ? { packageG: p.barcodePackageG ?? null, isLiquid: p.barcodeIsLiquid ?? false } : undefined;
    const dto = ingredientDto(p.ingredient, serving, extra);
    const list = byMeal.get(p.ingredient.mealId);
    if (list) list.push(dto);
    else byMeal.set(p.ingredient.mealId, [dto]);
  }
  return rows.map((m) => {
    const ingredients = byMeal.get(m.id) ?? [];
    return {
      id: m.id,
      name: m.name,
      mealType: m.mealType,
      date: m.date,
      imageId: m.imageId,
      totals: sumNutrients(ingredients.map((i) => i.nutrients)),
      ingredients,
    };
  });
}

export function registerMealRoutes(api: Hono<AppEnv>, { db, config }: Deps) {
  const imagePath = (userId: string, id: string) => path.join(config.dataDir, "uploads", userId, `${id}.jpg`);
  const removeImage = (userId: string, id: string | null) => {
    if (id) rmSync(imagePath(userId, id), { force: true });
  };

  /** server คำนวณสารอาหารใหม่เสมอ และใช้ค่าจากฐานข้อมูลอาหารแทนค่าที่หน้าเว็บส่งมา */
  const buildIngredients = (mealId: string, input: MealData["ingredients"]) => {
    const rows = input.map((ing, position) => {
      let { ref, refAmount, unit } = ing;
      if (ing.source === "food-catalog") {
        const food = ing.foodId ? db.select().from(foods).where(eq(foods.id, ing.foodId)).get() : undefined;
        if (!food) throw new HttpError(400, "food-not-found", `ไม่พบ "${ing.name}" ในฐานข้อมูลอาหาร`);
        ref = per100g(food);
        refAmount = 100;
        unit = "g";
      } else if (ing.source === "barcode") {
        const bp = ing.foodId ? db.select().from(barcodeProducts).where(eq(barcodeProducts.code, ing.foodId)).get() : undefined;
        if (!bp || !bp.found || bp.kcal == null)
          throw new HttpError(400, "food-not-found", `ไม่พบ "${ing.name}" ในฐานข้อมูลบาร์โค้ด`);
        ref = { kcal: bp.kcal, carbG: bp.carbG, sugarG: bp.sugarG, proteinG: bp.proteinG, fatG: bp.fatG };
        refAmount = 100;
        unit = "g";
      }
      const n = scaleNutrients(ref, refAmount, ing.amount);
      return {
        id: randomUUID(),
        mealId,
        position,
        name: ing.name,
        amount: ing.amount,
        refAmount,
        unit,
        refKcal: ref.kcal,
        refCarbG: ref.carbG,
        refSugarG: ref.sugarG,
        refProteinG: ref.proteinG,
        refFatG: ref.fatG,
        ...n,
        source: ing.source,
        foodId: ing.source === "food-catalog" || ing.source === "barcode" ? ing.foodId : null,
      };
    });
    const kcal = sumNutrients(rows).kcal;
    if (kcal <= 0) throw new HttpError(400, "zero-energy", "พลังงานรวมของมื้อเป็น 0 จึงบันทึกไม่ได้");
    return { rows, kcal };
  };

  const pruneOrphanImages = (userId: string) => {
    try {
      const dir = path.join(config.dataDir, "uploads", userId);
      const files = readdirSync(dir);
      const cutoff = Date.now() - ORPHAN_IMAGE_MAX_AGE_MS;
      const used = new Set(
        db
          .select({ imageId: meals.imageId })
          .from(meals)
          .where(and(eq(meals.userId, userId), isNotNull(meals.imageId)))
          .all()
          .map((r) => r.imageId!),
      );
      for (const file of files) {
        if (!/^[a-f0-9]{32}\.jpg$/.test(file)) continue;
        const id = file.slice(0, 32);
        if (used.has(id)) continue;
        const full = path.join(dir, file);
        if (statSync(full).mtimeMs < cutoff) rmSync(full, { force: true });
      }
    } catch {
      // ไม่ให้การเก็บกวาดไฟล์ค้างขัดขวางการอัปโหลดรูปใหม่
    }
  };

  const checkMeal = (userId: string, input: MealData, currentMealId?: string) => {
    assertLoggableDate(input.date);
    if (input.imageId) {
      if (!existsSync(imagePath(userId, input.imageId)))
        throw new HttpError(400, "image-not-found", "ไม่พบรูปที่แนบ กรุณาแนบใหม่");
      const usedBy = db
        .select({ id: meals.id })
        .from(meals)
        .where(and(eq(meals.userId, userId), eq(meals.imageId, input.imageId), currentMealId ? ne(meals.id, currentMealId) : undefined))
        .get();
      if (usedBy) throw new HttpError(409, "image-in-use", "รูปนี้ถูกใช้กับมื้ออื่นแล้ว กรุณาแนบใหม่");
    }
  };

  const ownMeal = (userId: string, id: string) =>
    db.select().from(meals).where(and(eq(meals.id, id), eq(meals.userId, userId))).get();

  const recordScanComparison = (
    userId: string,
    scanId: string | null | undefined,
    finalDishName: string,
    finalKcal: number,
    finalIngredients: { name: string; amount: number; unit: Unit }[],
  ) => {
    if (!scanId) return;
    try {
      const scan = db
        .select()
        .from(aiScans)
        .where(and(eq(aiScans.id, scanId), eq(aiScans.userId, userId), isNull(aiScans.savedAt)))
        .get();
      if (!scan) return;
      const cmp = compareScan(scan.aiIngredients, finalIngredients);
      db.update(aiScans)
        .set({
          savedAt: Date.now(),
          finalKcal,
          dishChanged: isDishNameChanged(scan.aiDishName, finalDishName),
          kept: cmp.kept,
          amountChanged: cmp.amountChanged,
          removedNames: cmp.removedNames,
          addedNames: cmp.addedNames,
        })
        .where(and(eq(aiScans.id, scanId), eq(aiScans.userId, userId), isNull(aiScans.savedAt)))
        .run();
    } catch (e) {
      console.warn("[scan-stats] อัปเดตผลเทียบ ai_scans ไม่สำเร็จ:", e);
    }
  };

  api.get("/meals", (c) => {
    const rows = db
      .select()
      .from(meals)
      .where(and(eq(meals.userId, c.get("user").id), eq(meals.date, dateQuery(c))))
      .orderBy(asc(meals.createdAt))
      .all();
    return c.json({ meals: loadMeals(db, rows) });
  });

  api.get("/meals/history", (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    const page = Math.max(1, Math.floor(Number(c.req.query("page")) || 1));
    const size = Math.min(50, Math.max(1, Math.floor(Number(c.req.query("size")) || 20)));
    const rows = db
      .select()
      .from(meals)
      .where(and(eq(meals.userId, c.get("user").id), q ? sql`${meals.name} LIKE ${escapeLike(q)} ESCAPE '\\'` : undefined))
      .orderBy(desc(meals.date), desc(meals.createdAt))
      .limit(size + 1)
      .offset((page - 1) * size)
      .all();
    return c.json({ meals: loadMeals(db, rows.slice(0, size)), hasMore: rows.length > size });
  });

  // มื้อที่บันทึกบ่อย: นับจากชื่อมื้อใน 200 รายการล่าสุด คืนครั้งล่าสุดของแต่ละชื่อ
  api.get("/meals/frequent", (c) => {
    const recent = db
      .select()
      .from(meals)
      .where(eq(meals.userId, c.get("user").id))
      .orderBy(desc(meals.date), desc(meals.createdAt))
      .limit(200)
      .all();
    const groups = new Map<string, { row: MealRow; count: number; order: number }>();
    recent.forEach((row, order) => {
      const key = row.name.trim().toLowerCase();
      const g = groups.get(key);
      if (g) g.count++;
      else groups.set(key, { row, count: 1, order });
    });
    const top = [...groups.values()].sort((a, b) => b.count - a.count || a.order - b.order).slice(0, 8);
    const loaded = loadMeals(db, top.map((g) => g.row));
    const frequent: FrequentMeal[] = top.map((g, i) => ({ meal: loaded[i], count: g.count }));
    return c.json({ frequent });
  });

  api.post("/meals", async (c) => {
    const input = await parseBody(c, mealSchema);
    const userId = c.get("user").id;
    checkMeal(userId, input);
    const id = randomUUID();
    const { rows, kcal } = buildIngredients(id, input.ingredients);
    const meal = db.transaction((tx) => {
      const m = tx
        .insert(meals)
        .values({ id, userId, name: input.name, mealType: input.mealType, date: input.date, imageId: input.imageId, kcal, createdAt: Date.now() })
        .returning()
        .get();
      tx.insert(mealIngredients).values(rows).run();
      return m;
    });
    recordScanComparison(userId, input.scanId, input.name, kcal, rows);
    return c.json(loadMeals(db, [meal])[0], 201);
  });

  api.post("/meals/copy", async (c) => {
    const input = await parseBody(c, copyMealsSchema);
    assertLoggableDate(input.toDate);
    if (input.fromDate === input.toDate)
      throw new HttpError(400, "same-date", "เลือกวันที่ปลายทางต่างจากวันที่ต้นทาง");
    const userId = c.get("user").id;
    const srcRows = db
      .select()
      .from(meals)
      .where(
        and(
          eq(meals.userId, userId),
          eq(meals.date, input.fromDate),
          input.mealType ? eq(meals.mealType, input.mealType) : undefined,
        ),
      )
      .orderBy(asc(meals.createdAt))
      .all();
    if (srcRows.length === 0) throw new HttpError(404, "no-meals", "ไม่มีบันทึกอาหารในวันที่เลือก");
    const srcMeals = loadMeals(db, srcRows);
    const now = Date.now();
    const built = srcMeals.map((m, idx) => {
      const id = randomUUID();
      const { rows, kcal } = buildIngredients(
        id,
        m.ingredients.map(({ nutrients: _n, serving: _s, packageG: _p, isLiquid: _l, ...rest }) => rest),
      );
      return {
        meal: {
          id,
          userId,
          name: m.name,
          mealType: m.mealType,
          date: input.toDate,
          imageId: null,
          kcal,
          createdAt: now + idx,
        },
        rows,
      };
    });
    const created = db.transaction((tx) =>
      built.map(({ meal, rows }) => {
        const m = tx.insert(meals).values(meal).returning().get();
        tx.insert(mealIngredients).values(rows).run();
        return m;
      }),
    );
    const result: CopyMealsResult = { copied: created.length, meals: loadMeals(db, created) };
    return c.json(result, 201);
  });

  api.put("/meals/:id", async (c) => {
    const input = await parseBody(c, mealSchema);
    const userId = c.get("user").id;
    const old = ownMeal(userId, c.req.param("id"));
    if (!old) throw notFound();
    checkMeal(userId, input, old.id);
    const { rows, kcal } = buildIngredients(old.id, input.ingredients);
    // ลบส่วนประกอบเก่าและสร้างใหม่ใน transaction เดียว ล้มกลางทางก็ไม่เหลือมื้อที่ไม่มีส่วนประกอบ
    const meal = db.transaction((tx) => {
      const m = tx
        .update(meals)
        .set({ name: input.name, mealType: input.mealType, date: input.date, imageId: input.imageId, kcal })
        .where(eq(meals.id, old.id))
        .returning()
        .get();
      tx.delete(mealIngredients).where(eq(mealIngredients.mealId, old.id)).run();
      tx.insert(mealIngredients).values(rows).run();
      return m;
    });
    recordScanComparison(userId, input.scanId, input.name, kcal, rows);
    if (old.imageId !== input.imageId) removeImage(userId, old.imageId);
    return c.json(loadMeals(db, [meal])[0]);
  });

  api.delete("/meals/:id", (c) => {
    const userId = c.get("user").id;
    const old = ownMeal(userId, c.req.param("id"));
    if (!old) throw notFound();
    db.delete(meals).where(eq(meals.id, old.id)).run();
    removeImage(userId, old.imageId);
    return c.json({ ok: true });
  });

  // ---------- รูปอาหาร: เก็บเป็นไฟล์ ไม่เก็บ base64 ในฐานข้อมูล ----------

  api.post("/images", async (c) => {
    const { imageBase64 } = await parseBody(c, imageUploadSchema);
    const bytes = Buffer.from(imageBase64, "base64");
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (!isJpeg || bytes.length > LIMITS.imageMaxBytes) throw new HttpError(400, "bad-image", "รูปไม่ถูกต้องหรือใหญ่เกินไป");
    const userId = c.get("user").id;
    const id = randomBytes(16).toString("hex");
    mkdirSync(path.dirname(imagePath(userId, id)), { recursive: true });
    writeFileSync(imagePath(userId, id), bytes);
    pruneOrphanImages(userId);
    return c.json({ imageId: id }, 201);
  });

  api.get("/images/:id", (c) => {
    const id = imageIdSchema.safeParse(c.req.param("id"));
    const file = id.success ? imagePath(c.get("user").id, id.data) : null;
    if (!file || !existsSync(file)) throw notFound();
    return c.body(readFileSync(file), 200, {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=86400",
    });
  });

  // ---------- อาหารของฉัน (Custom Foods) ----------

  api.get("/my-foods", (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    const rows = db
      .select()
      .from(userFoods)
      .where(and(eq(userFoods.userId, c.get("user").id), q ? sql`${userFoods.name} LIKE ${escapeLike(q)} ESCAPE '\\'` : undefined))
      .orderBy(desc(userFoods.createdAt))
      .limit(LIMITS.maxUserFoods)
      .all();
    return c.json({ foods: rows.map(userFoodDto) });
  });

  api.post("/my-foods", async (c) => {
    const input = await parseBody(c, userFoodSchema);
    const userId = c.get("user").id;
    const count = db
      .select({ n: sql<number>`count(*)` })
      .from(userFoods)
      .where(eq(userFoods.userId, userId))
      .get()!.n;
    if (count >= LIMITS.maxUserFoods)
      throw new HttpError(400, "too-many-foods", `บันทึกอาหารของฉันได้สูงสุด ${LIMITS.maxUserFoods} รายการ`);
    const row = db
      .insert(userFoods)
      .values({
        id: randomUUID(),
        userId,
        name: input.name,
        unit: input.unit,
        refAmount: input.refAmount,
        ...input.ref,
        createdAt: Date.now(),
      })
      .returning()
      .get();
    return c.json(userFoodDto(row), 201);
  });

  api.put("/my-foods/:id", async (c) => {
    const input = await parseBody(c, userFoodSchema);
    const row = db
      .update(userFoods)
      .set({ name: input.name, unit: input.unit, refAmount: input.refAmount, ...input.ref })
      .where(and(eq(userFoods.id, c.req.param("id")), eq(userFoods.userId, c.get("user").id)))
      .returning()
      .get();
    if (!row) throw notFound();
    return c.json(userFoodDto(row));
  });

  api.delete("/my-foods/:id", (c) => {
    const res = db
      .delete(userFoods)
      .where(and(eq(userFoods.id, c.req.param("id")), eq(userFoods.userId, c.get("user").id)))
      .run();
    if (res.changes === 0) throw notFound();
    return c.json({ ok: true });
  });

  // ---------- ฐานข้อมูลอาหาร ----------

  api.get("/foods/search", (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    const like = escapeLike(q);
    const rows = db
      .select()
      .from(foods)
      .where(q ? or(sql`${foods.name} LIKE ${like} ESCAPE '\\'`, aliasContains(like)) : undefined)
      .orderBy(asc(foods.name))
      .limit(30)
      .all();
    return c.json({ foods: rows.map(foodDto) });
  });
}
