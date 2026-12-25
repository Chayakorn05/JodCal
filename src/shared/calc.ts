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

/** พลังงานต้องมีเสมอ สารอาหารอื่นที่ไม่รู้เก็บเป็น null ไม่เดาเป็น 0 */
export interface Nutrients {
  kcal: number;
  carbG: number | null;
  sugarG: number | null;
  proteinG: number | null;
  fatG: number | null;
}

/** ร่างก่อนบันทึก: พลังงานก็อาจยังไม่รู้ */
export type DraftNutrients = { [K in keyof Nutrients]: number | null };

/** ผลรวม: ค่าที่ไม่รู้นับเป็น 0 และ partial บอกว่าคาร์บ โปรตีน หรือไขมันมีข้อมูลไม่ครบ */
export interface Totals {
  kcal: number;
  carbG: number;
  sugarG: number;
  proteinG: number;
  fatG: number;
  partial: boolean;
}

export function round(n: number, digits = 0): number {
  const f = 10 ** digits;
  return Math.round((n + Number.EPSILON) * f) / f;
}

export function bmi(weightKg: number, heightCm: number): number {
  const m = heightCm / 100;
  return round(weightKg / (m * m), 1);
}

/** ส่วนสูงกับน้ำหนักไม่น่าเป็นคนจริง มักเกิดจากกรอกสลับช่อง ใช้ถามยืนยันเท่านั้น ไม่ใช่ห้ามบันทึก */
export function isUnlikelyBody(weightKg: number, heightCm: number): boolean {
  const value = bmi(weightKg, heightCm);
  return value < 10 || value > 70;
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

export type MacroTargets = Omit<GoalTargets, "kcal">;

export const macroKcal = ({ carbG, proteinG, fatG }: MacroTargets): number =>
  carbG * KCAL_PER_GRAM.carb + proteinG * KCAL_PER_GRAM.protein + fatG * KCAL_PER_GRAM.fat;

/** เป้าสารอาหารที่กรอกเองต้องรวมได้ใกล้เป้าพลังงาน ไม่งั้นทำตามพร้อมกันไม่ได้ เผื่อ 5% สำหรับการปัดเลข */
export const macrosFitKcal = (kcal: number, macros: MacroTargets): boolean => Math.abs(macroKcal(macros) - kcal) <= kcal * 0.05;

/** คาร์บที่เหลือเมื่อกำหนดโปรตีนและไขมันแล้ว */
export const carbToFit = (kcal: number, proteinG: number, fatG: number): number =>
  Math.max(0, round((kcal - proteinG * KCAL_PER_GRAM.protein - fatG * KCAL_PER_GRAM.fat) / KCAL_PER_GRAM.carb));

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
export function scaleNutrients<T extends DraftNutrients>(ref: T, refAmount: number, amount: number): T {
  const out = {} as Record<string, number | null>;
  for (const k of NUTRIENT_KEYS) {
    const v = ref[k];
    out[k] = v == null ? null : round((v * amount) / refAmount, 2);
  }
  return out as T;
}

export function sumNutrients(list: (DraftNutrients | Totals)[]): Totals {
  const total: Totals = { kcal: 0, carbG: 0, sugarG: 0, proteinG: 0, fatG: 0, partial: false };
  for (const n of list) {
    for (const k of NUTRIENT_KEYS) total[k] += n[k] ?? 0;
    if (("partial" in n && n.partial) || n.carbG == null || n.proteinG == null || n.fatG == null) total.partial = true;
  }
  for (const k of NUTRIENT_KEYS) total[k] = round(total[k], 2);
  return total;
}

export function hasEnergy(n: DraftNutrients): n is Nutrients {
  return n.kcal != null;
}

/** พลังงานที่เผา = MET × 3.5 × น้ำหนัก ÷ 200 × นาที */
export function exerciseKcal(met: number, weightKg: number, minutes: number): number {
  return round(((met * 3.5 * weightKg) / 200) * minutes);
}
