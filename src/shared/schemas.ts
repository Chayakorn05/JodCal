// กฎตรวจข้อมูลชุดเดียว ใช้ร่วมกันทั้งหน้าเว็บและ API
import { z } from "zod";
import { ACTIVITY_LEVELS, EXERCISES, GOAL_MODES, INGREDIENT_SOURCES, LIMITS, MEAL_TYPES, UNITS } from "./constants";
import { macrosFitKcal, type DraftNutrients, type GoalTargets, type Nutrients, type Sex, type Totals } from "./calc";
import type { ActivityLevel, ExerciseKind, GoalMode, IngredientSource, MealType, ReminderMealType, Unit } from "./constants";
import { isValidDate } from "./dates";

// CSP ของเว็บห้าม new Function จึงปิด JIT ของ zod ในเบราว์เซอร์ (ฝั่ง server ยังใช้ตามปกติ)
z.config({ ...z.locales.th(), jitless: "document" in globalThis });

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
  /** ต้องใส่เมื่อผู้ดูแลตั้ง SIGNUP_CODE ไว้ */
  inviteCode: z.string().trim().max(200).optional(),
});

/** ข้อมูลที่หน้าเข้าสู่ระบบต้องรู้ก่อนล็อกอิน */
export interface AuthConfigDto {
  inviteRequired: boolean;
}
export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8, "รหัสผ่านใหม่ต้องยาว 8–128 ตัว").max(128, "รหัสผ่านใหม่ต้องยาว 8–128 ตัว"),
});
export const deleteAccountSchema = z.object({
  currentPassword: z.string().min(1).max(128),
});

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
const macroGoal = z.number().int().min(0).max(2500);
export const goalSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("suggested"), ...goalBase }),
  z
    .object({
      source: z.literal("custom"),
      ...goalBase,
      kcal: z.number().int().min(LIMITS.goalKcalMin).max(LIMITS.goalKcalMax),
      /** ไม่ส่งมา = ระบบแบ่งคาร์บ โปรตีน ไขมันตามโหมดให้ */
      macros: z.object({ carbG: macroGoal, proteinG: macroGoal, fatG: macroGoal }).optional(),
    })
    .refine((g) => !g.macros || macrosFitKcal(g.kcal, g.macros), {
      path: ["macros"],
      message: "คาร์บ โปรตีน และไขมันรวมกันแล้วไม่ใกล้เป้าหมายพลังงาน",
    }),
]);

export const nutrientsSchema = z.object({
  kcal: num(0, 20000),
  carbG: num(0, 5000).nullable(),
  sugarG: num(0, 5000).nullable(),
  proteinG: num(0, 5000).nullable(),
  fatG: num(0, 5000).nullable(),
});

export const ingredientSchema = z.object({
  name: nameSchema,
  // ปริมาณที่กิน และปริมาณอ้างอิงของ ref อยู่ในหน่วยเดียวกัน (unit)
  amount: num(0.1, 5000),
  refAmount: num(0.1, 5000),
  unit: z.enum(UNITS).default("g"),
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
  scanId: z.string().max(64).nullable().optional(),
});

/** id มาจากหน้าเว็บ เพื่อให้ส่งซ้ำตอนเน็ตไม่ดีแล้วได้มื้อเดียว */
export const createMealSchema = mealSchema.extend({ id: z.uuid().optional() });

export const exerciseSchema = z.object({
  activity: z.enum(keys(EXERCISES)),
  minutes: z.number().int().min(1).max(1440),
  date: dateSchema,
  kcal: num(1, 20000).nullable().optional(),
});

export const userFoodSchema = z.object({
  name: nameSchema,
  unit: z.enum(UNITS).default("serving"),
  refAmount: num(0.1, 5000),
  ref: nutrientsSchema.refine((n) => n.kcal > 0, "พลังงานต้องมากกว่า 0"),
});

export const copyMealsSchema = z.object({
  fromDate: dateSchema,
  toDate: dateSchema,
  mealType: mealTypeSchema.optional(),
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

// ---------- Web Push และแจ้งเตือนมื้ออาหาร ----------

const ALLOWED_PUSH_SUFFIXES = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"] as const;

export function isAllowedPushEndpoint(raw: string): boolean {
  if (!raw || raw.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  if (url.port !== "") return false;
  const host = url.hostname.toLowerCase();
  if (host === "fcm.googleapis.com") return true;
  return ALLOWED_PUSH_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

function decodeBase64UrlLength(s: string): number | null {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  try {
    const padded = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
    return atob(padded).length;
  } catch {
    return null;
  }
}

export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 100) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().trim().min(1).max(2048).refine(isAllowedPushEndpoint, "ปลายทางแจ้งเตือนไม่ถูกต้องหรือไม่อนุญาต"),
  keys: z.object({
    p256dh: z.string().refine((s) => decodeBase64UrlLength(s) === 65, "คีย์ p256dh ไม่ถูกต้อง"),
    auth: z.string().refine((s) => decodeBase64UrlLength(s) === 16, "คีย์ auth ไม่ถูกต้อง"),
  }),
});

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().trim().min(1).max(2048),
});

export const reminderMealTypeSchema = z.enum(["breakfast", "lunch", "dinner"]);
export const reminderTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "เวลาต้องอยู่ในรูปแบบ HH:MM");

