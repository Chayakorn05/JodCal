const MAX_LENGTH = 80;
const MAX_NAMES = 3;

/** ชื่อมื้อเมื่อผู้ใช้ไม่ได้ตั้งเอง: บอกให้ครบว่ามีอะไรบ้าง เช่น "ข้าวสวย + แกงส้ม และอีก 2 อย่าง" */
export function defaultMealName(ingredients: { name: string }[]): string {
  const names = [...new Set(ingredients.map((i) => i.name.trim()).filter(Boolean))];
  for (let shown = Math.min(names.length, MAX_NAMES); shown > 0; shown--) {
    const rest = names.length - shown;
    const text = names.slice(0, shown).join(" + ") + (rest > 0 ? ` และอีก ${rest} อย่าง` : "");
    if (text.length <= MAX_LENGTH) return text;
  }
  return (names[0] ?? "").slice(0, MAX_LENGTH);
}
