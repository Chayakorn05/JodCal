import { useEffect, useState } from "react";
import { GOAL_BLOCK_MESSAGES, suggestGoal, type Sex } from "../../shared/calc";
import { ACTIVITY_LEVELS, GOAL_MODES, REMINDER_MEALS, type ActivityLevel, type GoalMode } from "../../shared/constants";
import {
  changePasswordSchema,
  deleteAccountSchema,
  goalSchema,
  isValidTimeZone,
  profileSchema,
  pushRemindersSchema,
  type MealReminderDto,
  type Me,
  type PushSettingsDto,
  type PushTestResult,
} from "../../shared/schemas";
import { api, ApiError, fmt, notifyChanged, UNAUTHORIZED, useData } from "../api";
import { useApp } from "../App";
import {
  DENIED_PUSH_MESSAGE,
  disableDevicePush,
  enableDevicePush,
  readDevicePushState,
  UNSUPPORTED_PUSH_MESSAGE,
  unsubscribePushBestEffort,
  type PushSupportState,
} from "../push";
import { confirmAction, Field, Notice, Num, useAction } from "../ui";

export function Account() {
  return (
    <>
      <ProfileForm />
      <GoalForm />
      <MealRemindersCard />
      <PasswordForm />
      <AccountCard />
      <DeleteAccountForm />
    </>
  );
}

