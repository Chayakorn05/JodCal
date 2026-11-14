import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { Sex } from "../../shared/calc";
import type { ExerciseKind, IngredientSource, MealType } from "../../shared/constants";
import type { GoalSettings, IngredientInput } from "../../shared/schemas";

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
    amountG: real("amount_g").notNull(),
    refAmountG: real("ref_amount_g").notNull(),
    refKcal: real("ref_kcal").notNull(),
    refCarbG: real("ref_carb_g").notNull(),
    refSugarG: real("ref_sugar_g").notNull(),
    refProteinG: real("ref_protein_g").notNull(),
    refFatG: real("ref_fat_g").notNull(),
    kcal: real("kcal").notNull(),
    carbG: real("carb_g").notNull(),
    sugarG: real("sugar_g").notNull(),
    proteinG: real("protein_g").notNull(),
    fatG: real("fat_g").notNull(),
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
    weightKg: real("weight_kg").notNull(),
    kcal: real("kcal").notNull(),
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
  sourceNote: text("source_note").notNull(),
});

export const favorites = sqliteTable(
  "favorites",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    name: text("name").notNull(),
    mealType: text("meal_type").$type<MealType>().notNull(),
    ingredients: text("ingredients", { mode: "json" }).$type<IngredientInput[]>().notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("favorites_user").on(t.userId)],
);

export const aiQuota = sqliteTable(
  "ai_quota",
  {
    userId: userRef(),
    day: text("day").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

export type UserRow = typeof users.$inferSelect;
export type MealRow = typeof meals.$inferSelect;
export type IngredientRow = typeof mealIngredients.$inferSelect;
export type FoodRow = typeof foods.$inferSelect;
