import { useEffect, useRef, useState } from "react";
import type { MealType } from "../../shared/constants";
import { relativeThaiDate } from "../../shared/dates";
import type { DraftIngredient, ServingInfo, UserFoodDto } from "../../shared/schemas";
import type { AddIntent } from "../App";
import { fmt } from "../api";

/** ร่างส่วนประกอบในฟอร์ม: amount ว่างได้ระหว่างพิมพ์ และจำหน่วยบริโภคของอาหารจากฐานข้อมูลไว้แปลงเป็นกรัม */
export type Draft = Omit<DraftIngredient, "amount"> & { amount: number | null; key: number; byServing: boolean };

export type MealIntent = { id: number; intent: Exclude<AddIntent, { kind: "exercise" }> };

const preferServing = (amount: number, serving: ServingInfo | null) => {
  if (!serving || serving.grams <= 0) return false;
  const ratio = amount / serving.grams;
  return Math.abs(ratio - Math.round(ratio * 4) / 4) < 0.001;
};

let nextKey = 1;
let seq = 1;
/** เลขที่ไม่ซ้ำตลอดการเปิดแอป ใช้เป็น key ให้ React เปิดฟอร์มใหม่ */
export const nextSeq = () => seq++;
export const draft = (i: DraftIngredient): Draft => ({
  ...i,
  key: nextKey++,
  byServing: preferServing(i.amount, i.serving),
});
export const MACROS = ["carbG", "sugarG", "proteinG", "fatG"] as const;

export const defaultMealType = (): MealType => {
  const h = new Date().getHours();
  return h < 10 ? "breakfast" : h < 15 ? "lunch" : h < 21 ? "dinner" : "snack";
};

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** วันที่ในฟอร์ม: ตามวันที่ของแอปเมื่อข้ามเที่ยงคืน เว้นแต่ผู้ใช้เลือกวันอื่นไว้ หรือกำลังแก้มื้อเดิม (fixed) */
export function useDay(date: string, fixed?: string) {
  const [day, setDay] = useState(fixed ?? date);
  const prev = useRef(date);
  useEffect(() => {
    const before = prev.current;
    prev.current = date;
    if (!fixed) setDay((d) => (d === before ? date : d));
  }, [date, fixed]);
  return [day, setDay] as const;
}

export const savedText = (name: string, kcal: number, date: string) =>
  `บันทึก "${name}" ${fmt(kcal)} kcal ของ${relativeThaiDate(date)}แล้ว`;

export const userFoodToDraft = (f: UserFoodDto): DraftIngredient => ({
  name: f.name,
  amount: f.refAmount,
  refAmount: f.refAmount,
  unit: f.unit,
  ref: f.ref,
  source: "manual",
  foodId: null,
  serving: null,
});