function AccountCard() {
  const { me, setMe } = useApp();
  const { busy, error, run } = useAction();

  const exportData = () =>
    run(async () => {
      let res: Response;
      try {
        res = await fetch("/api/account/export");
      } catch {
        throw new ApiError(0, "network", "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
      }
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED));
        throw new ApiError(res.status, json?.error?.code ?? "unknown", json?.error?.message ?? "ดาวน์โหลดข้อมูลไม่สำเร็จ");
      }
      const blob = await res.blob();
      const match = res.headers.get("content-disposition")?.match(/filename="([^"]+)"/);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = match?.[1] ?? "jodcal-export.json";
      document.body.append(a);
      a.click();
      a.remove();
      // รอให้เบราว์เซอร์เริ่มดาวน์โหลดก่อนจึงคืนหน่วยความจำ
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });

  const logout = () =>
    run(async () => {
      await unsubscribePushBestEffort();
      await api("POST", "/auth/logout").catch(() => {});
      setMe(null);
    });

  return (
    <section className="card">
      <h2>บัญชี</h2>
      <p className="muted">{me.email}</p>
      <Notice>{error}</Notice>
      <div className="actions">
        <button type="button" className="button" disabled={busy} onClick={exportData}>
          ดาวน์โหลดข้อมูลของฉัน
        </button>
        <button type="button" className="button" disabled={busy} onClick={logout}>
          ออกจากระบบ
        </button>
      </div>
      <p className="hint">ไฟล์ที่ดาวน์โหลดเป็น JSON มีโปรไฟล์ น้ำหนัก มื้ออาหาร ออกกำลังกาย และอาหารของฉัน ไม่รวมไฟล์รูป</p>
    </section>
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

function MealRemindersCard() {
  const { data: settings, error: loadError } = useData(() => api<PushSettingsDto>("GET", "/push/settings"), []);
  const [reminders, setReminders] = useState<MealReminderDto[]>(() =>
    REMINDER_MEALS.map((m) => ({ mealType: m.mealType, time: m.defaultTime, enabled: false })),
  );
  const [device, setDevice] = useState<PushSupportState>({ supported: true, permission: "default", subscribed: false });
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "info"; text: string } | null>(null);
  const { busy, error, setError, run } = useAction();

  const browserTimeZone = (() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return tz && isValidTimeZone(tz) ? tz : "Asia/Bangkok";
    } catch {
      return "Asia/Bangkok";
    }
  })();

  useEffect(() => {
    if (settings) setReminders(settings.reminders);
  }, [settings]);

  useEffect(() => {
    let live = true;
    readDevicePushState(settings?.publicKey).then(
      (s) => live && setDevice(s),
      () => live && setDevice((prev) => ({ ...prev, subscribed: false })),
    );
    return () => {
      live = false;
    };
  }, [settings?.publicKey]);

  const toggleDevice = () => {
    setStatusMsg(null);
    run(async () => {
      if (!settings?.publicKey) throw new Error("ยังโหลดข้อมูลการแจ้งเตือนไม่เสร็จ");
      if (device.subscribed) {
        await disableDevicePush();
        setStatusMsg({ kind: "ok", text: "ปิดการแจ้งเตือนบนเครื่องนี้แล้ว" });
      } else {
        await enableDevicePush(settings.publicKey);
        setStatusMsg({ kind: "ok", text: "เปิดการแจ้งเตือนบนเครื่องนี้แล้ว" });
      }
      setDevice(await readDevicePushState(settings.publicKey));
    });
  };

  const sendTest = () => {
    setStatusMsg(null);
    run(async () => {
      const res = await api<PushTestResult>("POST", "/push/test");
      if (res.sent > 0) {
        setStatusMsg({ kind: "ok", text: `ส่งแจ้งเตือนทดสอบแล้ว (${res.sent} เครื่อง)` });
      } else if (res.failed > 0) {
        throw new Error("ส่งแจ้งเตือนทดสอบไม่สำเร็จ กรุณาเปิดรับแจ้งเตือนบนเครื่องนี้ใหม่");
      } else {
        setStatusMsg({ kind: "info", text: "ยังไม่มีอุปกรณ์ที่เปิดรับการแจ้งเตือน" });
      }
      if (settings?.publicKey) setDevice(await readDevicePushState(settings.publicKey));
    });
  };

  const save = () => {
    setStatusMsg(null);
    run(async () => {
      const parsed = pushRemindersSchema.safeParse({ timeZone: browserTimeZone, reminders });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      const updated = await api<PushSettingsDto>("PUT", "/push/reminders", parsed.data);
      setReminders(updated.reminders);
      // ตั้งเวลาอย่างเดียวไม่พอ ต้องมีเครื่องที่เปิดรับด้วย
      if (updated.reminders.some((r) => r.enabled) && !device.subscribed)
        setStatusMsg({ kind: "info", text: 'บันทึกเวลาแล้ว แต่เครื่องนี้ยังไม่เปิดรับ กด "เปิดบนเครื่องนี้" ถ้าต้องการให้เตือนที่นี่' });
      else setStatusMsg({ kind: "ok", text: "บันทึกการแจ้งเตือนแล้ว" });
    });
  };

  const updateRow = (mealType: MealReminderDto["mealType"], patch: Partial<MealReminderDto>) =>
    setReminders((prev) => prev.map((r) => (r.mealType === mealType ? { ...r, ...patch } : r)));

  return (
    <section className="card">
      <h2>แจ้งเตือนมื้ออาหาร</h2>
      {loadError && <Notice>{loadError}</Notice>}
      {!device.supported && <Notice kind="info">{UNSUPPORTED_PUSH_MESSAGE}</Notice>}
      {device.supported && device.permission === "denied" && <Notice>{DENIED_PUSH_MESSAGE}</Notice>}

      <div className="row-between reminder-device">
        <span className="muted">
          เครื่องนี้: {device.subscribed ? "เปิดรับการแจ้งเตือนแล้ว" : "ยังไม่เปิดรับการแจ้งเตือน"}
        </span>
        <div className="row-actions">
          <button
            type="button"
            className="button small"
            disabled={busy || !settings || !device.supported || device.permission === "denied"}
            onClick={toggleDevice}
          >
            {device.subscribed ? "ปิดบนเครื่องนี้" : "เปิดบนเครื่องนี้"}
          </button>
          <button type="button" className="button small" disabled={busy || !settings} onClick={sendTest}>
            ส่งทดสอบ
          </button>
        </div>
      </div>

      <ul className="reminder-list">
        {REMINDER_MEALS.map((meta) => {
          const item = reminders.find((r) => r.mealType === meta.mealType) ?? {
            mealType: meta.mealType,
            time: meta.defaultTime,
            enabled: false,
          };
          return (
            <li key={meta.mealType} className="reminder-row">
              <label className="reminder-toggle">
                <input
                  type="checkbox"
                  className="switch"
                  checked={item.enabled}
                  onChange={(e) => {
                    setError("");
                    setStatusMsg(null);
                    updateRow(meta.mealType, { enabled: e.target.checked });
                  }}
                />
                <span>{meta.label}</span>
              </label>
              <input
                type="time"
                aria-label={`เวลาแจ้งเตือน${meta.label}`}
                value={item.time}
                onChange={(e) => {
                  setError("");
                  setStatusMsg(null);
                  if (e.target.value) updateRow(meta.mealType, { time: e.target.value });
                }}
              />
            </li>
          );
        })}
      </ul>

      <p className="hint">เขตเวลาของเครื่อง: {browserTimeZone} (ระบบจะข้ามการเตือนหากบันทึกมื้อนั้นแล้ว)</p>
      <Notice>{error}</Notice>
      {statusMsg && <Notice kind={statusMsg.kind}>{statusMsg.text}</Notice>}
      <button type="button" className="primary" disabled={busy || !settings} onClick={save}>
        บันทึกการแจ้งเตือน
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
      <div className="row-between reminder-device">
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

function DeleteAccountForm() {
  const { setMe } = useApp();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const { busy, error, setError, run } = useAction();

  const submit = () =>
    run(async () => {
      const parsed = deleteAccountSchema.safeParse({ currentPassword: password });
      if (!parsed.success) throw new Error("กรุณากรอกรหัสผ่านปัจจุบัน");
      const confirmed = await confirmAction("ลบบัญชีถาวร?", {
        detail: "ข้อมูลทั้งหมดและรูปภาพอาหารจะถูกลบถาวร ไม่สามารถกู้คืนได้",
        action: "ลบบัญชี",
      });
      if (!confirmed) return;
      await api("POST", "/account/delete", parsed.data);
      await unsubscribePushBestEffort(false);
      setMe(null);
    });

  return (
    <section className="card">
      <div className="row-between reminder-device">
        <h2>ลบบัญชี</h2>
        {!open && (
          <button type="button" className="button small danger" onClick={() => (setOpen(true), setError(""))}>
            ลบบัญชี
          </button>
        )}
      </div>
      {open && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <p className="hint">ข้อมูลทั้งหมดรวมถึงมื้ออาหาร น้ำหนัก ออกกำลังกาย อาหารของฉัน และรูปภาพจะถูกลบถาวรและกู้คืนไม่ได้</p>
          <Field label="รหัสผ่านปัจจุบัน">
            <input type="password" value={password} maxLength={128} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Notice>{error}</Notice>
          <div className="actions">
            <button type="button" className="button" onClick={() => (setOpen(false), setPassword(""), setError(""))}>
              ยกเลิก
            </button>
            <button className="primary danger-fill" disabled={busy}>
              ยืนยันลบบัญชี
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
