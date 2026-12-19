// สูตรเปรียบเทียบผลสแกน AI กับมื้อที่ผู้ใช้บันทึกจริง และสรุปภาพรวม (pure function)
import { round } from "./calc";
import type { Unit } from "./constants";

export interface AiScanIngredient {
  name: string;
  amount: number;
  kcal: number | null;
}

export interface ScanCompareAiItem {
  name: string;
  amount: number;
}

export interface ScanCompareFinalItem {
  name: string;
  amount: number;
  unit?: Unit;
}

export interface ScanComparison {
  kept: number;
  amountChanged: number;
  removedNames: string[];
  addedNames: string[];
}

export interface ScanSummaryRow {
  userId: string;
  aiKcal: number;
  savedAt: number | null;
  finalKcal: number | null;
  dishChanged: boolean | null;
  kept: number | null;
  amountChanged: number | null;
  removedNames: string[] | null;
  addedNames: string[] | null;
}

export interface TopNameStat {
  name: string;
  count: number;
  users: number;
}

export interface ScanSummary {
  totalScans: number;
  savedScans: number;
  uneditedScans: number;
  dishChangedScans: number;
  medianAbsKcalErrorPct: number | null;
  meanSignedKcalErrorPct: number | null;
  topAdded: TopNameStat[];
  topRemoved: TopNameStat[];
}

const normName = (name: string) => name.trim().toLowerCase();

export function isDishNameChanged(aiDishName: string, finalDishName: string): boolean {
  return normName(aiDishName) !== normName(finalDishName);
}

/**
 * เทียบส่วนประกอบจาก AI กับที่ผู้ใช้บันทึกจริง แบบ multiset ด้วยชื่อที่ trim + lowercase
 * - คู่ที่หน่วยเป็น serving หรือปริมาณต่างเกิน 1% นับเป็น amountChanged ที่เหลือนับ kept
 * - รายการที่ไม่มีคู่ฝั่ง final = removedNames, ฝั่ง final ที่เกินมา = addedNames
 */
