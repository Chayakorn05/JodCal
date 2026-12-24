import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, notExists, or, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { randomBytes, randomUUID } from "node:crypto";
import type { z } from "zod";
import { scaleNutrients, sumNutrients, type Nutrients } from "../../shared/calc";
import { LIMITS, type Unit } from "../../shared/constants";
import { addDays, dateInZone } from "../../shared/dates";
import { searchFoods } from "../../shared/food-search";
import { compareScan, isDishNameChanged } from "../../shared/scan-stats";
import {
  copyMealsSchema,
  imageIdSchema,
  imageUploadSchema,
  createMealSchema,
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
import type { Db } from "../db/client";
import {
  aiScans,
  barcodeProducts,
  foods,
  images,
  mealIngredients,
  meals,
  userFoods,
  type FoodRow,
  type IngredientRow,
  type MealRow,
  type UserFoodRow,
} from "../db/schema";
import { assertLoggableDate, createLimiter, dateQuery, HttpError, notFound, parseBody, type AppEnv, type Deps } from "../http";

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

/** นับ "กินบ่อย" ตอนค้นหาจากช่วงนี้ เมนูที่เลิกกินไปนานแล้วจะได้ไม่ค้างอยู่บนสุด */
const EATEN_WINDOW_DAYS = 90;

const ORPHAN_IMAGE_MAX_AGE_MS = 24 * 60 * 60_000;

const aliasExact = (q: string) =>
  sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(${foods.aliases}) AS a(value) WHERE lower(a.value) = ${q.toLowerCase()})`;

/** จับคู่แบบตรงตัวกับชื่อหรือ alias */
export async function findExactFoods(db: Db, name: string): Promise<FoodRow[]> {
  const q = name.trim();
  return db
    .select()
    .from(foods)
    .where(or(sql`lower(${foods.name}) = ${q.toLowerCase()}`, aliasExact(q)));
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

export async function loadMeals(db: Db, rows: MealRow[]): Promise<MealDto[]> {
  if (rows.length === 0) return [];
  const parts: {
    ingredient: IngredientRow;
    servingLabel: string | null;
    servingG: number | null;
    barcodeServingG: number | null;
    barcodePackageG: number | null;
    barcodeIsLiquid: boolean | null;
  }[] = [];
  // แบ่งเป็นชุดละไม่เกิน 500 id เพื่อไม่ให้ query ใหญ่เกินไป
  for (let i = 0; i < rows.length; i += 500) {
    const ids = rows.slice(i, i + 500).map((m) => m.id);
    const chunk = await db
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
      .orderBy(asc(mealIngredients.position), asc(mealIngredients.id));
    parts.push(...chunk);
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

export function registerMealRoutes(api: Hono<AppEnv>, { db, config, images: imagesStore }: Deps) {
  const allowImage = createLimiter(db, "image", config.imageLimit);

  /** ลบไฟล์ในที่เก็บรูปก่อน ถ้าสำเร็จจึงลบแถวในตาราง images เพื่อลองใหม่ได้เมื่อลบไฟล์ล้มเหลว */
  const deleteUserImages = async (userId: string, ids: string[]) => {
    if (ids.length === 0) return;
    try {
      await imagesStore.remove(userId, ids);
    } catch (e) {
      console.error(`[images] ลบไฟล์รูปไม่สำเร็จ userId=${userId} ids=${ids.join(",")}:`, e);
      return;
    }
    await db.delete(images).where(and(eq(images.userId, userId), inArray(images.id, ids)));
  };

  /**
   * server คำนวณสารอาหารใหม่เสมอ และใช้ค่าจากฐานข้อมูลอาหารแทนค่าที่หน้าเว็บส่งมา
   * stored = ส่วนประกอบเดิมของมื้อที่กำลังแก้: รายการที่ค่าอ้างอิงตรงกับที่เคยเก็บไว้ใช้ค่าเดิมต่อ
   * แก้แค่ชื่อมื้อแล้วพลังงานจึงไม่เปลี่ยน แม้ค่าในฐานข้อมูลอาหารถูกปรับไปแล้ว
   */
  const buildIngredients = async (tx: Db, mealId: string, input: MealData["ingredients"], stored: IngredientRow[] = []) => {
    const rows: IngredientRow[] = [];
    for (let position = 0; position < input.length; position++) {
      const ing = input[position];
      let { ref, refAmount, unit } = ing;
      const keepStored = stored.some(
        (s) =>
          s.source === ing.source &&
          s.foodId === ing.foodId &&
          s.unit === ing.unit &&
          s.refAmount === ing.refAmount &&
          s.refKcal === ing.ref.kcal &&
          s.refCarbG === ing.ref.carbG &&
          s.refSugarG === ing.ref.sugarG &&
          s.refProteinG === ing.ref.proteinG &&
          s.refFatG === ing.ref.fatG,
      );
      if (keepStored) {
        // ref จากหน้าเว็บตรงกับที่ server เคยเก็บไว้เอง ใช้ได้เลย
      } else if (ing.source === "food-catalog") {
        const food = ing.foodId
          ? (await tx.select().from(foods).where(eq(foods.id, ing.foodId)).limit(1))[0]
          : undefined;
        if (!food) throw new HttpError(400, "food-not-found", `ไม่พบ "${ing.name}" ในฐานข้อมูลอาหาร`);
        ref = per100g(food);
        refAmount = 100;
        unit = "g";
      } else if (ing.source === "barcode") {
        const bp = ing.foodId
          ? (await tx.select().from(barcodeProducts).where(eq(barcodeProducts.code, ing.foodId)).limit(1))[0]
          : undefined;
        if (!bp || !bp.found || bp.kcal == null)
          throw new HttpError(400, "food-not-found", `ไม่พบ "${ing.name}" ในฐานข้อมูลบาร์โค้ด`);
        ref = { kcal: bp.kcal, carbG: bp.carbG, sugarG: bp.sugarG, proteinG: bp.proteinG, fatG: bp.fatG };
        refAmount = 100;
        unit = "g";
      }
      const n = scaleNutrients(ref, refAmount, ing.amount);
      rows.push({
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
      });
    }
    const kcal = sumNutrients(rows).kcal;
    if (kcal <= 0) throw new HttpError(400, "zero-energy", "พลังงานรวมของมื้อเป็น 0 จึงบันทึกไม่ได้");
    if (kcal > LIMITS.mealKcalMax)
      throw new HttpError(400, "too-much-energy", `พลังงานรวมเกิน ${LIMITS.mealKcalMax.toLocaleString("en-US")} kcal กรุณาตรวจปริมาณและหน่วยอีกครั้ง`);
    return { rows, kcal };
  };

  const pruneOrphanImages = async (userId: string) => {
    try {
      const cutoff = Date.now() - ORPHAN_IMAGE_MAX_AGE_MS;
      const orphans = await db
        .select({ id: images.id })
        .from(images)
        .where(
          and(
            eq(images.userId, userId),
            lt(images.createdAt, cutoff),
            notExists(
              db
                .select({ id: meals.id })
                .from(meals)
                .where(and(eq(meals.userId, userId), eq(meals.imageId, images.id))),
            ),
          ),
        );
      if (orphans.length === 0) return;
      await deleteUserImages(
        userId,
        orphans.map((r) => r.id),
      );
    } catch (e) {
      // ไม่ให้การเก็บกวาดไฟล์ค้างขัดขวางการอัปโหลดรูปใหม่
      console.error(`[images] เก็บกวาดรูปกำพร้าไม่สำเร็จ userId=${userId}:`, e);
    }
  };

  const lockMeals = (tx: Db, userId: string) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`meals:${userId}`}, 0))`);

  /** ล็อกระดับผู้ใช้ก่อนนับ เพื่อไม่ให้คำขอพร้อมกันเพิ่มเกินจำนวนที่กำหนด */
  const assertRoomForMeals = async (tx: Db, userId: string, date: string, adding: number) => {
    await lockMeals(tx, userId);
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(meals)
      .where(and(eq(meals.userId, userId), eq(meals.date, date)));
    if (n + adding > LIMITS.maxMealsPerDay)
      throw new HttpError(400, "too-many-meals", `บันทึกได้สูงสุด ${LIMITS.maxMealsPerDay} มื้อต่อวัน`);
  };

  const checkMeal = async (tx: Db, userId: string, input: MealData, currentMealId?: string) => {
    assertLoggableDate(input.date);
    if (input.imageId) {
      // ล็อกแถวรูปใน transaction เพื่อกันคำขอพร้อมกันแนบรูปเดียวกันให้สองมื้อ
      const [img] = await tx
        .select({ id: images.id })
        .from(images)
        .where(and(eq(images.id, input.imageId), eq(images.userId, userId)))
        .for("update");
      if (!img) throw new HttpError(400, "image-not-found", "ไม่พบรูปที่แนบ กรุณาแนบใหม่");
      const [usedBy] = await tx
        .select({ id: meals.id })
        .from(meals)
        .where(
          and(
            eq(meals.userId, userId),
            eq(meals.imageId, input.imageId),
            currentMealId ? ne(meals.id, currentMealId) : undefined,
          ),
        )
        .limit(1);
      if (usedBy) throw new HttpError(409, "image-in-use", "รูปนี้ถูกใช้กับมื้ออื่นแล้ว กรุณาแนบใหม่");
    }
  };

  const recordScanComparison = async (
    userId: string,
    scanId: string | null | undefined,
    finalDishName: string,
    finalKcal: number,
    finalIngredients: { name: string; amount: number; unit: Unit }[],
  ) => {
    if (!scanId) return;
    try {
      await db.transaction(async (tx) => {
        const [scan] = await tx
          .select()
          .from(aiScans)
          .where(and(eq(aiScans.id, scanId), eq(aiScans.userId, userId), isNull(aiScans.savedAt)))
          .for("update");
        if (!scan) return;
        const cmp = compareScan(scan.aiIngredients, finalIngredients);
        await tx
          .update(aiScans)
          .set({
            savedAt: Date.now(),
            finalKcal,
            dishChanged: isDishNameChanged(scan.aiDishName, finalDishName),
            kept: cmp.kept,
            amountChanged: cmp.amountChanged,
            removedNames: cmp.removedNames,
            addedNames: cmp.addedNames,
          })
          .where(and(eq(aiScans.id, scanId), eq(aiScans.userId, userId), isNull(aiScans.savedAt)));
      });
    } catch (e) {
      console.warn("[scan-stats] อัปเดตผลเทียบ ai_scans ไม่สำเร็จ:", e);
    }
  };

  api.get("/meals", async (c) => {
    const rows = await db
      .select()
      .from(meals)
      .where(and(eq(meals.userId, c.get("user").id), eq(meals.date, dateQuery(c))))
      .orderBy(asc(meals.createdAt), asc(meals.id));
    return c.json({ meals: await loadMeals(db, rows) });
  });

  api.get("/meals/history", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    const page = Math.min(10_000, Math.max(1, Math.floor(Number(c.req.query("page")) || 1)));
    const size = Math.min(50, Math.max(1, Math.floor(Number(c.req.query("size")) || 20)));
    const rows = await db
      .select()
      .from(meals)
      .where(and(eq(meals.userId, c.get("user").id), q ? sql`${meals.name} ILIKE ${escapeLike(q)} ESCAPE '\\'` : undefined))
      .orderBy(desc(meals.date), desc(meals.createdAt), desc(meals.id))
      .limit(size + 1)
      .offset((page - 1) * size);
    return c.json({ meals: await loadMeals(db, rows.slice(0, size)), hasMore: rows.length > size });
  });

  // มื้อที่บันทึกบ่อย: นับจากชื่อมื้อใน 200 รายการล่าสุด คืนครั้งล่าสุดของแต่ละชื่อ
  api.get("/meals/frequent", async (c) => {
    const recent = await db
      .select()
      .from(meals)
      .where(eq(meals.userId, c.get("user").id))
      .orderBy(desc(meals.date), desc(meals.createdAt), desc(meals.id))
      .limit(200);
    const groups = new Map<string, { row: MealRow; count: number; order: number }>();
    recent.forEach((row, order) => {
      const key = row.name.trim().toLowerCase();
      const g = groups.get(key);
      if (g) g.count++;
      else groups.set(key, { row, count: 1, order });
    });
    const top = [...groups.values()].sort((a, b) => b.count - a.count || a.order - b.order).slice(0, 8);
    const loaded = await loadMeals(
      db,
      top.map((g) => g.row),
    );
    const frequent: FrequentMeal[] = top.map((g, i) => ({ meal: loaded[i], count: g.count }));
    return c.json({ frequent });
  });

  api.post("/meals", async (c) => {
    const input = await parseBody(c, createMealSchema);
    const userId = c.get("user").id;
    const id = input.id ?? randomUUID();
    const { meal, rows, kcal } = await db.transaction(async (tx) => {
      if (input.id) {
        // หน้าเว็บส่งซ้ำเพราะไม่ได้รับคำตอบครั้งก่อน: คืนมื้อเดิม ไม่สร้างใหม่
        await lockMeals(tx, userId);
        const [existing] = await tx.select().from(meals).where(eq(meals.id, input.id)).limit(1);
        if (existing && existing.userId !== userId) throw new HttpError(409, "meal-exists", "บันทึกมื้อนี้ไม่ได้ กรุณาลองใหม่");
        if (existing) return { meal: existing, rows: null, kcal: existing.kcal };
      }
      await assertRoomForMeals(tx, userId, input.date, 1);
      await checkMeal(tx, userId, input);
      const built = await buildIngredients(tx, id, input.ingredients);
      const [m] = await tx
        .insert(meals)
        .values({
          id,
          userId,
          name: input.name,
          mealType: input.mealType,
          date: input.date,
          imageId: input.imageId,
          kcal: built.kcal,
          createdAt: Date.now(),
        })
        .returning();
      await tx.insert(mealIngredients).values(built.rows);
      return { meal: m, rows: built.rows, kcal: built.kcal };
    });
    if (rows) await recordScanComparison(userId, input.scanId, input.name, kcal, rows);
    return c.json((await loadMeals(db, [meal]))[0], rows ? 201 : 200);
  });

  api.post("/meals/copy", async (c) => {
    const input = await parseBody(c, copyMealsSchema);
    assertLoggableDate(input.toDate);
    if (input.fromDate === input.toDate)
      throw new HttpError(400, "same-date", "เลือกวันที่ปลายทางต่างจากวันที่ต้นทาง");
    const userId = c.get("user").id;
    const srcRows = await db
      .select()
      .from(meals)
      .where(
        and(
          eq(meals.userId, userId),
          eq(meals.date, input.fromDate),
          input.mealType ? eq(meals.mealType, input.mealType) : undefined,
        ),
      )
      .orderBy(asc(meals.createdAt), asc(meals.id));
    if (srcRows.length === 0) throw new HttpError(404, "no-meals", "ไม่มีบันทึกอาหารในวันที่เลือก");
    const srcMeals = await loadMeals(db, srcRows);
    const now = Date.now();
    const built: { meal: typeof meals.$inferInsert; rows: IngredientRow[] }[] = [];
    for (let idx = 0; idx < srcMeals.length; idx++) {
      const m = srcMeals[idx];
      const id = randomUUID();
      const { rows, kcal } = await buildIngredients(
        db,
        id,
        m.ingredients.map(({ nutrients: _n, serving: _s, packageG: _p, isLiquid: _l, ...rest }) => rest),
      );
      built.push({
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
      });
    }
    const created = await db.transaction(async (tx) => {
      await assertRoomForMeals(tx, userId, input.toDate, built.length);
      const insertedMeals: MealRow[] = [];
      for (const { meal, rows } of built) {
        const [m] = await tx.insert(meals).values(meal).returning();
        await tx.insert(mealIngredients).values(rows);
        insertedMeals.push(m);
      }
      return insertedMeals;
    });
    const result: CopyMealsResult = { copied: created.length, meals: await loadMeals(db, created) };
    return c.json(result, 201);
  });

  api.put("/meals/:id", async (c) => {
    const input = await parseBody(c, mealSchema);
    const userId = c.get("user").id;
    const mealId = c.req.param("id");
    // ล็อกแถวมื้ออาหารใน transaction เพื่อกันการแก้ไขซ้อนกันหรือทับส่วนประกอบกัน
    const { meal, oldImageId, rows, kcal } = await db.transaction(async (tx) => {
      const [old] = await tx
        .select()
        .from(meals)
        .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
        .for("update");
      if (!old) throw notFound();
      if (input.date !== old.date) await assertRoomForMeals(tx, userId, input.date, 1);
      await checkMeal(tx, userId, input, old.id);
      const stored = await tx.select().from(mealIngredients).where(eq(mealIngredients.mealId, old.id));
      const built = await buildIngredients(tx, old.id, input.ingredients, stored);
      const [updated] = await tx
        .update(meals)
        .set({ name: input.name, mealType: input.mealType, date: input.date, imageId: input.imageId, kcal: built.kcal })
        .where(eq(meals.id, old.id))
        .returning();
      await tx.delete(mealIngredients).where(eq(mealIngredients.mealId, old.id));
      await tx.insert(mealIngredients).values(built.rows);
      return { meal: updated, oldImageId: old.imageId, rows: built.rows, kcal: built.kcal };
    });
    await recordScanComparison(userId, input.scanId, input.name, kcal, rows);
    if (oldImageId && oldImageId !== input.imageId) await deleteUserImages(userId, [oldImageId]);
    return c.json((await loadMeals(db, [meal]))[0]);
  });

  api.delete("/meals/:id", async (c) => {
    const userId = c.get("user").id;
    const [deleted] = await db
      .delete(meals)
      .where(and(eq(meals.id, c.req.param("id")), eq(meals.userId, userId)))
      .returning({ imageId: meals.imageId });
    if (!deleted) throw notFound();
    if (deleted.imageId) await deleteUserImages(userId, [deleted.imageId]);
    return c.json({ ok: true });
  });

  // ---------- รูปอาหาร: เก็บไฟล์ใน ImageStore และบันทึกความเป็นเจ้าของในตาราง images ----------

  api.post("/images", async (c) => {
    const { imageBase64 } = await parseBody(c, imageUploadSchema);
    const bytes = Buffer.from(imageBase64, "base64");
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (!isJpeg || bytes.length > LIMITS.imageMaxBytes) throw new HttpError(400, "bad-image", "รูปไม่ถูกต้องหรือใหญ่เกินไป");
    const userId = c.get("user").id;
    if (!(await allowImage(userId))) throw new HttpError(429, "too-many-images", "เพิ่มรูปครบจำนวนของวันนี้แล้ว บันทึกมื้อโดยไม่ใส่รูปได้ตามปกติ");
    const id = randomBytes(16).toString("hex");
    await imagesStore.put(userId, id, bytes);
    try {
      await db.insert(images).values({ id, userId, createdAt: Date.now() });
    } catch (err) {
      await imagesStore.remove(userId, [id]).catch(() => {});
      throw err;
    }
    await pruneOrphanImages(userId);
    return c.json({ imageId: id }, 201);
  });

  api.get("/images/:id", async (c) => {
    const parsed = imageIdSchema.safeParse(c.req.param("id"));
    if (!parsed.success) throw notFound();
    const userId = c.get("user").id;
    const [row] = await db
      .select({ id: images.id })
      .from(images)
      .where(and(eq(images.id, parsed.data), eq(images.userId, userId)))
      .limit(1);
    if (!row) throw notFound();
    const bytes = await imagesStore.get(userId, row.id);
    if (!bytes) throw notFound();
    return c.body(new Uint8Array(bytes), 200, {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=86400",
    });
  });

  // ---------- อาหารของฉัน (Custom Foods) ----------

  api.get("/my-foods", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    const rows = await db
      .select()
      .from(userFoods)
      .where(and(eq(userFoods.userId, c.get("user").id), q ? sql`${userFoods.name} ILIKE ${escapeLike(q)} ESCAPE '\\'` : undefined))
      .orderBy(desc(userFoods.createdAt), desc(userFoods.id))
      .limit(LIMITS.maxUserFoods);
    return c.json({ foods: rows.map(userFoodDto) });
  });

  api.post("/my-foods", async (c) => {
    const input = await parseBody(c, userFoodSchema);
    const userId = c.get("user").id;
    const row = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`user-foods:${userId}`}, 0))`);
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(userFoods)
        .where(eq(userFoods.userId, userId));
      if (n >= LIMITS.maxUserFoods)
        throw new HttpError(400, "too-many-foods", `บันทึกอาหารของฉันได้สูงสุด ${LIMITS.maxUserFoods} รายการ`);
      const [inserted] = await tx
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
        .returning();
      return inserted;
    });
    return c.json(userFoodDto(row), 201);
  });

  api.put("/my-foods/:id", async (c) => {
    const input = await parseBody(c, userFoodSchema);
    const [row] = await db
      .update(userFoods)
      .set({ name: input.name, unit: input.unit, refAmount: input.refAmount, ...input.ref })
      .where(and(eq(userFoods.id, c.req.param("id")), eq(userFoods.userId, c.get("user").id)))
      .returning();
    if (!row) throw notFound();
    return c.json(userFoodDto(row));
  });

  api.delete("/my-foods/:id", async (c) => {
    const deleted = await db
      .delete(userFoods)
      .where(and(eq(userFoods.id, c.req.param("id")), eq(userFoods.userId, c.get("user").id)))
      .returning({ id: userFoods.id });
    if (deleted.length === 0) throw notFound();
    return c.json({ ok: true });
  });

  // ---------- ฐานข้อมูลอาหาร ----------

  // ทั้งฐานข้อมูลอาหาร หน้าเว็บเก็บไว้ค้นหาตอนไม่มีเน็ต
  api.get("/foods", async (c) => c.json({ foods: (await db.select().from(foods).orderBy(asc(foods.name))).map(foodDto) }));

  api.get("/foods/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    // ฐานข้อมูลอาหารมีไม่กี่ร้อยแถว จึงโหลดทั้งหมดมาเทียบในหน่วยความจำ ซึ่งทนคำสะกดผิดได้โดยไม่ต้องเพิ่ม extension ในฐานข้อมูล
    const [rows, eaten] = await Promise.all([
      db.select().from(foods).orderBy(asc(foods.name), asc(foods.id)),
      db
        .select({ foodId: mealIngredients.foodId, n: sql<number>`count(*)::int` })
        .from(mealIngredients)
        .innerJoin(meals, eq(meals.id, mealIngredients.mealId))
        .where(
          and(
            eq(meals.userId, c.get("user").id),
            eq(mealIngredients.source, "food-catalog"),
            gte(meals.date, addDays(dateInZone(config.timeZone), -EATEN_WINDOW_DAYS)),
          ),
        )
        .groupBy(mealIngredients.foodId),
    ]);
    const counts = new Map(eaten.map((e) => [e.foodId, e.n]));
    const found = q ? searchFoods(rows, q, (f) => counts.get(f.id) ?? 0) : rows;
    return c.json({ foods: found.slice(0, 30).map(foodDto) });
  });
}
