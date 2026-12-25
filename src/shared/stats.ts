// สถิติย้อนหลังของหน้าความคืบหน้า ฟังก์ชันบริสุทธิ์ทั้งหมด
import { round } from "./calc";
import type { WeeklyDay } from "./schemas";

export const RANGES = [7, 30, 90] as const;
export type RangeDays = (typeof RANGES)[number];

/** ถือว่าใกล้เป้าเมื่อต่างจากเป้าไม่เกินสัดส่วนนี้ ทั้งขาดและเกิน ใช้ได้กับทุกโหมดเป้าหมาย */
export const ON_TARGET_RATIO = 0.1;

export interface RangeStats {
  /** จำนวนวันที่มีบันทึกอาหาร ค่าเฉลี่ยทุกตัวหารด้วยจำนวนนี้ */
  loggedDays: number;
  kcal: number;
  carbG: number;
  proteinG: number;
  fatG: number;
  onTargetDays: number | null;
  burnedKcal: number;
  exerciseDays: number;
}

export function rangeStats(days: WeeklyDay[], goalKcal: number | null): RangeStats {
  // วันที่ไม่ได้บันทึกไม่ใช่วันที่กิน 0 kcal จึงไม่นับ
  const logged = days.filter((d) => d.kcal > 0);
  const avg = (pick: (d: WeeklyDay) => number) => (logged.length ? logged.reduce((s, d) => s + pick(d), 0) / logged.length : 0);
  return {
    loggedDays: logged.length,
    kcal: avg((d) => d.kcal),
    carbG: avg((d) => d.carbG),
    proteinG: avg((d) => d.proteinG),
    fatG: avg((d) => d.fatG),
    onTargetDays: goalKcal ? logged.filter((d) => Math.abs(d.kcal - goalKcal) <= goalKcal * ON_TARGET_RATIO).length : null,
    burnedKcal: days.reduce((s, d) => s + d.burnedKcal, 0),
    exerciseDays: days.filter((d) => d.burnedKcal > 0).length,
  };
}

/** รวมเป็นรายสัปดาห์นับถอยจากวันสุดท้าย แต่ละแท่งคือค่าเฉลี่ยของวันที่มีบันทึก (90 แท่งบนมือถืออ่านไม่ออก) */
export function weeklyAverages(days: WeeklyDay[]): { from: string; to: string; kcal: number; proteinG: number }[] {
  const out: { from: string; to: string; kcal: number; proteinG: number }[] = [];
  for (let end = days.length; end > 0; end -= 7) {
    const chunk = days.slice(Math.max(0, end - 7), end);
    const { kcal, proteinG } = rangeStats(chunk, null);
    out.unshift({ from: chunk[0].date, to: chunk[chunk.length - 1].date, kcal, proteinG });
  }
  return out;
}

interface WeightPoint {
  date: string;
  weightKg: number;
}
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** เส้นแนวโน้มน้ำหนัก: ขยับเข้าหาค่าที่ชั่งวันละ 10% ลดความแกว่งจากน้ำและอาหาร เว้นชั่งหลายวันจะเชื่อค่าใหม่มากขึ้น */
export function weightTrend(logs: WeightPoint[]): { date: string; value: number }[] {
  let value = logs[0]?.weightKg ?? 0;
  return logs.map((log, i) => {
    if (i > 0) {
      const gap = dayNumber(log.date) - dayNumber(logs[i - 1].date);
      value += (log.weightKg - value) * (1 - 0.9 ** gap);
    }
    return { date: log.date, value: round(value, 2) };
  });
}

/** น้ำหนักที่เปลี่ยนต่อสัปดาห์ จากเส้นตรงที่เข้ากับข้อมูล 28 วันล่าสุดที่สุด คืน null ถ้าข้อมูลน้อยเกินไป */
export function weeklyWeightChange(logs: WeightPoint[]): number | null {
  if (logs.length === 0) return null;
  const last = dayNumber(logs[logs.length - 1].date);
  const pts = logs.map((l) => ({ x: dayNumber(l.date) - last, y: l.weightKg })).filter((p) => p.x >= -28);
  if (pts.length < 4 || pts[pts.length - 1].x - pts[0].x < 14) return null;
  const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const slope = pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / pts.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  return round(slope * 7, 2);
}
