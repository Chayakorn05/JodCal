// สรุปน้ำตาลของวัน ฟังก์ชันบริสุทธิ์ทั้งหมด
import { round } from "./calc";
import { KCAL_PER_GRAM } from "./constants";
import type { MealDto } from "./schemas";

/** WHO แนะนำให้น้ำตาลที่เติมให้พลังงานน้อยกว่า 10% ของทั้งวัน ยังไม่ตั้งเป้าใช้ 2,000 kcal ซึ่งเท่ากับ 50 g */
const SUGAR_ENERGY_RATIO = 0.1;
const DEFAULT_KCAL = 2000;
/** น้อยกว่านี้ไม่นับเป็นที่มา */
const MIN_SOURCE_G = 1;

export const sugarLimitG = (goalKcal: number | null): number => round(((goalKcal || DEFAULT_KCAL) * SUGAR_ENERGY_RATIO) / KCAL_PER_GRAM.carb);

export interface SugarSource {
  name: string;
  grams: number;
}

/** อาหารที่ให้น้ำตาลมากที่สุดของวัน รวมชื่อเดียวกันจากหลายมื้อ */
export function topSugarSources(meals: Pick<MealDto, "ingredients">[], max = 3): SugarSource[] {
  const byName = new Map<string, number>();
  for (const { ingredients } of meals)
    for (const i of ingredients) byName.set(i.name, (byName.get(i.name) ?? 0) + (i.nutrients.sugarG ?? 0));
  return [...byName]
    .map(([name, grams]) => ({ name, grams }))
    .filter((s) => s.grams >= MIN_SOURCE_G)
    .sort((a, b) => b.grams - a.grams)
    .slice(0, max);
}

/** มีรายการที่ไม่รู้น้ำตาล ยอดจริงจึงอาจมากกว่าที่แสดง */
export const hasUnknownSugar = (meals: Pick<MealDto, "ingredients">[]): boolean =>
  meals.some((m) => m.ingredients.some((i) => i.nutrients.sugarG == null));
