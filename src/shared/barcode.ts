// ฟังก์ชันบริสุทธิ์สำหรับตรวจบาร์โค้ดและแปลงข้อมูลสินค้าจาก Open Food Facts
import { round, type DraftNutrients } from "./calc";

export interface OffProductData {
  name: string | null;
  brand: string | null;
  per100g: DraftNutrients;
  servingG: number | null;
  packageG: number | null;
  isLiquid: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const cleanText = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

function parseNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const t = v.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function cleanNutrient(v: unknown, max: number): number | null {
  const n = parseNum(v);
  if (n === null || n < 0 || n > max) return null;
  return round(n, 2);
}

const normUnit = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim().toLowerCase();
  return t || null;
};

function cleanQty(val: unknown, unit: string | null): number | null {
  if (unit !== null && unit !== "g" && unit !== "ml") return null;
  const n = parseNum(val);
  if (n === null || n <= 0 || n > 5000) return null;
  const r = round(n, 2);
  return r > 0 && r <= 5000 ? r : null;
}

/** ตรวจรูปแบบ EAN-8, UPC-A (12), EAN-13, GTIN-14 พร้อม check digit และเติม 0 หน้า UPC-A เป็น 13 หลัก */
export function normalizeBarcode(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(s)) return null;
  const check = Number(s[s.length - 1]);
  let sum = 0;
  // น้ำหนัก GS1 สลับ 3 และ 1 จากขวาไปซ้าย (ไม่รวมหลักตรวจสอบ)
  for (let i = s.length - 2, pos = 1; i >= 0; i--, pos++) {
    sum += Number(s[i]) * (pos % 2 === 1 ? 3 : 1);
  }
  if ((10 - (sum % 10)) % 10 !== check) return null;
  return s.length === 12 ? `0${s}` : s;
}

/** แปลง JSON จาก Open Food Facts เป็นข้อมูลโภชนาการต่อ 100 g/ml (คืน null ถ้าไม่พบหรือไม่ใช่รูปแบบสินค้า) */
export function parseOffProduct(json: unknown): OffProductData | null {
  if (!isRecord(json)) return null;
  if (json.status === 0) return null;
  const p = isRecord(json.product) ? json.product : "product" in json || "status" in json ? null : json;
  if (!p) return null;

  const rawName = cleanText(p.product_name_th) || cleanText(p.product_name) || cleanText(p.brands);
  const name = rawName ? rawName.slice(0, 80).trim() || null : null;

  const rawBrand = cleanText(p.brands).split(",")[0].trim();
  const brand = rawBrand ? rawBrand.slice(0, 80).trim() || null : null;

  const nut = isRecord(p.nutriments) ? p.nutriments : {};
  let kcal: number | null;
  const kcalRaw = parseNum(nut["energy-kcal_100g"]);
  if (kcalRaw !== null) {
    kcal = kcalRaw >= 0 && kcalRaw <= 900 ? round(kcalRaw, 2) : null;
  } else {
    const kjRaw = parseNum(nut["energy_100g"]);
    if (kjRaw !== null && kjRaw >= 0) {
      const converted = round(kjRaw / 4.184, 2);
      kcal = converted >= 0 && converted <= 900 ? converted : null;
    } else {
      kcal = null;
    }
  }

  const per100g: DraftNutrients = {
    kcal,
    carbG: cleanNutrient(nut["carbohydrates_100g"], 100),
    sugarG: cleanNutrient(nut["sugars_100g"], 100),
    proteinG: cleanNutrient(nut["proteins_100g"], 100),
    fatG: cleanNutrient(nut["fat_100g"], 100),
  };

  const servingUnit = normUnit(p.serving_quantity_unit);
  const packageUnit = normUnit(p.product_quantity_unit);
  const servingG = cleanQty(p.serving_quantity, servingUnit);
  const packageG = cleanQty(p.product_quantity, packageUnit);
  const perStr = cleanText(p.nutrition_data_per).toLowerCase().replace(/\s+/g, "");
  const isLiquid = perStr === "100ml" || servingUnit === "ml" || packageUnit === "ml";

  return { name, brand, per100g, servingG, packageG, isLiquid };
}
