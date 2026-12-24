import { useEffect, useState } from "react";
import { cachedResponse, rememberResponse, storageGeneration } from "./storage";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const CHANGED = "jodcal:changed";
export const UNAUTHORIZED = "jodcal:unauthorized";

/** บันทึกหรือลบแล้วเรียกตัวนี้ ทุกหน้าที่เปิดอยู่จะโหลดข้อมูลใหม่ */
export const notifyChanged = () => window.dispatchEvent(new Event(CHANGED));

// ---------- ออฟไลน์: รู้จากผลของคำขอล่าสุด ----------
let offline = false;
const offlineListeners = new Set<() => void>();
const setOffline = (next: boolean) => {
  if (offline === next) return;
  offline = next;
  offlineListeners.forEach((l) => l());
  // กลับมาออนไลน์: ทุกหน้าที่แสดงข้อมูลเก่าอยู่ต้องโหลดใหม่
  if (!next) notifyChanged();
};
export const isOffline = () => offline;
export const onOfflineChange = (l: () => void) => {
  offlineListeners.add(l);
  return () => void offlineListeners.delete(l);
};

/** เน็ตที่ต่อติดแต่ไม่มีข้อมูลวิ่งต้องไม่ค้างตลอดไป (AI วิเคราะห์รูปใช้เวลานานกว่าคำขออื่น) */
const timeoutFor = (url: string) => (url.startsWith("/ai/") ? 125_000 : 25_000);

export async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const generation = storageGeneration();
  let res: Response;
  try {
    res = await fetch(`/api${url}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutFor(url)),
    });
  } catch {
    setOffline(true);
    const saved = method === "GET" ? cachedResponse<T>(url) : null;
    if (saved) return saved;
    throw new ApiError(0, "network", "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
  }
  setOffline(false);
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith("/auth/")) window.dispatchEvent(new Event(UNAUTHORIZED));
    throw new ApiError(res.status, json?.error?.code ?? "unknown", json?.error?.message ?? "เกิดข้อผิดพลาด");
  }
  if (method === "GET" && generation === storageGeneration()) rememberResponse(url, json);
  return json as T;
}

export function useData<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    let live = true;
    let latest = 0;
    // รับเฉพาะคำตอบของคำขอล่าสุด คำตอบเก่าที่มาช้าจะได้ไม่ทับข้อมูลใหม่
    const run = () => {
      const seq = ++latest;
      load().then(
        (data) => live && seq === latest && setState({ data }),
        (e: Error) => live && seq === latest && setState((s) => ({ ...s, error: e.message })),
      );
    };
    run();
    window.addEventListener(CHANGED, run);
    return () => {
      live = false;
      window.removeEventListener(CHANGED, run);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : "เกิดข้อผิดพลาด");
export const fmt = (n: number, digits = 0) =>
  n.toLocaleString("th-TH", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
