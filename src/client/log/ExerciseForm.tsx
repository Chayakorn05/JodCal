import { useState } from "react";
import { exerciseKcal, round } from "../../shared/calc";
import { EXERCISES, type ExerciseKind } from "../../shared/constants";
import { localToday } from "../../shared/dates";
import { exerciseSchema } from "../../shared/schemas";
import { useApp } from "../App";
import { api, fmt, notifyChanged } from "../api";
import { Field, Notice, Num, useAction } from "../ui";
import { useDay } from "./shared";

const DURATION_PRESETS = [15, 30, 45, 60] as const;

export function ExerciseForm() {
  const { me, date, setDate, go } = useApp();
  const [activity, setActivity] = useState<ExerciseKind>("brisk_walk");
  const [minutes, setMinutes] = useState<number | null>(30);
  const [day, setDay] = useDay(date);
  const [customKcal, setCustomKcal] = useState<number | null>(null);
  const { busy, error, run } = useAction();
  const metKcal = me.weightKg != null && minutes ? exerciseKcal(EXERCISES[activity].met, me.weightKg, minutes) : null;
  const burned = customKcal != null ? round(customKcal) : metKcal;
  const canSave = customKcal != null || me.weightKg != null;

  const save = () =>
    run(async () => {
      const parsed = exerciseSchema.safeParse({ activity, minutes, date: day, kcal: customKcal });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      await api("POST", "/exercises", parsed.data);
      setDate(day);
      notifyChanged();
      go("home");
    });

  return (
    <div className="builder">
      <section className="card log-card">
        <h2>บันทึกออกกำลังกาย</h2>
        {me.weightKg == null && (
          <Notice kind="info">
            ยังไม่ได้บันทึกน้ำหนัก — กรอกพลังงานที่เผาเอง (เช่น จากนาฬิกา) หรือ <a href="#/progress">ไปบันทึกน้ำหนัก</a> เพื่อให้ระบบคำนวณอัตโนมัติ
          </Notice>
        )}
        <div className="field">
          <span>กิจกรรม</span>
          <div className="chip-grid" role="radiogroup" aria-label="กิจกรรม">
            {(Object.entries(EXERCISES) as [ExerciseKind, (typeof EXERCISES)[ExerciseKind]][]).map(([k, v]) => (
              <button
                key={k}
                type="button"
                className="chip"
                role="radio"
                aria-checked={activity === k}
                onClick={() => setActivity(k)}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
        <div className="cols">
          <Field label="ระยะเวลา (นาที)">
            <Num value={minutes} min={1} max={1440} step={1} onChange={setMinutes} />
          </Field>
          <Field label="วันที่">
            <input type="date" value={day} max={localToday()} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </Field>
        </div>
        <div className="dur-presets" role="group" aria-label="เลือกระยะเวลาด่วน">
          {DURATION_PRESETS.map((m) => (
            <button
              key={m}
              type="button"
              className="chip dur-chip"
              aria-pressed={minutes === m}
              onClick={() => setMinutes(m)}
            >
              {m} นาที
            </button>
          ))}
        </div>
        <Field label="พลังงานที่เผา (kcal) — เว้นว่างให้คำนวณอัตโนมัติ">
          <Num value={customKcal} min={1} max={20000} placeholder="อัตโนมัติ" onChange={setCustomKcal} />
        </Field>
      </section>

      {/* แถบติดล่างแบบเดียวกับฟอร์มมื้ออาหาร ปุ่มบันทึกจึงเห็นตลอด */}
      <div className="builder-bar">
        <Notice>{error}</Notice>
        <div className="builder-row">
          {burned != null && (
            <div className="builder-totals">
              <div className="builder-kcal">
                <strong>{fmt(burned)} kcal</strong>
                <span className="muted">{EXERCISES[activity].label}</span>
              </div>
              <span className="builder-macros">{customKcal != null ? "กรอกเอง" : `ประมาณจากน้ำหนัก ${me.weightKg} กก.`}</span>
            </div>
          )}
          <button type="button" className="primary builder-save" disabled={busy || !canSave} onClick={save}>
            บันทึก
          </button>
        </div>
      </div>
    </div>
  );
}
