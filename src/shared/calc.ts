// สูตรคำนวณชุดเดียว หน้าเว็บใช้แสดงตัวอย่าง ส่วนค่าที่บันทึกจริง server คำนวณใหม่เสมอ
import {
  ACTIVITY_LEVELS,
  GOAL_MODES,
  KCAL_PER_GRAM,
  LIMITS,
  NUTRIENT_KEYS,
  type ActivityLevel,
  type GoalMode,
} from "./constants";

export type Sex = "male" | "female";

export interface Nutrients {
  kcal: number;
  carbG: number;
  sugarG: number;
  proteinG: number;
  fatG: number;
}

/** สารอาหารที่ยังไม่รู้ค่าเก็บเป็น null ไม่เดาเป็น 0 (ใช้กับร่างก่อนบันทึกเท่านั้น) */
export type DraftNutrients = { [K in keyof Nutrients]: number | null };

export function round(n: number, digits = 0): number {
  const f = 10 ** digits;
  return Math.round((n + Number.EPSILON) * f) / f;
}

export function bmi(weightKg: number, heightCm: number): number {
  const m = heightCm / 100;
  return round(weightKg / (m * m), 1);
}

export interface BodyInput {
  sex: Sex;
  age: number;
  weightKg: number;
  heightCm: number;
}

/** พลังงานขณะพัก (Mifflin-St Jeor) */
export function bmr({ sex, age, weightKg, heightCm }: BodyInput): number {
  return 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === "male" ? 5 : -161);
}

export function tdee(body: BodyInput, activity: ActivityLevel): number {
  return bmr(body) * ACTIVITY_LEVELS[activity].factor;
}

export interface GoalTargets {
  kcal: number;
  carbG: number;
  proteinG: number;
  fatG: number;
}

export function macrosFromKcal(kcal: number, mode: GoalMode): GoalTargets {
  const m = GOAL_MODES[mode];
  return {
    kcal,
    carbG: round((kcal * m.carbPct) / 100 / KCAL_PER_GRAM.carb),
    proteinG: round((kcal * m.proteinPct) / 100 / KCAL_PER_GRAM.protein),
    fatG: round((kcal * m.fatPct) / 100 / KCAL_PER_GRAM.fat),
  };
}

export type GoalBlockReason = "under-18" | "bmi-too-low" | "target-bmi-too-low";

export const GOAL_BLOCK_MESSAGES: Record<GoalBlockReason, string> = {
  "under-18": "ระบบไม่ประมาณเป้าหมายให้ผู้ที่อายุต่ำกว่า 18 ปี",
  "bmi-too-low": "BMI ปัจจุบันต่ำกว่า 18.5 จึงใช้โหมดลดน้ำหนักไม่ได้",
  "target-bmi-too-low": "น้ำหนักเป้าหมายทำให้ BMI ต่ำกว่า 18.5 จึงใช้โหมดลดน้ำหนักไม่ได้",
};

/** ข้อห้ามของโหมดลดน้ำหนัก ใช้ทั้งกับค่าที่ระบบแนะนำและค่าที่กรอกเอง */
export function loseModeBlock(
  mode: GoalMode,
  weightKg: number | null,
  heightCm: number | null,
  targetWeightKg: number | null,
): GoalBlockReason | null {
  if (mode !== "lose" || heightCm == null) return null;
  if (weightKg != null && bmi(weightKg, heightCm) < LIMITS.minHealthyBmi) return "bmi-too-low";
  if (targetWeightKg != null && bmi(targetWeightKg, heightCm) < LIMITS.minHealthyBmi)
    return "target-bmi-too-low";
  return null;
}

export type GoalSuggestion =
  | { ok: true; targets: GoalTargets }
  | { ok: false; reason: GoalBlockReason };

export function suggestGoal(
  body: BodyInput,
  activity: ActivityLevel,
  mode: GoalMode,
  targetWeightKg: number | null,
): GoalSuggestion {
  if (body.age < LIMITS.minAgeForEstimate) return { ok: false, reason: "under-18" };
  const block = loseModeBlock(mode, body.weightKg, body.heightCm, targetWeightKg);
  if (block) return { ok: false, reason: block };
  const raw = round(tdee(body, activity) * GOAL_MODES[mode].factor);
  const kcal = Math.min(LIMITS.goalKcalMax, Math.max(LIMITS.goalKcalMin, raw));
  return { ok: true, targets: macrosFromKcal(kcal, mode) };
}

/** สารอาหารจริง = สารอาหารอ้างอิง × (ปริมาณที่กิน ÷ ปริมาณอ้างอิง) ค่า null คงเป็น null */
export function scaleNutrients<T extends DraftNutrients>(ref: T, refAmountG: number, amountG: number): T {
  const out = {} as Record<string, number | null>;
  for (const k of NUTRIENT_KEYS) {
    const v = ref[k];
    out[k] = v == null ? null : round((v * amountG) / refAmountG, 2);
  }
  return out as T;
}

export function sumNutrients(list: Nutrients[]): Nutrients {
  const total: Nutrients = { kcal: 0, carbG: 0, sugarG: 0, proteinG: 0, fatG: 0 };
  for (const n of list) for (const k of NUTRIENT_KEYS) total[k] += n[k];
  for (const k of NUTRIENT_KEYS) total[k] = round(total[k], 2);
  return total;
}

export function isComplete(n: DraftNutrients): n is Nutrients {
  return NUTRIENT_KEYS.every((k) => n[k] != null);
}

/** พลังงานที่เผา = MET × 3.5 × น้ำหนัก ÷ 200 × นาที */
export function exerciseKcal(met: number, weightKg: number, minutes: number): number {
  return round(((met * 3.5 * weightKg) / 200) * minutes);
}
