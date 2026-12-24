import { describe, expect, it } from "vitest";
import { bmi, exerciseKcal, isUnlikelyBody, scaleNutrients, suggestGoal, sumNutrients } from "../src/shared/calc";
import { addDays, dateInZone, isValidDate } from "../src/shared/dates";
import { defaultMealName } from "../src/shared/meal-name";

const body = { sex: "male", age: 30, weightKg: 70, heightCm: 175 } as const;

describe("สูตรคำนวณ", () => {
  it("BMI ปัดทศนิยม 1 ตำแหน่ง", () => {
    expect(bmi(70, 175)).toBe(22.9);
  });

  it("จับส่วนสูงกับน้ำหนักที่กรอกสลับช่อง แต่ไม่ทักคนรูปร่างต่างกันตามปกติ", () => {
    for (const [weight, height] of [[155, 68], [170, 50], [150, 120]]) expect(isUnlikelyBody(weight, height)).toBe(true);
    for (const [weight, height] of [[68, 155], [38, 165], [180, 170], [10, 78], [20, 115]]) expect(isUnlikelyBody(weight, height)).toBe(false);
  });

  it("เป้าหมายพลังงานตาม Mifflin-St Jeor และสัดส่วนสารอาหาร", () => {
    // BMR = 700 + 1093.75 − 150 + 5 = 1648.75, × 1.6 = 2638
    expect(suggestGoal(body, "moderate", "maintain", null)).toEqual({
      ok: true,
      targets: { kcal: 2638, carbG: 330, proteinG: 132, fatG: 88 },
    });
    const female = suggestGoal({ ...body, sex: "female" }, "low", "lose", null);
    // BMR = 1482.75, × 1.4 × 0.9 = 1868.27
    expect(female).toMatchObject({ ok: true, targets: { kcal: 1868 } });
  });

  it("จำกัดช่วงเป้าหมาย 1,000–10,000 kcal", () => {
    const tiny = suggestGoal({ sex: "female", age: 100, weightKg: 20, heightCm: 100 }, "low", "maintain", null);
    expect(tiny).toMatchObject({ ok: true, targets: { kcal: 1000 } });
  });

  it("ข้อห้าม: อายุต่ำกว่า 18 และ BMI ต่ำกว่า 18.5 ในโหมดลดน้ำหนัก", () => {
    expect(suggestGoal({ ...body, age: 17 }, "low", "maintain", null)).toEqual({ ok: false, reason: "under-18" });
    expect(suggestGoal({ ...body, weightKg: 50 }, "low", "lose", null)).toEqual({ ok: false, reason: "bmi-too-low" });
    expect(suggestGoal(body, "low", "lose", 50)).toEqual({ ok: false, reason: "target-bmi-too-low" });
    expect(suggestGoal({ ...body, weightKg: 50 }, "low", "gain", null).ok).toBe(true);
  });

  it("สเกลสารอาหารตามปริมาณ และคงค่า null", () => {
    const ref = { kcal: 130, carbG: 28.2, sugarG: null, proteinG: 2.7, fatG: 0.3 };
    expect(scaleNutrients(ref, 100, 150)).toEqual({ kcal: 195, carbG: 42.3, sugarG: null, proteinG: 4.05, fatG: 0.45 });
  });

  it("รวมสารอาหารและพลังงานที่เผา", () => {
    const a = { kcal: 100.1, carbG: 1, sugarG: 0, proteinG: 2, fatG: 3 };
    expect(sumNutrients([a, a]).kcal).toBe(200.2);
    expect(exerciseKcal(8.3, 70, 30)).toBe(305);
  });
});

describe("วันที่", () => {
  it("ตรวจและบวกวัน", () => {
    expect(isValidDate("2026-02-29")).toBe(false);
    expect(isValidDate("2026-11-14")).toBe(true);
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("วันตามเขตเวลาไทยเปลี่ยนตอนเที่ยงคืนไทย ไม่ใช่ 07:00", () => {
    expect(dateInZone("Asia/Bangkok", new Date("2026-11-14T16:59:00Z"))).toBe("2026-11-14");
    expect(dateInZone("Asia/Bangkok", new Date("2026-11-14T17:00:00Z"))).toBe("2026-11-15");
  });
});

describe("ชื่อมื้ออัตโนมัติ", () => {
  const nameOf = (...names: string[]) => defaultMealName(names.map((name) => ({ name })));

  it("บอกครบว่ามีอะไรบ้าง และย่อเมื่อมีหลายอย่าง", () => {
    expect(nameOf()).toBe("");
    expect(nameOf("กาแฟเย็น")).toBe("กาแฟเย็น");
    expect(nameOf("กาแฟเย็น", "น้ำพริก", "กล้วย")).toBe("กาแฟเย็น + น้ำพริก + กล้วย");
    expect(nameOf("ก", "ข", "ค", "ง", "จ")).toBe("ก + ข + ค และอีก 2 อย่าง");
    expect(nameOf("ข้าวสวย", " ข้าวสวย ", "")).toBe("ข้าวสวย");
  });

  it("ไม่ยาวเกิน 80 ตัวอักษร", () => {
    expect(nameOf("ก".repeat(50), "ข".repeat(50))).toBe(`${"ก".repeat(50)} และอีก 1 อย่าง`);
    expect(nameOf("ก".repeat(80), "ข")).toBe("ก".repeat(80));
  });
});
