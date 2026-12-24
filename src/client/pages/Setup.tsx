import { useState } from "react";
import { GOAL_BLOCK_MESSAGES, suggestGoal, type Sex } from "../../shared/calc";
import { ACTIVITY_LEVELS, GOAL_MODES, type ActivityLevel, type GoalMode } from "../../shared/constants";
import { localToday } from "../../shared/dates";
import { profileSchema, weightLogSchema, type Me } from "../../shared/schemas";
import { api, fmt } from "../api";
import { confirmBody, Field, Notice, Num, useAction } from "../ui";

export const ACTIVITY_HINTS: Record<ActivityLevel, string> = {
  low: "นั่งทำงานเป็นส่วนใหญ่",
  moderate: "ขยับตัวหรือออกกำลังกายบ้าง",
  high: "ใช้แรงหรือออกกำลังกายเกือบทุกวัน",
};

const GOAL_HINTS: Record<GoalMode, string> = {
  maintain: "คุมพลังงานให้สมดุล คงน้ำหนักปัจจุบัน",
  lose: "ลดพลังงานลงเล็กน้อยอย่างค่อยเป็นค่อยไป",
  gain: "เพิ่มพลังงานและโปรตีนเพื่อสร้างกล้ามเนื้อ",
};

const STEPS = ["ข้อมูลร่างกาย", "เป้าหมายของคุณ", "กิจกรรมในแต่ละวัน"] as const;