export function compareScan(
  ai: readonly ScanCompareAiItem[],
  final: readonly ScanCompareFinalItem[],
): ScanComparison {
  const aiByName = new Map<string, ScanCompareAiItem[]>();
  for (const item of ai) {
    const key = normName(item.name);
    const list = aiByName.get(key);
    if (list) list.push(item);
    else aiByName.set(key, [item]);
  }

  const finalByName = new Map<string, ScanCompareFinalItem[]>();
  for (const item of final) {
    const key = normName(item.name);
    const list = finalByName.get(key);
    if (list) list.push(item);
    else finalByName.set(key, [item]);
  }

  let kept = 0;
  let amountChanged = 0;
  const removedNames: string[] = [];
  const addedNames: string[] = [];

  for (const [key, aiList] of aiByName) {
    const fList = finalByName.get(key) ?? [];
    const remainingFinal = [...fList];

    // จับคู่โดยเลือกคู่ที่ปริมาณใกล้เคียงกันที่สุดก่อน (และให้หน่วยกรัมมาก่อน serving เมื่อปริมาณเท่ากัน)
    // เพื่อไม่ให้การเรียงลำดับใหม่หรือการลบรายการชื่อซ้ำ 1 ตัวทำให้ตัวที่เหลือถูกนับว่าแก้ปริมาณผิดพลาด
    const remainingAi = [...aiList];
    const pairs: { a: ScanCompareAiItem; f: ScanCompareFinalItem }[] = [];
    while (remainingAi.length > 0 && remainingFinal.length > 0) {
      let bestAiIdx = 0;
      let bestFinalIdx = 0;
      let bestDiff = Infinity;
      let bestIsServing = true;
      for (let i = 0; i < remainingAi.length; i++) {
        for (let j = 0; j < remainingFinal.length; j++) {
          const isServing = (remainingFinal[j].unit ?? "g") === "serving";
          const diff = Math.abs(remainingFinal[j].amount - remainingAi[i].amount);
          if (diff < bestDiff || (diff === bestDiff && bestIsServing && !isServing)) {
            bestDiff = diff;
            bestIsServing = isServing;
            bestAiIdx = i;
            bestFinalIdx = j;
          }
        }
      }
      pairs.push({
        a: remainingAi.splice(bestAiIdx, 1)[0],
        f: remainingFinal.splice(bestFinalIdx, 1)[0],
      });
    }

    for (const { a, f } of pairs) {
      if ((f.unit ?? "g") === "serving") {
        amountChanged++;
      } else if (a.amount <= 0) {
        if (f.amount === a.amount) kept++;
        else amountChanged++;
      } else if (Math.abs(f.amount - a.amount) / a.amount > 0.01 + 1e-9) {
        amountChanged++;
      } else {
        kept++;
      }
    }

    for (const a of remainingAi) removedNames.push(a.name.trim());
    for (const f of remainingFinal) addedNames.push(f.name.trim());
    finalByName.delete(key);
  }

  for (const fList of finalByName.values()) {
    for (const f of fList) addedNames.push(f.name.trim());
  }

  return { kept, amountChanged, removedNames, addedNames };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function rankNames(
  rows: readonly ScanSummaryRow[],
  pick: (row: ScanSummaryRow) => readonly string[] | null,
): TopNameStat[] {
  const counts = new Map<string, { display: string; count: number; users: Set<string> }>();
  for (const row of rows) {
    if (row.savedAt == null) continue;
    const names = pick(row);
    if (!names) continue;
    for (const raw of names) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      let entry = counts.get(key);
      if (!entry) {
        entry = { display: trimmed, count: 0, users: new Set() };
        counts.set(key, entry);
      }
      entry.count++;
      entry.users.add(row.userId);
    }
  }
  return [...counts.values()]
    .filter((e) => e.users.size >= 2)
    .sort((a, b) => b.count - a.count || b.users.size - a.users.size || a.display.localeCompare(b.display, "th"))
    .slice(0, 10)
    .map((e) => ({ name: e.display, count: e.count, users: e.users.size }));
}

/** สรุปสถิติภาพรวมจากการสแกน AI (ไม่คืนตัวตนผู้ใช้) */
export function summarizeScans(rows: readonly ScanSummaryRow[]): ScanSummary {
  let savedScans = 0;
  let uneditedScans = 0;
  let dishChangedScans = 0;
  const absErrors: number[] = [];
  const signedErrors: number[] = [];

  for (const r of rows) {
    if (r.savedAt == null) continue;
    savedScans++;
    if (r.dishChanged) dishChangedScans++;
    const noIngredientEdit =
      !r.dishChanged &&
      (r.amountChanged ?? 0) === 0 &&
      (r.removedNames?.length ?? 0) === 0 &&
      (r.addedNames?.length ?? 0) === 0 &&
      r.finalKcal != null &&
      Math.abs(r.finalKcal - r.aiKcal) <= 0.01;
    if (noIngredientEdit) uneditedScans++;

    if (r.aiKcal > 0 && r.finalKcal != null) {
      absErrors.push((Math.abs(r.finalKcal - r.aiKcal) / r.aiKcal) * 100);
      signedErrors.push(((r.finalKcal - r.aiKcal) / r.aiKcal) * 100);
    }
  }

  const meanSigned =
    signedErrors.length > 0 ? round(signedErrors.reduce((s, v) => s + v, 0) / signedErrors.length, 1) : null;
  const medianAbs = absErrors.length > 0 ? round(median(absErrors), 1) : null;

  return {
    totalScans: rows.length,
    savedScans,
    uneditedScans,
    dishChangedScans,
    medianAbsKcalErrorPct: medianAbs,
    meanSignedKcalErrorPct: meanSigned,
    topAdded: rankNames(rows, (r) => r.addedNames),
    topRemoved: rankNames(rows, (r) => r.removedNames),
  };
}
