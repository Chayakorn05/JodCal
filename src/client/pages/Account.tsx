import { useState } from "react";
import { GOAL_BLOCK_MESSAGES, suggestGoal, type Sex } from "../../shared/calc";
import { ACTIVITY_LEVELS, GOAL_MODES, type ActivityLevel, type GoalMode } from "../../shared/constants";
import { changePasswordSchema, goalSchema, profileSchema, type Me } from "../../shared/schemas";
import { api, fmt, notifyChanged } from "../api";
import { useApp } from "../App";
import { Field, Notice, Num, useAction } from "../ui";

export function Account() {
  const { me, setMe } = useApp();
  return (
    <>
      <ProfileForm />
      <GoalForm />
      <PasswordForm />
      <section className="card">
        <h2>บัญชี</h2>
        <p className="muted">{me.email}</p>
        <button className="button" onClick={() => api("POST", "/auth/logout").finally(() => setMe(null))}>
          ออกจากระบบ
        </button>
      </section>
    </>
  );
}

function ProfileForm() {
  const { me, setMe } = useApp();
  const [name, setName] = useState(me.name);
  const [sex, setSex] = useState<Sex | "">(me.sex ?? "");
  const [age, setAge] = useState(me.age);
  const [heightCm, setHeightCm] = useState(me.heightCm);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();

  const save = async () => {
    setSaved(false);
    const ok = await run(async () => {
      const parsed = profileSchema.safeParse({ name, sex, age, heightCm });
      if (!parsed.success) throw new Error("กรอกชื่อ เพศ อายุ (1–120) และส่วนสูง (30–250 ซม.) ให้ครบ");
      setMe(await api<Me>("PUT", "/profile", parsed.data));
      notifyChanged();
    });
    setSaved(ok);
  };

  return (
    <section className="card">
      <h2>โปรไฟล์</h2>
      <Field label="ชื่อ">
        <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="cols three">
        <Field label="เพศ">
          <select value={sex} onChange={(e) => setSex(e.target.value as Sex)}>
            <option value="" disabled>
              เลือก
            </option>
            <option value="male">ชาย</option>
            <option value="female">หญิง</option>
          </select>
        </Field>
        <Field label="อายุ (ปี)">
          <Num value={age} min={1} max={120} step={1} onChange={setAge} />
        </Field>
        <Field label="ส่วนสูง (ซม.)">
          <Num value={heightCm} min={30} max={250} onChange={setHeightCm} />
        </Field>
      </div>
      <p className="hint">
        น้ำหนักปัจจุบัน {me.weightKg != null ? `${me.weightKg} กก.` : "ยังไม่มี"}
        {me.bmi != null && ` · BMI ${me.bmi}`} — บันทึกน้ำหนักได้ที่หน้า <a href="#/progress">ความคืบหน้า</a>
      </p>
      <Notice>{error}</Notice>
      {saved && <Notice kind="ok">บันทึกโปรไฟล์แล้ว</Notice>}
      <button className="primary" disabled={busy} onClick={save}>
        บันทึกโปรไฟล์
      </button>
    </section>
  );
}

