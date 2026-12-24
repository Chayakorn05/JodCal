// มื้อที่บันทึกตอนไม่มีเน็ต เก็บในเครื่องแล้วส่งเองเมื่อกลับมาออนไลน์
import { useSyncExternalStore } from "react";
import type { z } from "zod";
import type { mealSchema } from "../shared/schemas";
import { api, ApiError, notifyChanged } from "./api";
import { readLocal, writeLocal } from "./storage";

type MealBody = z.output<typeof mealSchema>;

export interface PendingMeal {
  /** ใช้เป็น id ของมื้อบน server ส่งซ้ำกี่ครั้งก็ได้มื้อเดียว */
  id: string;
  userId: string;
  body: MealBody;
  photo: string | null;
  /** รูปที่อัปโหลดไปแล้วแต่มื้อยังไม่ผ่าน ใช้ซ้ำได้จนกว่า server จะล้างรูปที่ไม่มีเจ้าของ (24 ชม.) */
  uploaded?: { imageId: string; at: number };
  /** server ไม่รับมื้อนี้ ส่งซ้ำก็ไม่ผ่าน ต้องให้ผู้ใช้ตัดสินใจ */
  rejected?: string;
}

const KEY = "outbox";
const MAX_PENDING = 30;
const listeners = new Set<() => void>();
let snapshot: PendingMeal[] = readLocal<PendingMeal[]>(KEY) ?? [];

const refresh = () => {
  snapshot = readLocal<PendingMeal[]>(KEY) ?? [];
  listeners.forEach((l) => l());
};
/** อ่านจากเครื่องใหม่ทุกครั้งก่อนเขียน เพราะแท็บอื่นอาจแก้ไปแล้ว */
const change = (fn: (list: PendingMeal[]) => PendingMeal[]): boolean => {
  const ok = writeLocal(KEY, fn(readLocal<PendingMeal[]>(KEY) ?? []));
  refresh();
  return ok;
};

const subscribe = (l: () => void) => {
  const onStorage = () => refresh();
  listeners.add(l);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
};
export const usePending = (): PendingMeal[] => useSyncExternalStore(subscribe, () => snapshot);
export const pendingCount = () => (readLocal<PendingMeal[]>(KEY) ?? []).length;
export const discardPending = (id: string) => change((list) => list.filter((m) => m.id !== id));
export const refreshPending = refresh;

const REUSE_UPLOAD_MS = 12 * 60 * 60_000;

/** crypto.randomUUID ใช้ไม่ได้เมื่อเปิดผ่าน http ในวงแลน */
function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

async function send(meal: PendingMeal, onUploaded: (uploaded: { imageId: string; at: number }) => void) {
  let imageId = meal.body.imageId;
  if (meal.photo) {
    let uploaded = meal.uploaded;
    if (!uploaded || Date.now() - uploaded.at > REUSE_UPLOAD_MS) {
      uploaded = { imageId: (await api<{ imageId: string }>("POST", "/images", { imageBase64: meal.photo })).imageId, at: Date.now() };
      onUploaded(uploaded);
    }
    imageId = uploaded.imageId;
  }
  await api("POST", "/meals", { ...meal.body, imageId, id: meal.id });
}

/** ลองใหม่ภายหลังได้: เน็ตหลุด server ขัดข้อง ส่งถี่เกินไป หรือ session หมดอายุ */
const isTemporary = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || e.status >= 500 || e.status === 429 || e.status === 401;

/** บันทึกมื้อใหม่ ถ้าไม่มีเน็ตจะเก็บไว้ในเครื่องแทน (คืน "queued") */
export async function createMeal(userId: string, body: MealBody, photo: string | null = null): Promise<"saved" | "queued"> {
  const meal: PendingMeal = { id: newId(), userId, body, photo };
  try {
    await send(meal, (uploaded) => (meal.uploaded = uploaded));
    notifyChanged();
    return "saved";
  } catch (e) {
    // เฉพาะตอนติดต่อ server ไม่ได้ ถ้า server ตอบว่าผิดต้องให้ผู้ใช้เห็นทันที
    if (!(e instanceof ApiError) || e.status !== 0) throw e;
    if (pendingCount() >= MAX_PENDING) throw new Error(`มีมื้อรอส่ง ${MAX_PENDING} มื้อแล้ว ต่อเน็ตก่อนจึงจะบันทึกเพิ่มได้`);
    if (!change((list) => [...list, meal])) throw new Error("ไม่มีเน็ต และพื้นที่ในเครื่องไม่พอเก็บมื้อนี้ไว้ ลองเอารูปออกแล้วบันทึกใหม่");
    return "queued";
  }
}

let sending = false;
/** ส่งมื้อที่ค้างตามลำดับ หยุดเมื่อเจอปัญหาชั่วคราว */
export async function sendPending(userId: string) {
  if (sending) return;
  sending = true;
  let sent = 0;
  try {
    for (const meal of (readLocal<PendingMeal[]>(KEY) ?? []).filter((m) => m.userId === userId && !m.rejected)) {
      try {
        await send(meal, (uploaded) => change((list) => list.map((m) => (m.id === meal.id ? { ...m, uploaded } : m))));
        discardPending(meal.id);
        sent++;
      } catch (e) {
        if (isTemporary(e)) break;
        change((list) => list.map((m) => (m.id === meal.id ? { ...m, rejected: (e as Error).message } : m)));
      }
    }
  } finally {
    sending = false;
    if (sent > 0) notifyChanged();
  }
}
