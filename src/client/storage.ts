// ข้อมูลที่เก็บในเครื่อง ทุก key ขึ้นต้นด้วย "jodcal:" เพื่อให้ล้างทั้งหมดได้ตอนออกจากระบบ
const PREFIX = "jodcal:";
const CACHE = "get:";
const MAX_CACHED = 40;
/** รายชื่ออาหารใช้ค้นหาตอนไม่มีเน็ต ไม่ให้ถูกเบียดออก */
const PINNED = "/foods";

let generation = 0;
/** เปลี่ยนทุกครั้งที่ล้างข้อมูล คำตอบที่ขอไว้ก่อนออกจากระบบจะได้ไม่ถูกเก็บกลับเข้ามา */
export const storageGeneration = () => generation;

export function readLocal<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? null : (JSON.parse(raw) as T);
  } catch {
    return null; // ปิดการเก็บข้อมูลไว้ หรือข้อมูลเสีย
  }
}

/** คืน false เมื่อเก็บไม่ได้ เช่น พื้นที่เต็ม ผู้เรียกต้องไม่บอกผู้ใช้ว่าเก็บแล้ว */
export function writeLocal(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeLocal(key: string) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // ไม่มีอะไรให้ลบ
  }
}

function keysWith(prefix: string): string[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX + prefix)).map((k) => k.slice(PREFIX.length));
  } catch {
    return [];
  }
}

// ---------- คำตอบล่าสุดของ API ไว้แสดงตอนไม่มีเน็ต ----------

interface Cached {
  at: number;
  data: unknown;
}

const CACHEABLE = /^\/(auth\/me|summary\/|meals\/frequent|my-foods$|weight-logs$|foods$)/;

export function rememberResponse(url: string, data: unknown) {
  if (!CACHEABLE.test(url)) return;
  const entry: Cached = { at: Date.now(), data };
  const old = keysWith(CACHE)
    .filter((k) => k !== CACHE + PINNED && k !== CACHE + url)
    .map((k) => ({ k, at: readLocal<Cached>(k)?.at ?? 0 }))
    .sort((a, b) => a.at - b.at);
  // เก็บเฉพาะที่เปิดล่าสุด ไม่ให้โตไปเรื่อย ๆ จนไม่เหลือที่ให้มื้อที่รอส่ง
  old.slice(0, Math.max(0, old.length - MAX_CACHED + 1)).forEach(({ k }) => removeLocal(k));
  if (!writeLocal(CACHE + url, entry)) old.forEach(({ k }) => removeLocal(k));
}

export const cachedResponse = <T>(url: string): T | null => (readLocal<Cached>(CACHE + url)?.data as T | undefined) ?? null;
export const cachedAt = (url: string): number => readLocal<Cached>(CACHE + url)?.at ?? 0;

/** session หมดอายุ: ลบข้อมูลที่แสดงได้ แต่เก็บมื้อที่ยังไม่ได้ส่งและฟอร์มค้างไว้ให้เจ้าของเดิม */
export const clearCachedResponses = () => {
  generation++;
  keysWith(CACHE).forEach(removeLocal);
};

/** ออกจากระบบหรือลบบัญชี: ไม่เหลืออะไรในเครื่อง */
export const clearLocalData = () => {
  generation++;
  keysWith("").forEach(removeLocal);
};
