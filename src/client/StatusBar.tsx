import { useEffect, useState, useSyncExternalStore } from "react";
import { api, isOffline, onOfflineChange } from "./api";
import { discardPending, sendPending, usePending } from "./outbox";
import { reloadForUpdate, useUpdateReady } from "./updates";

const RETRY_MS = 20_000;

/** แถบแจ้งว่าออฟไลน์ มีมื้อรอส่ง หรือมีเวอร์ชันใหม่ */
export function StatusBar({ userId }: { userId: string }) {
  const offline = useSyncExternalStore(onOfflineChange, isOffline);
  const pending = usePending().filter((m) => m.userId === userId);
  const waiting = pending.filter((m) => !m.rejected);
  const rejected = pending.filter((m) => m.rejected);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const now = () => setRetry((n) => n + 1);
    const visible = () => document.visibilityState === "visible" && now();
    window.addEventListener("online", now);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("online", now);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);

  // มีมื้อรอส่งก็ลองส่ง ไม่มีแต่ยังออฟไลน์ก็ถาม server เบา ๆ ว่ากลับมาหรือยัง (navigator.onLine เชื่อไม่ได้เสมอไป)
  const hasWaiting = waiting.length > 0;
  useEffect(() => {
    if (!hasWaiting && !offline) return;
    const attempt = () => (hasWaiting ? sendPending(userId) : api("GET", "/health").catch(() => {}));
    if (retry > 0 || !offline) void attempt();
    const timer = setInterval(attempt, RETRY_MS);
    return () => clearInterval(timer);
  }, [hasWaiting, offline, userId, retry]);

  return (
    <div className="status-bar">
      <UpdateNotice />
      {(offline || hasWaiting) && (
        <p className="notice info" role="status">
          {offline ? "ไม่มีเน็ต กำลังแสดงข้อมูลที่โหลดไว้ล่าสุด" : "กำลังส่งมื้อที่ค้างอยู่"}
          {hasWaiting && ` · รอส่ง ${waiting.length} มื้อ (${waiting.map((m) => m.body.name).join(", ")}) ยอดของวันยังไม่รวมมื้อนี้`}
        </p>
      )}
      {rejected.map((m) => (
        <p key={m.id} className="notice error" role="alert">
          ส่งมื้อ "{m.body.name}" ไม่ได้: {m.rejected}{" "}
          <button type="button" className="link" onClick={() => discardPending(m.id)}>
            ลบมื้อนี้
          </button>
        </p>
      ))}
    </div>
  );
}

export function UpdateNotice() {
  if (!useUpdateReady()) return null;
  return (
    <p className="notice ok update-notice" role="status">
      <span>มีเวอร์ชันใหม่</span>
      <button type="button" className="primary small" onClick={reloadForUpdate}>
        อัปเดต
      </button>
    </p>
  );
}