export const pushReminderItemSchema = z.object({
  mealType: reminderMealTypeSchema,
  time: reminderTimeSchema,
  enabled: z.boolean(),
});

export const pushRemindersSchema = z.object({
  timeZone: z.string().trim().min(1).max(100).refine(isValidTimeZone, "เขตเวลาไม่ถูกต้อง"),
  reminders: z
    .array(pushReminderItemSchema)
    .min(1)
    .max(3)
    .refine((items) => new Set(items.map((i) => i.mealType)).size === items.length, "มีมื้ออาหารซ้ำกัน"),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ProfileInput = z.infer<typeof profileSchema>;
export type WeightLogInput = z.infer<typeof weightLogSchema>;
export type GoalInput = z.infer<typeof goalSchema>;
export type IngredientInput = z.input<typeof ingredientSchema>;
export type MealInput = z.input<typeof mealSchema>;
export type ExerciseInput = z.infer<typeof exerciseSchema>;
export type UserFoodInput = z.input<typeof userFoodSchema>;
export type CopyMealsInput = z.infer<typeof copyMealsSchema>;
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;
export type PushRemindersInput = z.infer<typeof pushRemindersSchema>;

// ---------- รูปแบบข้อมูลที่ API ส่งกลับ ----------

export interface GoalSettings {
  source: "suggested" | "custom";
  mode: GoalMode;
  activity: ActivityLevel;
  targetWeightKg: number | null;
  /** ผู้ใช้กำหนดคาร์บ โปรตีน ไขมันเอง (เป้าหมายที่บันทึกก่อนมีตัวเลือกนี้จะไม่มีฟิลด์) */
  customMacros?: boolean;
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

/** หน่วยบริโภคตามธรรมชาติ เช่น 1 ฟอง ประมาณ 50 กรัม (ค่าโดยประมาณ) */
export interface ServingInfo {
  label: string;
  grams: number;
}

export interface IngredientDto {
  name: string;
  amount: number;
  refAmount: number;
  unit: Unit;
  ref: Nutrients;
  nutrients: Nutrients;
  source: IngredientSource;
  foodId: string | null;
  serving: ServingInfo | null;
  packageG?: number | null;
  isLiquid?: boolean;
}

export interface MealDto {
  id: string;
  name: string;
  mealType: MealType;
  date: string;
  imageId: string | null;
  totals: Totals;
  ingredients: IngredientDto[];
}

/** มื้อที่บันทึกซ้ำบ่อย: meal คือครั้งล่าสุด count คือจำนวนครั้งที่เคยบันทึกชื่อนี้ */
export interface FrequentMeal {
  meal: MealDto;
  count: number;
}

export interface ExerciseDto {
  id: string;
  activity: ExerciseKind;
  minutes: number;
  weightKg: number | null;
  kcal: number;
  customKcal: boolean;
  date: string;
}

export interface UserFoodDto {
  id: string;
  name: string;
  unit: Unit;
  refAmount: number;
  ref: Nutrients;
}

export interface CopyMealsResult {
  copied: number;
  meals: MealDto[];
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
  /** หน่วยบริโภคตามธรรมชาติ เช่น 1 ฟอง ประมาณ 50 กรัม (ค่าโดยประมาณ) */
  serving: ServingInfo | null;
  sourceNote: string;
}

/** ส่วนประกอบที่ยังเป็นร่าง (จาก AI หรือฐานข้อมูล) สารอาหารอาจยังเป็น null */
export interface DraftIngredient {
  name: string;
  amount: number;
  refAmount: number;
  unit: Unit;
  ref: DraftNutrients;
  source: IngredientSource;
  foodId: string | null;
  serving: ServingInfo | null;
  packageG?: number | null;
  isLiquid?: boolean;
  /** ที่มาของค่า มีเฉพาะตอนเลือกจากฐานข้อมูลอาหาร (มื้อเก่าอาจใช้ค่ารุ่นก่อน จึงไม่ใส่ให้) */
  sourceNote?: string;
}

export interface BarcodeProductDto {
  code: string;
  name: string | null;
  brand: string | null;
  per100g: DraftNutrients;
  servingG: number | null;
  packageG: number | null;
  isLiquid: boolean;
}

export type BarcodeLookupResult = { found: false; code: string } | { found: true; product: BarcodeProductDto };

export interface AnalyzeResult {
  scanId: string | null;
  dishName: string;
  ingredients: DraftIngredient[];
  quotaRemaining: number;
}

export interface AiQuotaDto {
  used: number;
  limit: number;
  remaining: number;
}

export interface EstimateResult {
  ingredient: DraftIngredient;
  quotaRemaining?: number;
}

export interface DailySummary {
  date: string;
  meals: MealDto[];
  exercises: ExerciseDto[];
  totals: Totals;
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

export interface RangeSummary {
  days: WeeklyDay[];
  /** ช่วงก่อนหน้าที่ยาวเท่ากัน */
  previous: WeeklyDay[];
}

export interface MealReminderDto {
  mealType: ReminderMealType;
  time: string;
  enabled: boolean;
}

export interface PushSettingsDto {
  publicKey: string;
  timeZone: string;
  reminders: MealReminderDto[];
}

export interface PushTestResult {
  sent: number;
  failed: number;
}
