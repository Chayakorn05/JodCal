// ค่าคงที่ที่ใช้ร่วมกันทั้งหน้าเว็บและ API

export const ACTIVITY_LEVELS = {
  low: { label: "น้อย", factor: 1.4 },
  moderate: { label: "ปานกลาง", factor: 1.6 },
  high: { label: "มาก", factor: 1.8 },
} as const;
export type ActivityLevel = keyof typeof ACTIVITY_LEVELS;

export const GOAL_MODES = {
  maintain: { label: "รักษาน้ำหนัก", factor: 1, carbPct: 50, proteinPct: 20, fatPct: 30 },
  lose: { label: "ลดน้ำหนัก", factor: 0.9, carbPct: 45, proteinPct: 25, fatPct: 30 },
  gain: { label: "เพิ่มกล้ามเนื้อ", factor: 1.05, carbPct: 45, proteinPct: 25, fatPct: 30 },
} as const;
export type GoalMode = keyof typeof GOAL_MODES;

export const EXERCISES = {
  brisk_walk: { label: "เดินเร็ว", met: 3.5 },
  run: { label: "วิ่ง", met: 8.3 },
  cycling: { label: "ปั่นจักรยาน", met: 7.5 },
  yoga: { label: "โยคะ", met: 2.5 },
  weights: { label: "เวทเทรนนิ่ง", met: 6 },
  swimming: { label: "ว่ายน้ำ", met: 7 },
  badminton: { label: "แบดมินตัน", met: 5.5 },
  hiit: { label: "HIIT / คาร์ดิโอหนัก", met: 8 },
  football: { label: "ฟุตบอล / บาสเกตบอล", met: 7 },
  pilates: { label: "พิลาทิส / ยืดเหยียด", met: 3 },
  other: { label: "อื่นๆ", met: 4 },
} as const;
export type ExerciseKind = keyof typeof EXERCISES;

export const MEAL_TYPES = {
  breakfast: "เช้า",
  lunch: "กลางวัน",
  dinner: "เย็น",
  snack: "ของว่าง",
} as const;
export type MealType = keyof typeof MEAL_TYPES;

export const REMINDER_MEALS = [
  { mealType: "breakfast", label: "มื้อเช้า", defaultTime: "07:00" },
  { mealType: "lunch", label: "มื้อกลางวัน", defaultTime: "12:00" },
  { mealType: "dinner", label: "มื้อเย็น", defaultTime: "18:00" },
] as const;
export type ReminderMealType = (typeof REMINDER_MEALS)[number]["mealType"];

export const INGREDIENT_SOURCES = ["food-catalog", "barcode", "ai-estimate", "manual"] as const;
export type IngredientSource = (typeof INGREDIENT_SOURCES)[number];

export const SOURCE_LABELS: Record<IngredientSource, string> = {
  "food-catalog": "ฐานข้อมูล",
  barcode: "บาร์โค้ด",
  "ai-estimate": "AI ประมาณ",
  manual: "กรอกเอง",
};

export const NUTRIENT_KEYS = ["kcal", "carbG", "sugarG", "proteinG", "fatG"] as const;
export type NutrientKey = (typeof NUTRIENT_KEYS)[number];

export const NUTRIENT_LABELS: Record<NutrientKey, string> = {
  kcal: "พลังงาน",
  carbG: "คาร์บ",
  sugarG: "น้ำตาล",
  proteinG: "โปรตีน",
  fatG: "ไขมัน",
};

export const LIMITS = {
  goalKcalMin: 1000,
  goalKcalMax: 10000,
  minHealthyBmi: 18.5,
  minAgeForEstimate: 18,
  maxIngredients: 20,
  maxUserFoods: 200,
  maxMealsPerDay: 50,
  /** สูงกว่านี้มักเป็นการใส่หน่วยผิด เช่น 500 จานแทน 500 กรัม */
  mealKcalMax: 20000,
  historyDays: 366,
  imageMaxBytes: 300 * 1024,
  imageMaxSide: 768,
  imageTargetBytes: 200 * 1024,
} as const;

export const UNITS = ["g", "serving"] as const;
/** g = ปริมาณเป็นกรัม, serving = ปริมาณเป็นจำนวนหน่วยบริโภค (เช่น 1 จาน 1 ซอง) */
export type Unit = (typeof UNITS)[number];

export const KCAL_PER_GRAM = { carb: 4, protein: 4, fat: 9 } as const;
