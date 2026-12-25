import { describe, expect, it } from "vitest";
import { carbToFit, macrosFitKcal } from "../src/shared/calc";
import type { IngredientDto } from "../src/shared/schemas";
import { hasUnknownSugar, sugarLimitG, topSugarSources } from "../src/shared/sugar";

const item = (name: string, sugarG: number | null) => ({ name, nutrients: { kcal: 100, carbG: 0, sugarG, proteinG: 0, fatG: 0 } }) as IngredientDto;

describe("น้ำตาลของวัน", () => {
  it("เกณฑ์คือ 10% ของพลังงาน ไม่มีเป้าใช้ 2,000 kcal", () => {
    expect(sugarLimitG(null)).toBe(50);
    expect(sugarLimitG(2000)).toBe(50);
    expect(sugarLimitG(1600)).toBe(40);
  });

  it("เรียงที่มาจากมากไปน้อย รวมชื่อเดียวกันข้ามมื้อ และตัดค่าที่น้อยมาก", () => {
    const meals = [{ ingredients: [item("กล้วยหอม", 14), item("ชาไทยเย็น", 30), item("ข้าวสวย", 0.2)] }, { ingredients: [item("กล้วยหอม", 20), item("ส้ม", 9), item("นมจืด", 5)] }];
    expect(topSugarSources(meals)).toEqual([
      { name: "กล้วยหอม", grams: 34 },
      { name: "ชาไทยเย็น", grams: 30 },
      { name: "ส้ม", grams: 9 },
    ]);
    expect(topSugarSources([])).toEqual([]);
    expect(hasUnknownSugar(meals)).toBe(false);
    expect(hasUnknownSugar([{ ingredients: [item("แกงบ้าน", null)] }])).toBe(true);
  });
});

describe("เป้าสารอาหารที่กรอกเอง", () => {
  it("ต้องรวมได้ใกล้เป้าพลังงาน และปรับคาร์บให้พอดีได้", () => {
    expect(macrosFitKcal(2000, { carbG: 200, proteinG: 150, fatG: 66 })).toBe(true);
    expect(macrosFitKcal(2000, { carbG: 300, proteinG: 150, fatG: 66 })).toBe(false);
    const carbG = carbToFit(2000, 160, 60);
    expect(carbG).toBe(205);
    expect(macrosFitKcal(2000, { carbG, proteinG: 160, fatG: 60 })).toBe(true);
    // โปรตีนกับไขมันเกินเป้าไปแล้ว คาร์บติดลบไม่ได้
    expect(carbToFit(1000, 200, 60)).toBe(0);
  });
});
