// service worker: เปิดแอปได้ตอนไม่มีเน็ต และบอกเมื่อมีเวอร์ชันใหม่
import { useSyncExternalStore } from "react";

const CHECK_MS = 30 * 60_000;
let waiting: ServiceWorker | null = null;
let ready = false;
const listeners = new Set<() => void>();
const markReady = (worker: ServiceWorker | null) => {
  waiting = worker;
  ready = true;
  listeners.forEach((l) => l());
};

export const useUpdateReady = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => ready,
  );

export function reloadForUpdate() {
  const reload = () => window.location.reload();
  if (!waiting) return reload();
  // รอให้ตัวใหม่เข้าคุมหน้าก่อนโหลดใหม่ ถ้าไม่ตอบก็โหลดใหม่เลย เพราะหน้าเว็บเอาของใหม่จากเน็ตก่อนอยู่แล้ว
  navigator.serviceWorker.addEventListener("controllerchange", reload, { once: true });
  setTimeout(reload, 3000);
  waiting.postMessage("skip-waiting");
}

/** ไฟล์หลักของเวอร์ชันที่ worker นี้เก็บไว้ */
const entryOf = (worker: ServiceWorker) =>
  new Promise<string | null>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => resolve(typeof e.data === "string" ? e.data : null);
    setTimeout(() => resolve(null), 3000);
    worker.postMessage("entry", [port2]);
  });
const pageEntry = () => new URL(document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src ?? "/", window.location.href).pathname;

export async function startServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const container = navigator.serviceWorker;
  // ไฟล์ของเวอร์ชันเก่าถูกลบจาก server แล้ว
  window.addEventListener("vite:preloadError", () => markReady(null));
  // แท็บอื่นอัปเดตไปแล้ว: ถ้าหน้านี้ยังรันโค้ดเก่า ให้ผู้ใช้เลือกเวลาโหลดใหม่เอง
  container.addEventListener("controllerchange", async () => {
    const entry = container.controller && (await entryOf(container.controller));
    if (entry && entry !== pageEntry()) markReady(null);
  });
  try {
    const reg = await container.register("/sw.js");
    const onInstalled = async (worker: ServiceWorker) => {
      if (!container.controller && !reg.active) return; // ติดตั้งครั้งแรก เริ่มทำงานเองอยู่แล้ว
      // หน้านี้โหลดของใหม่จากเน็ตมาแล้ว ไม่ต้องรบกวนผู้ใช้
      if ((await entryOf(worker)) === pageEntry()) worker.postMessage("skip-waiting");
      else markReady(worker);
    };
    const watch = (worker: ServiceWorker | null) => {
      if (!worker) return;
      const check = () => worker.state === "installed" && void onInstalled(worker);
      check();
      worker.addEventListener("statechange", check);
    };
    watch(reg.waiting);
    watch(reg.installing);
    reg.addEventListener("updatefound", () => watch(reg.installing));
    const update = () => void reg.update().catch(() => {});
    setInterval(update, CHECK_MS);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && update());
  } catch {
    // ใช้แอปแบบออนไลน์ได้ตามปกติ
  }
}
