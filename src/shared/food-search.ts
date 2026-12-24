// ค้นหาอาหารแบบทนต่อการสะกดต่างกัน ใช้ร่วมกันทั้ง server และหน้าเว็บ

/** ปรับคำให้อยู่รูปเดียวกันก่อนเทียบ: กระเพรา/กะเพรา, ซีอิ๊ว/ซีอิ้ว, เบอร์เกอร์/เบอเกอร์ และการเว้นวรรค */
export function foldFoodText(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/ํา/g, "ำ")
    .replace(/กระเพ/g, "กะเพ")
    .replace(/[ก-ฮ][ิุ]?์/g, "") // ตัวการันต์ไม่ออกเสียง คนมักพิมพ์ตก
    .replace(/[็-๎]/g, "") // ไม้ไต่คู้และวรรณยุกต์
    .replace(/ใ/g, "ไ")
    .replace(/ไทย/g, "ไท")
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

const segmenter = new Intl.Segmenter("th", { granularity: "word" });

/** แยกคำ เพื่อให้สลับลำดับคำได้ เช่น "หมูสับผัดกะเพรา" */
const wordsOf = (text: string): string[] =>
  [...segmenter.segment(text.replace(/กระเพ/g, "กะเพ"))].filter((s) => s.isWordLike).map((s) => foldFoodText(s.segment)).filter(Boolean);

/** จำนวนตัวอักษรที่ต่างกันน้อยที่สุดระหว่าง needle กับส่วนใดส่วนหนึ่งของ text */
function substringDistance(needle: string, text: string): number {
  let row = new Array<number>(text.length + 1).fill(0);
  for (let i = 1; i <= needle.length; i++) {
    const next = [i];
    for (let j = 1; j <= text.length; j++)
      next[j] = Math.min(row[j - 1] + (needle[i - 1] === text[j - 1] ? 0 : 1), row[j] + 1, next[j - 1] + 1);
    row = next;
  }
  return Math.min(...row);
}

export interface Searchable {
  name: string;
  aliases?: string[];
}

interface Rank {
  /** 0 ตรงทั้งคำ, 1 มีคำค้นอยู่ในชื่อ, 2 มีครบทุกคำแต่สลับที่, 3 ใกล้เคียง */
  tier: number;
  /** ในระดับเดียวกัน ค่าน้อยมาก่อน */
  cost: number;
}

function rank(query: string, words: string[], food: Searchable): Rank | null {
  let best: Rank | null = null;
  const consider = (tier: number, cost: number) => {
    if (!best || tier < best.tier || (tier === best.tier && cost < best.cost)) best = { tier, cost };
  };
  const maxTypos = query.length >= 8 ? 2 : query.length >= 4 ? 1 : 0;
  [food.name, ...(food.aliases ?? [])].forEach((raw, i) => {
    const key = foldFoodText(raw);
    if (!key) return;
    const extra = Math.abs(key.length - query.length) + (i ? 0.5 : 0);
    if (key === query) return consider(0, i ? 0.5 : 0);
    // ชื่อที่ขึ้นต้นด้วยคำค้นมาก่อนชื่อที่มีคำค้นอยู่กลางคำ
    if (key.includes(query)) return consider(1, extra + (key.startsWith(query) ? 0 : 100));
    const found = words.filter((w) => key.includes(w)).join("").length;
    const all = words.join("").length;
    if (words.length > 1 && found === all) return consider(2, extra);
    // คำค้นยาวกว่าชื่อในฐานข้อมูล เช่น "ข้าวมันไก่น่องสะโพก"
    if (key.length >= 4 && query.includes(key)) return consider(3, 100 + query.length - key.length);
    const typos = maxTypos ? substringDistance(query, key) : Infinity;
    if (typos <= maxTypos) return consider(3, typos * 100 + extra);
    if (words.length > 1 && found / all >= 0.6) consider(3, 300 + (1 - found / all) * 100 + extra / 100);
  });
  return best;
}

/**
 * เรียงผลค้นหา: ตรงทั้งคำก่อน แล้วของที่กินบ่อย แล้วความใกล้เคียง
 * ผลแบบใกล้เคียงแสดงเฉพาะเมื่อไม่มีรายการที่ตรงกว่า เพื่อไม่ให้มีของไม่เกี่ยวปน
 */
export function searchFoods<T extends Searchable>(foods: T[], query: string, eatenCount: (food: T) => number = () => 0): T[] {
  const q = foldFoodText(query);
  if (!q) return [];
  const words = wordsOf(query);
  const hits = foods.flatMap((food) => {
    const r = rank(q, words, food);
    return r ? [{ food, ...r, eaten: eatenCount(food) }] : [];
  });
  const close = hits.some((h) => h.tier < 3) ? hits.filter((h) => h.tier < 3) : hits;
  return close
    .sort(
      (a, b) =>
        Number(a.tier !== 0) - Number(b.tier !== 0) || b.eaten - a.eaten || a.tier - b.tier || a.cost - b.cost || a.food.name.localeCompare(b.food.name, "th"),
    )
    .map((h) => h.food);
}

/** ชื่อแหล่งที่มาแบบสั้นสำหรับแสดงในรายการ */
export function shortSource(note: string): { label: string; estimated: boolean } {
  const label = note.includes("กรมอนามัย") ? "กรมอนามัย" : note.includes("มหิดล") ? "ม.มหิดล" : note.includes("USDA") ? "USDA" : null;
  if (!label) return { label: "ค่าประมาณ", estimated: true };
  return note.includes("เมนูใกล้เคียง") ? { label: `${label} (เมนูใกล้เคียง)`, estimated: true } : { label, estimated: false };
}
