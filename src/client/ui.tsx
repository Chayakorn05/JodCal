import { useEffect, useId, useRef, useState, type ChangeEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { isUnlikelyBody } from "../shared/calc";
import type { MealType } from "../shared/constants";
import { addDays, relativeThaiDate, localToday } from "../shared/dates";
import { errorText } from "./api";

type NumProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: number | null;
  onChange: (v: number | null) => void;
};

/** มือถือและแท็บเล็ต: แยกปุ่มถ่ายกับปุ่มเลือก เพราะตัวเลือกรูปของ Android รุ่นใหม่ไม่มีกล้องให้ */
export const HAS_CAMERA_BUTTON = window.matchMedia("(pointer: coarse)").matches;

/** ช่องรับรูปที่ซ่อนอยู่ในปุ่ม camera = เปิดกล้องทันที ไม่ใส่ = เปิดคลังรูป */
export function PhotoInput({ camera, ...rest }: { camera?: boolean; disabled?: boolean; onChange: (e: ChangeEvent<HTMLInputElement>) => void }) {
  return <input type="file" accept="image/*" capture={camera ? "environment" : undefined} className="visually-hidden" {...rest} />;
}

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

/** ช่องรหัสผ่านที่กดดูตัวอักษรได้ ปุ่มอยู่นอก label ไม่งั้นชื่อปุ่มจะไปรวมกับชื่อช่อง */
export function PasswordField({ label, value, onChange, ...rest }: { label: string; value: string; onChange: (v: string) => void; autoComplete: string; required?: boolean }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="password-box">
        <input
          {...rest}
          id={id}
          type={shown ? "text" : "password"}
          value={value}
          maxLength={128}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
        />
        <button type="button" className="icon" aria-label={shown ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"} onClick={() => setShown(!shown)}>
          <Icon name={shown ? "eyeOff" : "eye"} size={20} />
        </button>
      </div>
    </div>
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
  image: "M4 5h16v14H4zM4 16l4.5-4.5 4 4L15 13l5 5M15.5 9.5h.01",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  barcode: "M4 6v12M8 6v12M11 6v12M15 6v12M17 6v12M20 6v12",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  sparkles: "M11 4l1.800 5.200L18 11l-5.200 1.800L11 18l-1.800-5.200L4 11l5.200-1.800zM19 16v5M16.500 18.500h5",
  eye: "M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M4 4l16 16M10 5.700A9.500 9.500 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a17 17 0 0 1-2.800 3.500M6.300 7.300A16.500 16.500 0 0 0 2.500 12S6 18.500 12 18.500a9 9 0 0 0 4-.9M10 10a3 3 0 0 0 4 4",
  bolt: "M13 3 5 14h6l-1 7 8-11h-6z",
  run: "M13 5.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0zM5 12l3-4 5 1-3 5 4 2v5M9 15l-2 3H4M13 9l3 3h3",
  scale: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 11a4 4 0 0 1 8 0zM12 11l1.5-2",
  calendar: "M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM4 11h16M8 3.5V8M16 3.5V8",
  flame: "M12 3c1 4 5 5.500 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 .3 1.500 1 2 1.500 2C11 8.500 10.500 6 12 3z",
  sunrise: "M3 18h18M6 18a6 6 0 0 1 12 0M12 4v4M4.500 9.500l2 2M19.500 9.500l-2 2",
  bowl: "M3 11h18a9 9 0 0 1-6 8v1H9v-1a9 9 0 0 1-6-8zM9 4c-1 1.500 1 2.500 0 4M14 4c-1 1.500 1 2.500 0 4",
  moon: "M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z",
  cookie: "M12 3a9 9 0 1 0 9 9 4 4 0 0 1-4.500-4.500A4 4 0 0 1 12 3zM8.500 10v.01M9 15.500v.01M14 14.500v.01",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15zM10 21h4",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12v.01",
  lock: "M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM8 11V8a4 4 0 0 1 8 0v3",
  download: "M12 4v11M7.500 11l4.500 4.500 4.500-4.500M5 20h14",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5",
  edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  copy: "M9 9h10v11H9zM5 15V4h10",
  close: "M6 6l12 12M18 6 6 18",
  logout: "M14 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h8M10 12h11M17.500 8.500 21 12l-3.500 3.500",
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon-svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** ไอคอนประจำมื้อ ใช้คู่กับคลาส .meal-icon.<มื้อ> */
export const MEAL_ICONS: Record<MealType, IconName> = { breakfast: "sunrise", lunch: "bowl", dinner: "moon", snack: "cookie" };

export function MealIcon({ type }: { type: MealType }) {
  return (
    <span className={`meal-icon ${type}`}>
      <Icon name={MEAL_ICONS[type]} />
    </span>
  );
}

/** แผงเลื่อนขึ้นจากขอบล่าง แตะพื้นหลังหรือกด Esc เพื่อปิด */
export function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} className="sheet" aria-label={title} onCancel={(e) => (e.preventDefault(), onClose())} onClick={(e) => e.target === ref.current && onClose()}>
      {open && (
        <div className="sheet-body">
          <div className="row-between">
            <h2>{title}</h2>
            <button type="button" className="icon" aria-label="ปิด" onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

// ---------- กล่องยืนยัน: ใช้แทน window.confirm ----------

interface ConfirmRequest {
  title: string;
  detail?: string;
  action: string;
  cancel: string;
  resolve: (ok: boolean) => void;
}

let openConfirm: ((r: ConfirmRequest) => void) | null = null;

/** ถามยืนยันก่อนทำสิ่งที่ย้อนกลับไม่ได้ เช่น ลบ คืนค่า true เมื่อกดยืนยัน */
export function confirmAction(title: string, opts: { detail?: string; action?: string; cancel?: string } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    if (!openConfirm) return resolve(window.confirm(title));
    openConfirm({ title, detail: opts.detail, action: opts.action ?? "ลบ", cancel: opts.cancel ?? "ยกเลิก", resolve });
  });
}

/** ถามก่อนใช้ส่วนสูงกับน้ำหนักที่ดูผิดปกติ คืนค่า true เมื่อค่าปกติหรือผู้ใช้ยืนยันว่าถูกแล้ว */
export async function confirmBody(weightKg: number | null, heightCm: number | null): Promise<boolean> {
  if (weightKg == null || heightCm == null || !isUnlikelyBody(weightKg, heightCm)) return true;
  return confirmAction(`ส่วนสูง ${heightCm} ซม. น้ำหนัก ${weightKg} กก. ใช่ไหม`, {
    detail: "ตัวเลขดูผิดปกติ อาจกรอกส่วนสูงกับน้ำหนักสลับช่องกัน",
    action: "ใช่ ถูกแล้ว",
    cancel: "กลับไปแก้",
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
              {req.cancel}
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
