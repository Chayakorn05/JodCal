import { describe, expect, it } from "vitest";
import { compareScan, isDishNameChanged, summarizeScans, type ScanSummaryRow } from "../src/shared/scan-stats";

describe("compareScan", () => {
  it("จับคู่ด้วย trim + lowercase และแยก kept กับ amountChanged ตามเกณฑ์ 1%", () => {
    const ai = [
      { name: " ข้าวสวย ", amount: 150 },
      { name: "Chicken Breast", amount: 100 },
      { name: "น้ำมันพืช", amount: 10 },
      { name: "ผักชี", amount: 5 },
    ];
    const final = [
      { name: "ข้าวสวย", amount: 151.5, unit: "g" as const }, // ต่าง 1% พอดี -> kept
      { name: "chicken breast", amount: 120, unit: "g" as const }, // ต่าง 20% -> amountChanged
      { name: "ซอสพริก", amount: 15, unit: "g" as const }, // เพิ่มใหม่
    ];
    expect(compareScan(ai, final)).toEqual({
      kept: 1,
      amountChanged: 1,
      removedNames: ["น้ำมันพืช", "ผักชี"],
      addedNames: ["ซอสพริก"],
    });
  });

  it("ปริมาณต่างเกิน 1% นับเป็น amountChanged แต่ไม่เกิน 1% นับเป็น kept", () => {
    expect(compareScan([{ name: "ข้าวสวย", amount: 100 }], [{ name: "ข้าวสวย", amount: 101, unit: "g" }])).toEqual({
      kept: 1,
      amountChanged: 0,
      removedNames: [],
      addedNames: [],
    });
    expect(compareScan([{ name: "ข้าวสวย", amount: 100 }], [{ name: "ข้าวสวย", amount: 101.1, unit: "g" }])).toEqual({
      kept: 0,
      amountChanged: 1,
      removedNames: [],
      addedNames: [],
    });
    expect(compareScan([{ name: "หมู", amount: 70 }], [{ name: "หมู", amount: 70.7, unit: "g" }])).toEqual({
      kept: 1,
      amountChanged: 0,
      removedNames: [],
      addedNames: [],
    });
  });

  it("จับคู่แบบ multiset เมื่อมีชื่อซ้ำกัน", () => {
    const ai = [
      { name: "ไข่ต้ม", amount: 50 },
      { name: "ไข่ต้ม", amount: 100 },
    ];
    // สลับลำดับและคงไว้ทั้งคู่
    expect(
      compareScan(ai, [
        { name: "ไข่ต้ม", amount: 100, unit: "g" },
        { name: "ไข่ต้ม", amount: 50, unit: "g" },
      ]),
    ).toEqual({
      kept: 2,
      amountChanged: 0,
      removedNames: [],
      addedNames: [],
    });

    // ลบตัว 50g ออก เหลือตัว 100g
    expect(compareScan(ai, [{ name: "ไข่ต้ม", amount: 100, unit: "g" }])).toEqual({
      kept: 1,
      amountChanged: 0,
      removedNames: ["ไข่ต้ม"],
      addedNames: [],
    });

    // เพิ่มตัวที่ 3
    expect(
      compareScan([{ name: "ไข่ต้ม", amount: 50 }], [
        { name: "ไข่ต้ม", amount: 50, unit: "g" },
        { name: "ไข่ต้ม", amount: 60, unit: "g" },
      ]),
    ).toEqual({
      kept: 1,
      amountChanged: 0,
      removedNames: [],
      addedNames: ["ไข่ต้ม"],
    });
  });

  it("ถ้า final ใช้ unit serving กับรายการที่จับคู่ได้ ให้ถือว่า amountChanged", () => {
    expect(compareScan([{ name: "ไข่ต้ม", amount: 50 }], [{ name: "ไข่ต้ม", amount: 50, unit: "serving" }])).toEqual({
      kept: 0,
      amountChanged: 1,
      removedNames: [],
      addedNames: [],
    });
  });

  it("ตรวจการเปลี่ยนชื่อเมนูแบบ trim + lowercase", () => {
    expect(isDishNameChanged(" ข้าวมันไก่ ", "ข้าวมันไก่")).toBe(false);
    expect(isDishNameChanged("Pad Thai", "pad thai")).toBe(false);
    expect(isDishNameChanged("ข้าวมันไก่", "ข้าวหมูแดง")).toBe(true);
  });
});

