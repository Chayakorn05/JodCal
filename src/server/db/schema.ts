import {
  bigint,
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { Sex } from "../../shared/calc";
import type { ExerciseKind, IngredientSource, MealType, ReminderMealType, Unit } from "../../shared/constants";
import type { GoalSettings } from "../../shared/schemas";
import type { AiScanIngredient } from "../../shared/scan-stats";

// แยกตารางทั้งหมดไว้ใน schema "jodcal" เพื่อไม่ให้ปะปนกับ schema "public" ที่ Supabase เปิดผ่าน Data API
export const jodcal = pgSchema("jodcal");

const userRef = () =>
  text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

export const users = jodcal.table("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  sex: text("sex").$type<Sex>(),
  age: integer("age"),
  heightCm: doublePrecision("height_cm"),
  goalKcal: integer("goal_kcal"),
  goalCarbG: doublePrecision("goal_carb_g"),
  goalProteinG: doublePrecision("goal_protein_g"),
  goalFatG: doublePrecision("goal_fat_g"),
  goalSettings: jsonb("goal_settings").$type<GoalSettings>(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
});

// id คือ sha256 ของ token ใน cookie ตัว token จริงไม่ถูกเก็บ
export const sessions = jodcal.table("sessions", {
  id: text("id").primaryKey(),
  userId: userRef(),
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
});

// วันละหนึ่งรายการต่อผู้ใช้ เก็บส่วนสูง ณ ตอนนั้นไว้ด้วย กราฟ BMI ย้อนหลังจึงไม่เพี้ยน
export const weightLogs = jodcal.table(
  "weight_logs",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    date: text("date").notNull(),
    weightKg: doublePrecision("weight_kg").notNull(),
    heightCm: doublePrecision("height_cm").notNull(),
  },
  (t) => [uniqueIndex("weight_logs_user_date").on(t.userId, t.date)],
);

// แหล่งความจริงว่ารูปเป็นของใคร (ตัวไฟล์เก็บแยกใน ImageStore)
export const images = jodcal.table(
  "images",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("images_user_created").on(t.userId, t.createdAt)],
);

export const meals = jodcal.table(
  "meals",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    name: text("name").notNull(),
    mealType: text("meal_type").$type<MealType>().notNull(),
    date: text("date").notNull(),
    imageId: text("image_id"),
    kcal: doublePrecision("kcal").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("meals_user_date").on(t.userId, t.date)],
);

export const mealIngredients = jodcal.table(
  "meal_ingredients",
  {
    id: text("id").primaryKey(),
    mealId: text("meal_id")
      .notNull()
      .references(() => meals.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    amount: doublePrecision("amount_g").notNull(),
    refAmount: doublePrecision("ref_amount_g").notNull(),
    // g = amount และ refAmount เป็นกรัม, serving = เป็นจำนวนหน่วยบริโภค
    unit: text("unit").$type<Unit>().notNull().default("g"),
    refKcal: doublePrecision("ref_kcal").notNull(),
    refCarbG: doublePrecision("ref_carb_g"),
    refSugarG: doublePrecision("ref_sugar_g"),
    refProteinG: doublePrecision("ref_protein_g"),
    refFatG: doublePrecision("ref_fat_g"),
    kcal: doublePrecision("kcal").notNull(),
    carbG: doublePrecision("carb_g"),
    sugarG: doublePrecision("sugar_g"),
    proteinG: doublePrecision("protein_g"),
    fatG: doublePrecision("fat_g"),
    source: text("source").$type<IngredientSource>().notNull(),
    foodId: text("food_id"),
  },
  (t) => [index("meal_ingredients_meal").on(t.mealId)],
);

export const exercises = jodcal.table(
  "exercises",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    activity: text("activity").$type<ExerciseKind>().notNull(),
    minutes: integer("minutes").notNull(),
    weightKg: doublePrecision("weight_kg"),
    kcal: doublePrecision("kcal").notNull(),
    customKcal: boolean("custom_kcal").notNull().default(false),
    date: text("date").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("exercises_user_date").on(t.userId, t.date)],
);

// สารอาหารต่อ 100 กรัมเสมอ
export const foods = jodcal.table("foods", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  aliases: jsonb("aliases").$type<string[]>().notNull(),
  kcal: doublePrecision("kcal").notNull(),
  carbG: doublePrecision("carb_g").notNull(),
  sugarG: doublePrecision("sugar_g").notNull(),
  proteinG: doublePrecision("protein_g").notNull(),
  fatG: doublePrecision("fat_g").notNull(),
  servingLabel: text("serving_label"),
  servingG: doublePrecision("serving_g"),
  sourceNote: text("source_note").notNull(),
});

