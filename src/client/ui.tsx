import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { addDays, formatThaiDate, localToday } from "../shared/dates";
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
        ‹
      </button>
      <label>
        <strong>{date === today ? "วันนี้" : formatThaiDate(date)}</strong>
        <input type="date" value={date} max={today} onChange={(e) => e.target.value && onChange(e.target.value)} />
      </label>
      <button type="button" className="icon" aria-label="วันถัดไป" disabled={date >= today} onClick={() => onChange(addDays(date, 1))}>
        ›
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
