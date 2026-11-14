import { useState } from "react";
import { GOAL_BLOCK_MESSAGES, suggestGoal, type Sex } from "../../shared/calc";
import { ACTIVITY_LEVELS, GOAL_MODES, type ActivityLevel, type GoalMode } from "../../shared/constants";
import { localToday } from "../../shared/dates";
import { profileSchema, weightLogSchema, type Me } from "../../shared/schemas";
import { api, fmt } from "../api";
import { Field, Notice, Num, useAction } from "../ui";

export const ACTIVITY_HINTS: Record<ActivityLevel, string> = {
  low: "นั่งทำงานเป็นส่วนใหญ่",
  moderate: "ขยับตัวหรือออกกำลังกายบ้าง",
  high: "ใช้แรงหรือออกกำลังกายเกือบทุกวัน",
};

/** ตั้งค่าครั้งแรกหลังสมัคร: โปรไฟล์ น้ำหนัก และเป้าหมาย จบในจอเดียว */
export function Setup({ me, onDone, onSkip }: { me: Me; onDone: (me: Me) => void; onSkip: () => void }) {
  const [sex, setSex] = useState<Sex | null>(me.sex);
  const [age, setAge] = useState(me.age);
  const [heightCm, setHeightCm] = useState(me.heightCm);
  const [weightKg, setWeightKg] = useState(me.weightKg);
  const [mode, setMode] = useState<GoalMode>("maintain");
  const [activity, setActivity] = useState<ActivityLevel>("moderate");
  const { busy, error, run } = useAction();

  const filled = sex != null && age != null && heightCm != null && weightKg != null;
  const suggestion = filled ? suggestGoal({ sex, age, heightCm, weightKg }, activity, mode, null) : null;

  const save = () =>
    run(async () => {
      const profile = profileSchema.safeParse({ name: me.name, sex, age, heightCm });
      const weight = weightLogSchema.safeParse({ date: localToday(), weightKg });
      if (!profile.success || !weight.success)
        throw new Error("กรอกให้ครบ: เพศ อายุ (1–120) ส่วนสูง (30–250 ซม.) และน้ำหนัก (20–500 กก.)");
      await api("PUT", "/profile", profile.data);
      let next = await api<Me>("PUT", "/weight-logs", weight.data);
      // ถ้าระบบประมาณเป้าหมายให้ไม่ได้ (เช่น อายุต่ำกว่า 18) ก็เริ่มใช้งานได้ โดยยังไม่มีเป้า
      if (suggestion?.ok) next = await api<Me>("PUT", "/goals", { source: "suggested", mode, activity, targetWeightKg: null });
      onDone(next);
    });

  return (
    <main className="auth">
      <h1>JodCal</h1>
      <p className="muted">ยินดีต้อนรับ {me.name} — กรอกข้อมูลนี้ครั้งเดียว ระบบจะคำนวณเป้าหมายพลังงานต่อวันให้</p>
      <div className="card">
        <h2>ข้อมูลร่างกาย</h2>
        <div className="segmented" role="radiogroup" aria-label="เพศ">
          <button role="radio" aria-checked={sex === "female"} onClick={() => setSex("female")}>
            หญิง
          </button>
          <button role="radio" aria-checked={sex === "male"} onClick={() => setSex("male")}>
            ชาย
          </button>
        </div>
        <div className="cols three">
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

        <h2>เป้าหมายของคุณ</h2>
        <div className="choices" role="radiogroup" aria-label="เป้าหมาย">
          {(Object.keys(GOAL_MODES) as GoalMode[]).map((k) => (
            <button key={k} role="radio" aria-checked={mode === k} onClick={() => setMode(k)}>
              <strong>{GOAL_MODES[k].label}</strong>
            </button>
          ))}
        </div>

        <h2>กิจกรรมในแต่ละวัน</h2>
        <div className="choices" role="radiogroup" aria-label="ระดับกิจกรรม">
          {(Object.keys(ACTIVITY_LEVELS) as ActivityLevel[]).map((k) => (
            <button key={k} role="radio" aria-checked={activity === k} onClick={() => setActivity(k)}>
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
        <Notice>{error}</Notice>
        <button className="primary" disabled={busy || !filled} onClick={save}>
          เริ่มใช้งาน
        </button>
        <button className="link" onClick={onSkip}>
          ข้ามไปก่อน
        </button>
      </div>
    </main>
  );
}