export const aiQuota = jodcal.table(
  "ai_quota",
  {
    userId: userRef(),
    day: text("day").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

export const userFoods = jodcal.table(
  "user_foods",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    name: text("name").notNull(),
    unit: text("unit").$type<Unit>().notNull().default("serving"),
    refAmount: doublePrecision("ref_amount").notNull(),
    kcal: doublePrecision("kcal").notNull(),
    carbG: doublePrecision("carb_g"),
    sugarG: doublePrecision("sugar_g"),
    proteinG: doublePrecision("protein_g"),
    fatG: doublePrecision("fat_g"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("user_foods_user").on(t.userId)],
);

// เก็บประวัติการเรียกที่ถูกจำกัดความถี่แยกตาม scope (เช่น login, ai)
export const rateLimitHits = jodcal.table(
  "rate_limit_hits",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    key: text("key").notNull(),
    ts: bigint("ts", { mode: "number" }).notNull(),
  },
  (t) => [index("rate_limit_hits_key_ts").on(t.key, t.ts), index("rate_limit_hits_ts").on(t.ts)],
);

// เก็บสถิติผลสแกน AI เทียบกับมื้อที่บันทึกจริง (ไม่เก็บรูปหรือ id ของมื้อ)
export const aiScans = jodcal.table(
  "ai_scans",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    model: text("model").notNull(),
    hadDishHint: boolean("had_dish_hint").notNull(),
    aiDishName: text("ai_dish_name").notNull(),
    aiIngredients: jsonb("ai_ingredients").$type<AiScanIngredient[]>().notNull(),
    aiKcal: doublePrecision("ai_kcal").notNull(),
    savedAt: bigint("saved_at", { mode: "number" }),
    finalKcal: doublePrecision("final_kcal"),
    dishChanged: boolean("dish_changed"),
    kept: integer("kept"),
    amountChanged: integer("amount_changed"),
    removedNames: jsonb("removed_names").$type<string[]>(),
    addedNames: jsonb("added_names").$type<string[]>(),
  },
  (t) => [index("ai_scans_user_created").on(t.userId, t.createdAt)],
);

export const pushSubscriptions = jodcal.table(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("push_subscriptions_user").on(t.userId)],
);

export const mealReminders = jodcal.table(
  "meal_reminders",
  {
    userId: userRef(),
    mealType: text("meal_type").$type<ReminderMealType>().notNull(),
    time: text("time").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    timeZone: text("time_zone").notNull(),
    lastSentDay: text("last_sent_day"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.mealType] })],
);

// แคชข้อมูลสินค้าจาก Open Food Facts ต่อ 100 g/ml (ไม่ผูกกับผู้ใช้)
export const barcodeProducts = jodcal.table("barcode_products", {
  code: text("code").primaryKey(),
  found: boolean("found").notNull(),
  name: text("name"),
  brand: text("brand"),
  kcal: doublePrecision("kcal"),
  carbG: doublePrecision("carb_g"),
  sugarG: doublePrecision("sugar_g"),
  proteinG: doublePrecision("protein_g"),
  fatG: doublePrecision("fat_g"),
  servingG: doublePrecision("serving_g"),
  packageG: doublePrecision("package_g"),
  isLiquid: boolean("is_liquid").notNull().default(false),
  fetchedAt: bigint("fetched_at", { mode: "number" }).notNull(),
});

// ค่าตั้งค่าระดับแอป (เช่น คู่คีย์ VAPID สำหรับ Web Push)
export const appSettings = jodcal.table("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});

export type UserRow = typeof users.$inferSelect;
export type ImageRow = typeof images.$inferSelect;
export type MealRow = typeof meals.$inferSelect;
export type IngredientRow = typeof mealIngredients.$inferSelect;
export type FoodRow = typeof foods.$inferSelect;
export type UserFoodRow = typeof userFoods.$inferSelect;
export type AiScanRow = typeof aiScans.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type MealReminderRow = typeof mealReminders.$inferSelect;
export type BarcodeProductRow = typeof barcodeProducts.$inferSelect;
export type AppSettingRow = typeof appSettings.$inferSelect;