/** ตั้งค่าครั้งแรกหลังสมัคร: โปรไฟล์ น้ำหนัก และเป้าหมาย แบ่งทีละขั้น */
export function Setup({ me, onDone, onSkip }: { me: Me; onDone: (me: Me) => void; onSkip: () => void }) {
  const [step, setStep] = useState(0);
  const [sex, setSex] = useState<Sex | null>(me.sex);
  const [age, setAge] = useState(me.age);
  const [heightCm, setHeightCm] = useState(me.heightCm);
  const [weightKg, setWeightKg] = useState(me.weightKg);
  const [mode, setMode] = useState<GoalMode>("maintain");
  const [activity, setActivity] = useState<ActivityLevel>("moderate");
  const { busy, error, setError, run } = useAction();

  const filled = sex != null && age != null && heightCm != null && weightKg != null;
  const suggestion = filled ? suggestGoal({ sex, age, heightCm, weightKg }, activity, mode, null) : null;

  const validateBody = () => {
    const profile = profileSchema.safeParse({ name: me.name, sex, age, heightCm });
    const weight = weightLogSchema.safeParse({ date: localToday(), weightKg });
    if (!profile.success || !weight.success) {
      return { ok: false as const, message: "กรอกให้ครบ: เพศ อายุ (1–120) ส่วนสูง (30–250 ซม.) และน้ำหนัก (20–500 กก.)" };
    }
    return { ok: true as const, profile: profile.data, weight: weight.data };
  };

  const nextStep = async () => {
    if (step === 0) {
      const check = validateBody();
      if (!check.ok) return setError(check.message);
      setError("");
      if (!(await confirmBody(weightKg, heightCm))) return;
    }
    setError("");
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const prevStep = () => {
    setError("");
    setStep((s) => Math.max(0, s - 1));
  };

  const save = () =>
    run(async () => {
      const check = validateBody();
      if (!check.ok) throw new Error(check.message);
      await api("PUT", "/profile", check.profile);
      let next = await api<Me>("PUT", "/weight-logs", check.weight);
      // ถ้าระบบประมาณเป้าหมายให้ไม่ได้ (เช่น อายุต่ำกว่า 18) ก็เริ่มใช้งานได้ โดยยังไม่มีเป้า
      if (suggestion?.ok) next = await api<Me>("PUT", "/goals", { source: "suggested", mode, activity, targetWeightKg: null });
      onDone(next);
    });

  return (
    <main className="auth auth-center">
      <div className="auth-brand">
        <img src="/icon.svg" alt="" className="auth-logo" width={72} height={72} />
        <h1>JodCal</h1>
        <p className="muted">ยินดีต้อนรับ {me.name} — กรอกข้อมูลนี้ครั้งเดียว ระบบจะคำนวณเป้าหมายพลังงานต่อวันให้</p>
      </div>

      <div className="card">
        <div className="setup-progress" aria-label={`ขั้นตอนที่ ${step + 1} จาก ${STEPS.length}`}>
          <div className="row-between">
            <span className="setup-step-label">
              ขั้นตอนที่ {step + 1} จาก {STEPS.length}
            </span>
            <span className="muted">{STEPS[step]}</span>
          </div>
          <div className="step-bars" aria-hidden="true">
            {STEPS.map((label, i) => (
              <span key={label} className={`step-bar${i <= step ? " active" : ""}`} />
            ))}
          </div>
        </div>

        <h2>{STEPS[step]}</h2>

        {step === 0 && (
          <>
            <div className="choices two" role="radiogroup" aria-label="เพศ">
              <button type="button" role="radio" aria-checked={sex === "female"} onClick={() => (setSex("female"), setError(""))}>
                <strong>หญิง</strong>
              </button>
              <button type="button" role="radio" aria-checked={sex === "male"} onClick={() => (setSex("male"), setError(""))}>
                <strong>ชาย</strong>
              </button>
            </div>
            <div className="cols three setup-metrics">
              <Field label="อายุ (ปี)">
                <Num value={age} min={1} max={120} step={1} onChange={setAge} />
              </Field>
              <Field label="ส่วนสูง (ซม.)">
                <Num value={heightCm} min={30} max={250} onChange={setHeightCm} />
              </Field>
              <Field label="น้ำหนัก (กก.)">
                <Num value={weightKg} min={20} max={500} onChange={setWeightKg} />
              </Field>
            </div>
          </>
        )}

        {step === 1 && (
          <div className="choices" role="radiogroup" aria-label="เป้าหมาย">
            {(Object.keys(GOAL_MODES) as GoalMode[]).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)}>
                <strong>{GOAL_MODES[k].label}</strong>
                <span>{GOAL_HINTS[k]}</span>
              </button>
            ))}
          </div>
        )}

        {step === 2 && (
          <>
            <div className="choices" role="radiogroup" aria-label="ระดับกิจกรรม">
              {(Object.keys(ACTIVITY_LEVELS) as ActivityLevel[]).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={activity === k} onClick={() => setActivity(k)}>
                  <strong>{ACTIVITY_LEVELS[k].label}</strong>
                  <span>{ACTIVITY_HINTS[k]}</span>
                </button>
              ))}
            </div>

            {suggestion?.ok && (
              <p className="totals">
                เป้าหมายที่แนะนำ <strong>{fmt(suggestion.targets.kcal)} kcal</strong> ต่อวัน (ปรับได้ภายหลังที่หน้าบัญชี)
              </p>
            )}
            {suggestion && !suggestion.ok && (
              <Notice kind="info">{GOAL_BLOCK_MESSAGES[suggestion.reason]} คุณยังเริ่มบันทึกได้ และตั้งเป้าหมายเองภายหลังที่หน้าบัญชี</Notice>
            )}
          </>
        )}

        <Notice>{error}</Notice>

        <div className="actions">
          {step > 0 && (
            <button type="button" className="button" disabled={busy} onClick={prevStep}>
              ย้อนกลับ
            </button>
          )}
          {step < STEPS.length - 1 ? (
            <button type="button" className="primary" disabled={step === 0 && !filled} onClick={nextStep}>
              ถัดไป
            </button>
          ) : (
            <button type="button" className="primary" disabled={busy || !filled} onClick={save}>
              เริ่มใช้งาน
            </button>
          )}
        </div>

        <button type="button" className="link setup-skip" onClick={onSkip}>
          ข้ามไปก่อน
        </button>
      </div>
    </main>
  );
}
