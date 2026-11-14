import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { scaleNutrients, sumNutrients, type Nutrients } from "../../shared/calc";
import { LIMITS } from "../../shared/constants";
import {
  favoriteSchema,
  imageIdSchema,
  imageUploadSchema,
  mealSchema,
  type FavoriteDto,
  type FoodDto,
  type IngredientDto,
  type MealDto,
} from "../../shared/schemas";
import type { z } from "zod";
import type { Db } from "../db/client";
import { favorites, foods, mealIngredients, meals, type FoodRow, type IngredientRow, type MealRow } from "../db/schema";
import { assertLoggableDate, dateQuery, HttpError, notFound, parseBody, type AppEnv, type Deps } from "../http";

type MealData = z.output<typeof mealSchema>;

const per100g = (f: FoodRow): Nutrients => ({
  kcal: f.kcal,
  carbG: f.carbG,
  sugarG: f.sugarG,
  proteinG: f.proteinG,
  fatG: f.fatG,
});

export const foodDto = (f: FoodRow): FoodDto => ({
  id: f.id,
  name: f.name,
  aliases: f.aliases,
  per100g: per100g(f),
  sourceNote: f.sourceNote,
});

const aliasMatches = (q: string) =>
  sql`EXISTS (SELECT 1 FROM json_each(${foods.aliases}) WHERE lower(value) = ${q.toLowerCase()})`;

/** จับคู่แบบตรงตัวกับชื่อหรือ alias */
export function findExactFoods(db: Db, name: string): FoodRow[] {
  const q = name.trim();
  return db
    .select()
    .from(foods)
    .where(or(sql`lower(${foods.name}) = ${q.toLowerCase()}`, aliasMatches(q)))
    .all();
}

const ingredientDto = (r: IngredientRow): IngredientDto => ({
  name: r.name,
  amountG: r.amountG,
  refAmountG: r.refAmountG,
  ref: { kcal: r.refKcal, carbG: r.refCarbG, sugarG: r.refSugarG, proteinG: r.refProteinG, fatG: r.refFatG },
  nutrients: { kcal: r.kcal, carbG: r.carbG, sugarG: r.sugarG, proteinG: r.proteinG, fatG: r.fatG },
  source: r.source,
  foodId: r.foodId,
});

export function loadMeals(db: Db, rows: MealRow[]): MealDto[] {
  if (rows.length === 0) return [];
  const parts = db
    .select()
    .from(mealIngredients)
    .where(inArray(mealIngredients.mealId, rows.map((m) => m.id)))
    .orderBy(asc(mealIngredients.position))
    .all();
  return rows.map((m) => {
    const ingredients = parts.filter((p) => p.mealId === m.id).map(ingredientDto);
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
      let { ref, refAmountG } = ing;
      if (ing.source === "food-catalog") {
        const food = ing.foodId ? db.select().from(foods).where(eq(foods.id, ing.foodId)).get() : undefined;
        if (!food) throw new HttpError(400, "food-not-found", `ไม่พบ "${ing.name}" ในฐานข้อมูลอาหาร`);
        ref = per100g(food);
        refAmountG = 100;
      }
      const n = scaleNutrients(ref, refAmountG, ing.amountG);
      return {
        id: randomUUID(),
        mealId,
        position,
        name: ing.name,
        amountG: ing.amountG,
        refAmountG,
        refKcal: ref.kcal,
        refCarbG: ref.carbG,
        refSugarG: ref.sugarG,
        refProteinG: ref.proteinG,
        refFatG: ref.fatG,
        ...n,
        source: ing.source,
        foodId: ing.source === "food-catalog" ? ing.foodId : null,
      };
    });
    const kcal = sumNutrients(rows).kcal;
    if (kcal <= 0) throw new HttpError(400, "zero-energy", "พลังงานรวมของมื้อเป็น 0 จึงบันทึกไม่ได้");
    return { rows, kcal };
  };

  const checkMeal = (userId: string, input: MealData) => {
    assertLoggableDate(input.date);
    if (input.imageId && !existsSync(imagePath(userId, input.imageId)))
      throw new HttpError(400, "image-not-found", "ไม่พบรูปที่แนบ กรุณาแนบใหม่");
  };

  const ownMeal = (userId: string, id: string) =>
    db.select().from(meals).where(and(eq(meals.id, id), eq(meals.userId, userId))).get();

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
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const rows = db
      .select()
      .from(meals)
      .where(and(eq(meals.userId, c.get("user").id), q ? sql`${meals.name} LIKE ${like} ESCAPE '\\'` : undefined))
      .orderBy(desc(meals.date), desc(meals.createdAt))
      .limit(size + 1)
      .offset((page - 1) * size)
      .all();
    return c.json({ meals: loadMeals(db, rows.slice(0, size)), hasMore: rows.length > size });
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
    return c.json(loadMeals(db, [meal])[0], 201);
  });

  api.put("/meals/:id", async (c) => {
    const input = await parseBody(c, mealSchema);
    const userId = c.get("user").id;
    const old = ownMeal(userId, c.req.param("id"));
    if (!old) throw notFound();
    checkMeal(userId, input);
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

  // ---------- ฐานข้อมูลอาหาร ----------

  api.get("/foods/search", (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const rows = db
      .select()
      .from(foods)
      .where(q ? or(sql`${foods.name} LIKE ${like} ESCAPE '\\'`, aliasMatches(q)) : undefined)
      .orderBy(asc(foods.name))
      .limit(30)
      .all();
    return c.json({ foods: rows.map(foodDto) });
  });

  // ---------- เมนูโปรด: เก็บที่ server จึงซิงก์ข้ามเครื่อง และรับส่วนประกอบได้ทุกแหล่งที่มา ----------

  const listFavorites = (userId: string): FavoriteDto[] =>
    db
      .select()
      .from(favorites)
      .where(eq(favorites.userId, userId))
      .orderBy(desc(favorites.createdAt))
      .all()
      .map((f) => ({ id: f.id, name: f.name, mealType: f.mealType, ingredients: f.ingredients }));

  api.get("/favorites", (c) => c.json({ favorites: listFavorites(c.get("user").id) }));

  api.post("/favorites", async (c) => {
    const input = await parseBody(c, favoriteSchema);
    const userId = c.get("user").id;
    if (listFavorites(userId).length >= LIMITS.maxFavorites)
      throw new HttpError(400, "favorites-full", `เก็บเมนูโปรดได้สูงสุด ${LIMITS.maxFavorites} รายการ`);
    db.insert(favorites).values({ id: randomUUID(), userId, ...input, createdAt: Date.now() }).run();
    return c.json({ favorites: listFavorites(userId) }, 201);
  });

  api.delete("/favorites/:id", (c) => {
    const userId = c.get("user").id;
    const res = db
      .delete(favorites)
      .where(and(eq(favorites.id, c.req.param("id")), eq(favorites.userId, userId)))
      .run();
    if (res.changes === 0) throw notFound();
    return c.json({ favorites: listFavorites(userId) });
  });
}
