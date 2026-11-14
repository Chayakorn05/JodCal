// กฎตรวจข้อมูลชุดเดียว ใช้ร่วมกันทั้งหน้าเว็บและ API
import { z } from "zod";
import { ACTIVITY_LEVELS, EXERCISES, GOAL_MODES, INGREDIENT_SOURCES, LIMITS, MEAL_TYPES } from "./constants";
import type { DraftNutrients, GoalTargets, Nutrients, Sex } from "./calc";
import type { ActivityLevel, ExerciseKind, GoalMode, IngredientSource, MealType } from "./constants";
import { isValidDate } from "./dates";

z.config(z.locales.th());

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const num = (min: number, max: number) => z.number().min(min).max(max);

export const dateSchema = z.string().refine(isValidDate, "วันที่ไม่ถูกต้อง");
const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email("อีเมลไม่ถูกต้อง"));
const nameSchema = z.string().trim().min(1).max(80);
const weightSchema = num(20, 500);

export const registerSchema = z.object({
  email: emailSchema,
  password: z.string().min(8, "รหัสผ่านต้องยาว 8–128 ตัว").max(128, "รหัสผ่านต้องยาว 8–128 ตัว"),
  name: nameSchema,
});
export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });

export const profileSchema = z.object({
  name: nameSchema,
  sex: z.enum(["male", "female"]),
  age: z.number().int().min(1).max(120),
  heightCm: num(30, 250),
});

export const weightLogSchema = z.object({ date: dateSchema, weightKg: weightSchema });

const goalBase = {
  mode: z.enum(keys(GOAL_MODES)),
  activity: z.enum(keys(ACTIVITY_LEVELS)),
  targetWeightKg: weightSchema.nullable(),
};
export const goalSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("suggested"), ...goalBase }),
  z.object({
    source: z.literal("custom"),
    ...goalBase,
    kcal: z.number().int().min(LIMITS.goalKcalMin).max(LIMITS.goalKcalMax),
    carbG: num(0, 2500),
    proteinG: num(0, 2500),
    fatG: num(0, 1200),
  }),
]);

export const nutrientsSchema = z.object({
  kcal: num(0, 20000),
  carbG: num(0, 5000),
  sugarG: num(0, 5000),
  proteinG: num(0, 5000),
  fatG: num(0, 5000),
});

export const ingredientSchema = z.object({
  name: nameSchema,
  amountG: num(0.1, 5000),
  refAmountG: num(0.1, 5000),
  ref: nutrientsSchema,
  source: z.enum(INGREDIENT_SOURCES),
  foodId: z.string().max(40).nullable().default(null),
});

const ingredientsSchema = z.array(ingredientSchema).min(1).max(LIMITS.maxIngredients);
const mealTypeSchema = z.enum(keys(MEAL_TYPES));
export const imageIdSchema = z.string().regex(/^[a-f0-9]{32}$/);

export const mealSchema = z.object({
  name: nameSchema,
  mealType: mealTypeSchema,
  date: dateSchema,
  imageId: imageIdSchema.nullable().default(null),
  ingredients: ingredientsSchema,
});

export const favoriteSchema = z.object({
  name: nameSchema,
  mealType: mealTypeSchema,
  ingredients: ingredientsSchema,
});

export const exerciseSchema = z.object({
  activity: z.enum(keys(EXERCISES)),
  minutes: z.number().int().min(1).max(1440),
  date: dateSchema,
});

// base64 ของ JPEG ที่ย่อแล้ว (ไม่มี prefix data:)
const imageBase64Schema = z
  .string()
  .min(100)
  .max(Math.ceil((LIMITS.imageMaxBytes * 4) / 3) + 8)
  .regex(/^[A-Za-z0-9+/]+=*$/, "รูปไม่ถูกต้อง");

export const imageUploadSchema = z.object({ imageBase64: imageBase64Schema });
export const analyzeSchema = z.object({ imageBase64: imageBase64Schema, dishName: nameSchema.optional() });
export const estimateSchema = z.object({ name: nameSchema });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ProfileInput = z.infer<typeof profileSchema>;
export type WeightLogInput = z.infer<typeof weightLogSchema>;
export type GoalInput = z.infer<typeof goalSchema>;
export type IngredientInput = z.input<typeof ingredientSchema>;
export type MealInput = z.input<typeof mealSchema>;
export type FavoriteInput = z.input<typeof favoriteSchema>;
export type ExerciseInput = z.infer<typeof exerciseSchema>;

// ---------- รูปแบบข้อมูลที่ API ส่งกลับ ----------

export interface GoalSettings {
  source: "suggested" | "custom";
  mode: GoalMode;
  activity: ActivityLevel;
  targetWeightKg: number | null;
  /** ค่าร่างกาย ณ ตอนบันทึกเป้าหมาย ใช้เทียบว่าโปรไฟล์เปลี่ยนไปหรือยัง */
  snapshot: { sex: Sex | null; age: number | null; weightKg: number | null; heightCm: number | null };
  savedAt: number;
}

export interface Me {
  id: string;
  email: string;
  name: string;
  sex: Sex | null;
  age: number | null;
  heightCm: number | null;
  weightKg: number | null;
  bmi: number | null;
  goal: (GoalTargets & { settings: GoalSettings }) | null;
  aiEnabled: boolean;
}

export interface IngredientDto {
  name: string;
  amountG: number;
  refAmountG: number;
  ref: Nutrients;
  nutrients: Nutrients;
  source: IngredientSource;
  foodId: string | null;
}

export interface MealDto {
  id: string;
  name: string;
  mealType: MealType;
  date: string;
  imageId: string | null;
  totals: Nutrients;
  ingredients: IngredientDto[];
}

export interface ExerciseDto {
  id: string;
  activity: ExerciseKind;
  minutes: number;
  weightKg: number;
  kcal: number;
  date: string;
}

export interface WeightLogDto {
  id: string;
  date: string;
  weightKg: number;
  heightCm: number;
  bmi: number;
}

export interface FoodDto {
  id: string;
  name: string;
  aliases: string[];
  per100g: Nutrients;
  sourceNote: string;
}

export interface FavoriteDto {
  id: string;
  name: string;
  mealType: MealType;
  ingredients: IngredientInput[];
}

/** ส่วนประกอบที่ยังเป็นร่าง (จาก AI หรือฐานข้อมูล) สารอาหารอาจยังเป็น null */
export interface DraftIngredient {
  name: string;
  amountG: number;
  refAmountG: number;
  ref: DraftNutrients;
  source: IngredientSource;
  foodId: string | null;
}

export interface AnalyzeResult {
  dishName: string;
  ingredients: DraftIngredient[];
  quotaRemaining: number;
}

export interface DailySummary {
  date: string;
  meals: MealDto[];
  exercises: ExerciseDto[];
  totals: Nutrients;
  burnedKcal: number;
  goal: GoalTargets | null;
  /** เป้าหมาย − ที่กิน ไม่หักการออกกำลังกาย เพราะตัวคูณกิจกรรมรวมไว้แล้ว */
  remainingKcal: number | null;
}

export interface WeeklyDay {
  date: string;
  kcal: number;
  carbG: number;
  proteinG: number;
  fatG: number;
  burnedKcal: number;
}