describe("summarizeScans", () => {
  const row = (overrides: Partial<ScanSummaryRow>): ScanSummaryRow => ({
    userId: "u1",
    aiKcal: 500,
    savedAt: 1000,
    finalKcal: 500,
    dishChanged: false,
    kept: 2,
    amountChanged: 0,
    removedNames: [],
    addedNames: [],
    ...overrides,
  });

  it("ไม่มีข้อมูลต้องไม่ error หรือ NaN", () => {
    expect(summarizeScans([])).toEqual({
      totalScans: 0,
      savedScans: 0,
      uneditedScans: 0,
      dishChangedScans: 0,
      medianAbsKcalErrorPct: null,
      meanSignedKcalErrorPct: null,
      topAdded: [],
      topRemoved: [],
    });
  });

  it("ข้าม aiKcal ที่เป็น 0 จากสถิติ kcal และคำนวณ median/mean ได้ถูกต้อง", () => {
    const summary = summarizeScans([
      // ยังไม่บันทึก
      row({ savedAt: null, finalKcal: null, dishChanged: null, kept: null, amountChanged: null, removedNames: null, addedNames: null }),
      // aiKcal = 0 -> ข้ามจากสถิติ kcal
      row({ aiKcal: 0, finalKcal: 300, addedNames: ["ข้าว"] }),
      // ไม่แก้เลย
      row({ userId: "u1", aiKcal: 400, finalKcal: 400 }), // abs 0%, signed 0%
      // AI ประเมินต่ำไป: (600 - 500) / 500 = +20%, abs 20%
      row({ userId: "u2", aiKcal: 500, finalKcal: 600, dishChanged: true, amountChanged: 1 }),
      // AI ประเมินสูงไป: (450 - 500) / 500 = -10%, abs 10%
      row({ userId: "u1", aiKcal: 500, finalKcal: 450, amountChanged: 1 }),
      // AI ประเมินต่ำไป: (520 - 400) / 400 = +30%, abs 30%
      row({ userId: "u2", aiKcal: 400, finalKcal: 520, amountChanged: 1 }),
    ]);

    // absErrors = [0, 10, 20, 30] -> median = (10 + 20) / 2 = 15
    // signedErrors = [0, +20, -10, +30] -> mean = 40 / 4 = +10
    expect(summary).toMatchObject({
      totalScans: 6,
      savedScans: 5,
      uneditedScans: 1,
      dishChangedScans: 1,
      medianAbsKcalErrorPct: 15,
      meanSignedKcalErrorPct: 10,
    });

    // กรณีมีแต่แถว aiKcal = 0
    expect(summarizeScans([row({ aiKcal: 0, finalKcal: 200 })])).toMatchObject({
      medianAbsKcalErrorPct: null,
      meanSignedKcalErrorPct: null,
    });
  });

  it("จัดอันดับชื่อที่เพิ่ม/ลบบ่อย 10 อันดับ โดยแสดงเฉพาะชื่อที่มาจากผู้ใช้ต่างกันอย่างน้อย 2 คน", () => {
    const rows: ScanSummaryRow[] = [];
    // 11 ชื่อที่มาจากทั้ง u1 และ u2 เพื่อทดสอบการตัด 10 อันดับ
    for (let i = 1; i <= 11; i++) {
      const name = `วัตถุดิบ${String(i).padStart(2, "0")}`;
      rows.push(row({ userId: "u1", addedNames: Array(12 - i).fill(name), removedNames: Array(12 - i).fill(`ลบ${i}`) }));
      rows.push(row({ userId: "u2", addedNames: [name], removedNames: [`ลบ${i}`] }));
    }
    // ชื่อที่มาจากผู้ใช้เดียวแม้บ่อยมาก ต้องไม่ติดอันดับ
    rows.push(row({ userId: "u1", addedNames: Array(50).fill("เฉพาะคนเดียว"), removedNames: Array(50).fill("ลบคนเดียว") }));
    // ชื่อเดียวกันแต่คนละเคส/ช่องว่างจาก 2 คน รวมกันได้
    rows.push(row({ userId: "u1", addedNames: [" Olive Oil "] }));
    rows.push(row({ userId: "u2", addedNames: ["olive oil"] }));

    const summary = summarizeScans(rows);
    expect(summary.topAdded).toHaveLength(10);
    expect(summary.topRemoved).toHaveLength(10);
    expect(summary.topAdded.some((x) => x.name === "เฉพาะคนเดียว")).toBe(false);
    expect(summary.topRemoved.some((x) => x.name === "ลบคนเดียว")).toBe(false);
    expect(summary.topAdded[0]).toEqual({ name: "วัตถุดิบ01", count: 12, users: 2 });
    expect(summary.topAdded[9]).toEqual({ name: "วัตถุดิบ10", count: 3, users: 2 });
  });
});