function GoalForm() {
  const { me, setMe } = useApp();
  const s = me.goal?.settings;
  const [mode, setMode] = useState<GoalMode>(s?.mode ?? "maintain");
  const [activity, setActivity] = useState<ActivityLevel>(s?.activity ?? "moderate");
  const [targetWeightKg, setTarget] = useState<number | null>(s?.targetWeightKg ?? null);
  const [source, setSource] = useState<"suggested" | "custom">(s?.source ?? "suggested");
  const [customKcal, setCustomKcal] = useState<number | null>(me.goal?.kcal ?? null);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();

  // หน้าเว็บคำนวณเพื่อแสดงตัวอย่างเท่านั้น ค่าที่บันทึกจริง server คำนวณใหม่
  const ready = me.sex != null && me.age != null && me.heightCm != null && me.weightKg != null;
  const suggestion = ready
    ? suggestGoal({ sex: me.sex!, age: me.age!, heightCm: me.heightCm!, weightKg: me.weightKg! }, activity, mode, targetWeightKg)
    : null;
  // โปรไฟล์เปลี่ยนหลังบันทึกเป้าหมาย: เสนอค่าประมาณใหม่ แต่ไม่เปลี่ยนเองจนกว่าจะกดบันทึก
  const current =
    ready && s?.source === "suggested"
      ? suggestGoal({ sex: me.sex!, age: me.age!, heightCm: me.heightCm!, weightKg: me.weightKg! }, s.activity, s.mode, s.targetWeightKg)
      : null;
  const stale = current?.ok && me.goal && current.targets.kcal !== me.goal.kcal ? current.targets.kcal : null;

  // refresh = บันทึกซ้ำด้วยการตั้งค่าเดิมที่เคยบันทึกไว้ เพื่อรับค่าประมาณใหม่
  const save = async (refresh = false) => {
    setSaved(false);
    const ok = await run(async () => {
      const base = refresh && s ? { mode: s.mode, activity: s.activity, targetWeightKg: s.targetWeightKg } : { mode, activity, targetWeightKg };
      const parsed = goalSchema.safeParse(
        refresh || source === "suggested" ? { source: "suggested", ...base } : { source: "custom", ...base, kcal: customKcal },
      );
      if (!parsed.success) throw new Error("เป้าหมายพลังงานต้องเป็นจำนวนเต็ม 1,000–10,000 kcal");
      setMe(await api<Me>("PUT", "/goals", parsed.data));
      notifyChanged();
    });
    setSaved(ok);
  };

  return (
    <section className="card">
      <h2>เป้าหมายพลังงาน</h2>
      {me.goal ? (
        <p className="totals">
          เป้าหมายปัจจุบัน <strong>{fmt(me.goal.kcal)} kcal</strong> · คาร์บ {fmt(me.goal.carbG)} · โปรตีน {fmt(me.goal.proteinG)} · ไขมัน {fmt(me.goal.fatG)} g
        </p>
      ) : (
        <p className="muted">ยังไม่ได้ตั้งเป้าหมาย</p>
      )}
      {stale != null && (
        <Notice kind="info">
          โปรไฟล์ของคุณเปลี่ยนไปตั้งแต่ตั้งเป้าหมาย ค่าประมาณใหม่คือ {fmt(stale)} kcal{" "}
          <button className="link" disabled={busy} onClick={() => (setMode(s!.mode), setActivity(s!.activity), setTarget(s!.targetWeightKg), setSource("suggested"), save(true))}>
            ใช้ค่าประมาณใหม่
          </button>
        </Notice>
      )}

      <div className="cols">
        <Field label="โหมด">
          <select value={mode} onChange={(e) => setMode(e.target.value as GoalMode)}>
            {Object.entries(GOAL_MODES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="ระดับกิจกรรม">
          <select value={activity} onChange={(e) => setActivity(e.target.value as ActivityLevel)}>
            {Object.entries(ACTIVITY_LEVELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="น้ำหนักเป้าหมาย (กก.) — ไม่บังคับ">
        <Num value={targetWeightKg} min={20} max={500} onChange={setTarget} />
      </Field>

      <div className="segmented" role="radiogroup" aria-label="ที่มาของเป้าหมาย">
        <button role="radio" aria-checked={source === "suggested"} onClick={() => setSource("suggested")}>
          ใช้ค่าที่ระบบแนะนำ
        </button>
        <button role="radio" aria-checked={source === "custom"} onClick={() => setSource("custom")}>
          กรอกเอง
        </button>
      </div>

      {source === "suggested" ? (
        !suggestion ? (
          <Notice kind="info">กรอกเพศ อายุ ส่วนสูง และบันทึกน้ำหนักก่อน ระบบจึงจะประมาณเป้าหมายให้ได้</Notice>
        ) : suggestion.ok ? (
          <p className="totals">
            ระบบแนะนำ <strong>{fmt(suggestion.targets.kcal)} kcal</strong> ต่อวัน · คาร์บ {suggestion.targets.carbG} · โปรตีน {suggestion.targets.proteinG} · ไขมัน{" "}
            {suggestion.targets.fatG} g
          </p>
        ) : (
          <Notice>{GOAL_BLOCK_MESSAGES[suggestion.reason]}</Notice>
        )
      ) : (
        <>
          <Field label="เป้าหมายพลังงานต่อวัน (kcal)">
            <Num value={customKcal} step={1} min={1000} max={10000} onChange={setCustomKcal} />
          </Field>
          <p className="hint">ระบบแบ่งคาร์บ โปรตีน และไขมันให้ตามสัดส่วนของโหมดที่เลือก</p>
        </>
      )}
      <Notice>{error}</Notice>
      {saved && <Notice kind="ok">บันทึกเป้าหมายแล้ว</Notice>}
      <button className="primary" disabled={busy || (source === "suggested" && !suggestion?.ok)} onClick={() => save()}>
        บันทึกเป้าหมาย
      </button>
    </section>
  );
}

function PasswordForm() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();

  const save = async () => {
    setSaved(false);
    const ok = await run(async () => {
      const parsed = changePasswordSchema.safeParse({ currentPassword: current, newPassword: next });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      await api("POST", "/auth/password", parsed.data);
    });
    if (ok) {
      setCurrent("");
      setNext("");
      setOpen(false);
    }
    setSaved(ok);
  };

  return (
    <section className="card">
      <div className="row-between">
        <h2>รหัสผ่าน</h2>
        {!open && (
          <button className="button small" onClick={() => (setOpen(true), setSaved(false))}>
            เปลี่ยนรหัสผ่าน
          </button>
        )}
      </div>
      {saved && <Notice kind="ok">เปลี่ยนรหัสผ่านแล้ว อุปกรณ์อื่นที่เคยเข้าสู่ระบบไว้จะต้องเข้าสู่ระบบใหม่</Notice>}
      {open && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Field label="รหัสผ่านปัจจุบัน">
            <input type="password" value={current} maxLength={128} autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} />
          </Field>
          <Field label="รหัสผ่านใหม่ (8 ตัวขึ้นไป)">
            <input type="password" value={next} maxLength={128} autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />
          </Field>
          <Notice>{error}</Notice>
          <div className="actions">
            <button type="button" className="button" onClick={() => setOpen(false)}>
              ยกเลิก
            </button>
            <button className="primary" disabled={busy}>
              บันทึกรหัสผ่านใหม่
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
