import { api } from "./api";

export const UNSUPPORTED_PUSH_MESSAGE =
  "เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน (หากใช้ iPhone/iPad ต้องกดเพิ่มลงหน้าจอโฮมก่อน แล้วเปิดแอปจากหน้าจอโฮม)";
export const DENIED_PUSH_MESSAGE =
  "คุณเคยปิดกั้นการแจ้งเตือนไว้ กรุณาเปิดอนุญาตการแจ้งเตือนในการตั้งค่าเบราว์เซอร์สำหรับเว็บไซต์นี้";

export type PushSupportState = {
  supported: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
};

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    window.isSecureContext
  );
}

function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded = base64Url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (base64Url.length % 4)) % 4);
  const raw = atob(padded);
  const buffer = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function subscriptionMatchesKey(sub: PushSubscription, publicKey: string): boolean {
  const current = sub.options?.applicationServerKey;
  if (!current) return false;
  const expected = urlBase64ToUint8Array(publicKey);
  const actual = new Uint8Array(current);
  if (actual.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i += 1) {
    if (actual[i] !== expected[i]) return false;
  }
  return true;
}

async function sendSubscriptionToServer(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON();
  const endpoint = json.endpoint ?? sub.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    throw new Error("ข้อมูลการสมัครรับแจ้งเตือนจากเบราว์เซอร์ไม่ครบถ้วน");
  }
  await api("POST", "/push/subscribe", {
    endpoint,
    keys: { p256dh, auth },
  });
}

/** ตรวจสอบสถานะการแจ้งเตือนของเครื่องนี้โดยไม่ขอ permission */
export async function readDevicePushState(publicKey?: string): Promise<PushSupportState> {
  if (!isPushSupported()) {
    return { supported: false, permission: "unsupported", subscribed: false };
  }
  const permission = Notification.permission;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) {
    return { supported: true, permission, subscribed: false };
  }
  let sub = await reg.pushManager.getSubscription();
  if (sub && publicKey && !subscriptionMatchesKey(sub, publicKey)) {
    if (permission === "granted") {
      // คีย์ VAPID ของเซิร์ฟเวอร์เปลี่ยน: ยกเลิกของเดิมแล้วสมัครใหม่ด้วยคีย์ล่าสุดอัตโนมัติ
      await sub.unsubscribe().catch(() => {});
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await sendSubscriptionToServer(sub);
    } else {
      return { supported: true, permission, subscribed: false };
    }
  }
  // ยืนยันกับเซิร์ฟเวอร์ว่าเครื่องนี้เป็นของบัญชีที่ล็อกอินอยู่ เผื่อสลับบัญชีโดยไม่ได้ออกจากระบบหรือเซิร์ฟเวอร์กู้คืนข้อมูลเก่า
  else if (sub && permission === "granted") await sendSubscriptionToServer(sub);
  return { supported: true, permission, subscribed: sub !== null };
}

/** เปิดการแจ้งเตือนบนเครื่องนี้ (ขอ permission เฉพาะเมื่อผู้ใช้กด) */
export async function enableDevicePush(publicKey: string): Promise<void> {
  if (!isPushSupported()) throw new Error(UNSUPPORTED_PUSH_MESSAGE);
  if (Notification.permission === "denied") throw new Error(DENIED_PUSH_MESSAGE);
  if (Notification.permission === "default") {
    const result = await Notification.requestPermission();
    if (result === "denied") throw new Error(DENIED_PUSH_MESSAGE);
    if (result !== "granted") throw new Error("ไม่ได้รับอนุญาตให้แสดงการแจ้งเตือน");
  }

  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !subscriptionMatchesKey(sub, publicKey)) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  await sendSubscriptionToServer(sub);
}

/** ปิดการแจ้งเตือนบนเครื่องนี้ */
export async function disableDevicePush(): Promise<void> {
  if (!isPushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api("POST", "/push/unsubscribe", { endpoint: sub.endpoint });
  await sub.unsubscribe();
}

/**
 * ยกเลิกการรับแจ้งเตือนเครื่องนี้แบบ best-effort ไม่เกิน 2 วินาที
 * ออกจากระบบ: เรียกก่อน logout / ลบบัญชี: เรียกหลังลบสำเร็จด้วย tellServer = false เพราะแถวที่เซิร์ฟเวอร์ถูกลบไปแล้ว
 */
export async function unsubscribePushBestEffort(tellServer = true): Promise<void> {
  if (!isPushSupported()) return;
  const work = (async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    if (tellServer) await api("POST", "/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  })();
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 2000));
  await Promise.race([work.catch(() => {}), timeout]);
}
