import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { Sex } from "../../shared/calc";
import type { ExerciseKind, IngredientSource, MealType, ReminderMealType, Unit } from "../../shared/constants";
import type { GoalSettings } from "../../shared/schemas";
import type { AiScanIngredient } from "../../shared/scan-stats";

const userRef = () =>
  text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  sex: text("sex").$type<Sex>(),
  age: integer("age"),
  heightCm: real("height_cm"),
  goalKcal: integer("goal_kcal"),
  goalCarbG: real("goal_carb_g"),
  goalProteinG: real("goal_protein_g"),
  goalFatG: real("goal_fat_g"),
  goalSettings: text("goal_settings", { mode: "json" }).$type<GoalSettings>(),
  createdAt: integer("created_at").notNull(),
});

// id คือ sha256 ของ token ใน cookie ตัว token จริงไม่ถูกเก็บ
export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: userRef(),
  expiresAt: integer("expires_at").notNull(),
});

// วันละหนึ่งรายการต่อผู้ใช้ เก็บส่วนสูง ณ ตอนนั้นไว้ด้วย กราฟ BMI ย้อนหลังจึงไม่เพี้ยน
export const weightLogs = sqliteTable(
  "weight_logs",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    date: text("date").notNull(),
    weightKg: real("weight_kg").notNull(),
    heightCm: real("height_cm").notNull(),
  },
  (t) => [uniqueIndex("weight_logs_user_date").on(t.userId, t.date)],
);

export const meals = sqliteTable(
  "meals",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    name: text("name").notNull(),
    mealType: text("meal_type").$type<MealType>().notNull(),
    date: text("date").notNull(),
    imageId: text("image_id"),
    kcal: real("kcal").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("meals_user_date").on(t.userId, t.date)],
);

export const mealIngredients = sqliteTable(
  "meal_ingredients",
  {
    id: text("id").primaryKey(),
    mealId: text("meal_id")
      .notNull()
      .references(() => meals.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    amount: real("amount_g").notNull(),
    refAmount: real("ref_amount_g").notNull(),
    // g = amount และ refAmount เป็นกรัม, serving = เป็นจำนวนหน่วยบริโภค
    unit: text("unit").$type<Unit>().notNull().default("g"),
    refKcal: real("ref_kcal").notNull(),
    refCarbG: real("ref_carb_g"),
    refSugarG: real("ref_sugar_g"),
    refProteinG: real("ref_protein_g"),
    refFatG: real("ref_fat_g"),
    kcal: real("kcal").notNull(),
    carbG: real("carb_g"),
    sugarG: real("sugar_g"),
    proteinG: real("protein_g"),
    fatG: real("fat_g"),
    source: text("source").$type<IngredientSource>().notNull(),
    foodId: text("food_id"),
  },
  (t) => [index("meal_ingredients_meal").on(t.mealId)],
);

export const exercises = sqliteTable(
  "exercises",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    activity: text("activity").$type<ExerciseKind>().notNull(),
    minutes: integer("minutes").notNull(),
    weightKg: real("weight_kg"),
    kcal: real("kcal").notNull(),
    customKcal: integer("custom_kcal", { mode: "boolean" }).notNull().default(false),
    date: text("date").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("exercises_user_date").on(t.userId, t.date)],
);

// สารอาหารต่อ 100 กรัมเสมอ
export const foods = sqliteTable("foods", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  aliases: text("aliases", { mode: "json" }).$type<string[]>().notNull(),
  kcal: real("kcal").notNull(),
  carbG: real("carb_g").notNull(),
  sugarG: real("sugar_g").notNull(),
  proteinG: real("protein_g").notNull(),
  fatG: real("fat_g").notNull(),
  servingLabel: text("serving_label"),
  servingG: real("serving_g"),
  sourceNote: text("source_note").notNull(),
});

export const aiQuota = sqliteTable(
  "ai_quota",
  {
    userId: userRef(),
    day: text("day").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

export const userFoods = sqliteTable(
  "user_foods",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    name: text("name").notNull(),
    unit: text("unit").$type<Unit>().notNull().default("serving"),
    refAmount: real("ref_amount").notNull(),
    kcal: real("kcal").notNull(),
    carbG: real("carb_g"),
    sugarG: real("sugar_g"),
    proteinG: real("protein_g"),
    fatG: real("fat_g"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("user_foods_user").on(t.userId)],
);

// เก็บประวัติการเรียกที่ถูกจำกัดความถี่แยกตาม scope (เช่น login, ai)
export const rateLimitHits = sqliteTable(
  "rate_limit_hits",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    key: text("key").notNull(),
    ts: integer("ts").notNull(),
  },
  (t) => [index("rate_limit_hits_key_ts").on(t.key, t.ts), index("rate_limit_hits_ts").on(t.ts)],
);

// เก็บสถิติผลสแกน AI เทียบกับมื้อที่บันทึกจริง (ไม่เก็บรูปหรือ id ของมื้อ)
export const aiScans = sqliteTable(
  "ai_scans",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    createdAt: integer("created_at").notNull(),
    model: text("model").notNull(),
    hadDishHint: integer("had_dish_hint", { mode: "boolean" }).notNull(),
    aiDishName: text("ai_dish_name").notNull(),
    aiIngredients: text("ai_ingredients", { mode: "json" }).$type<AiScanIngredient[]>().notNull(),
    aiKcal: real("ai_kcal").notNull(),
    savedAt: integer("saved_at"),
    finalKcal: real("final_kcal"),
    dishChanged: integer("dish_changed", { mode: "boolean" }),
    kept: integer("kept"),
    amountChanged: integer("amount_changed"),
    removedNames: text("removed_names", { mode: "json" }).$type<string[]>(),
    addedNames: text("added_names", { mode: "json" }).$type<string[]>(),
  },
  (t) => [index("ai_scans_user_created").on(t.userId, t.createdAt)],
);

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("push_subscriptions_user").on(t.userId)],
);

export const mealReminders = sqliteTable(
  "meal_reminders",
  {
    userId: userRef(),
    mealType: text("meal_type").$type<ReminderMealType>().notNull(),
    time: text("time").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
    timeZone: text("time_zone").notNull(),
    lastSentDay: text("last_sent_day"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.mealType] })],
);

// แคชข้อมูลสินค้าจาก Open Food Facts ต่อ 100 g/ml (ไม่ผูกกับผู้ใช้)
export const barcodeProducts = sqliteTable("barcode_products", {
  code: text("code").primaryKey(),
  found: integer("found", { mode: "boolean" }).notNull(),
  name: text("name"),
  brand: text("brand"),
  kcal: real("kcal"),
  carbG: real("carb_g"),
  sugarG: real("sugar_g"),
  proteinG: real("protein_g"),
  fatG: real("fat_g"),
  servingG: real("serving_g"),
  packageG: real("package_g"),
  isLiquid: integer("is_liquid", { mode: "boolean" }).notNull().default(false),
  fetchedAt: integer("fetched_at").notNull(),
});

export type UserRow = typeof users.$inferSelect;
export type MealRow = typeof meals.$inferSelect;
export type IngredientRow = typeof mealIngredients.$inferSelect;
export type FoodRow = typeof foods.$inferSelect;
export type UserFoodRow = typeof userFoods.$inferSelect;
export type AiScanRow = typeof aiScans.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type MealReminderRow = typeof mealReminders.$inferSelect;
export type BarcodeProductRow = typeof barcodeProducts.$inferSelect;
