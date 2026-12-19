import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { addDays, relativeThaiDate, localToday } from "../shared/dates";
import { errorText } from "./api";

type NumProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: number | null;
  onChange: (v: number | null) => void;
};

export function Num({ value, onChange, ...rest }: NumProps) {
  return (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      step="any"
      {...rest}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
    />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Notice({ kind = "error", children }: { kind?: "error" | "info" | "ok"; children: ReactNode }) {
  return children ? (
    <p className={`notice ${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </p>
  ) : null;
}

/** จัดการสถานะกำลังทำงานและข้อความผิดพลาดของปุ่มบันทึก */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

export function DateNav({ date, onChange }: { date: string; onChange: (d: string) => void }) {
  const today = localToday();
  return (
    <div className="date-nav">
      <button type="button" className="icon" aria-label="วันก่อนหน้า" onClick={() => onChange(addDays(date, -1))}>
        <Icon name="chevronLeft" />
      </button>
      <label>
        <strong>{relativeThaiDate(date, today)}</strong>
        <input type="date" value={date} max={today} onChange={(e) => e.target.value && onChange(e.target.value)} />
      </label>
      <button type="button" className="icon" aria-label="วันถัดไป" disabled={date >= today} onClick={() => onChange(addDays(date, 1))}>
        <Icon name="chevronRight" />
      </button>
    </div>
  );
}

export function Meter({ label, value, goal, unit }: { label: string; value: number; goal: number | null; unit: string }) {
  const pct = goal ? Math.min(100, (value / goal) * 100) : 0;
  const over = goal != null && value > goal;
  const n = (v: number) => v.toLocaleString("th-TH", { maximumFractionDigits: 0 });
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <span>
          <strong>{n(value)}</strong>
          {goal != null && ` / ${n(goal)}`} {unit}
          {over && <em> เกิน</em>}
        </span>
      </div>
      {goal != null && (
        <div className="meter-track" role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <div className={over ? "over" : ""} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

// ---------- ไอคอน (เส้น 2px ใช้สีตามข้อความ) ----------

const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  plus: "M12 5v14M5 12h14",
  chart: "M4 19h16M6 15l4-4 3 3 5-6",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  chevronLeft: "M15 6l-6 6 6 6",
  chevronRight: "M9 6l6 6-6 6",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  barcode: "M4 6v12M8 6v12M11 6v12M15 6v12M17 6v12M20 6v12",
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon-svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

// ---------- กล่องยืนยัน: ใช้แทน window.confirm ----------

interface ConfirmRequest {
  title: string;
  detail?: string;
  action: string;
  resolve: (ok: boolean) => void;
}

let openConfirm: ((r: ConfirmRequest) => void) | null = null;

/** ถามยืนยันก่อนทำสิ่งที่ย้อนกลับไม่ได้ เช่น ลบ คืนค่า true เมื่อกดยืนยัน */
export function confirmAction(title: string, opts: { detail?: string; action?: string } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    if (!openConfirm) return resolve(window.confirm(title));
    openConfirm({ title, detail: opts.detail, action: opts.action ?? "ลบ", resolve });
  });
}

/** วางไว้ครั้งเดียวที่ระดับบนสุดของแอป */
export function ConfirmHost() {
  const [req, setReq] = useState<ConfirmRequest | null>(null);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    openConfirm = setReq;
    return () => {
      openConfirm = null;
    };
  }, []);
  useEffect(() => {
    if (req && !ref.current?.open) ref.current?.showModal();
  }, [req]);

  const close = (ok: boolean) => {
    ref.current?.close();
    req?.resolve(ok);
    setReq(null);
  };

  return (
    <dialog ref={ref} className="confirm" onCancel={(e) => (e.preventDefault(), close(false))} onClick={(e) => e.target === ref.current && close(false)}>
      {req && (
        <div className="confirm-body">
          <h2>{req.title}</h2>
          {req.detail && <p className="muted">{req.detail}</p>}
          <div className="actions">
            <button className="button" autoFocus onClick={() => close(false)}>
              ยกเลิก
            </button>
            <button className="primary danger-fill" onClick={() => close(true)}>
              {req.action}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
