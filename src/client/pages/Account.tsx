import { useEffect, useState } from "react";
import { carbToFit, GOAL_BLOCK_MESSAGES, macroKcal, macrosFitKcal, macrosFromKcal, suggestGoal, type Sex } from "../../shared/calc";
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
import { pendingCount, refreshPending } from "../outbox";
import {
  DENIED_PUSH_MESSAGE,
  disableDevicePush,
  enableDevicePush,
  readDevicePushState,
  UNSUPPORTED_PUSH_MESSAGE,
  unsubscribePushBestEffort,
  type PushSupportState,
} from "../push";
import { clearLocalData } from "../storage";
import { confirmAction, confirmBody, Field, Icon, Notice, Num, Sheet, useAction, type IconName } from "../ui";

type AccountSheet = "profile" | "goal" | "reminders" | "password" | "delete" | null;

const SHEET_TITLES: Record<Exclude<AccountSheet, null>, string> = {
  profile: "ข้อมูลร่างกาย",
  goal: "เป้าหมายพลังงาน",
  reminders: "แจ้งเตือนมื้ออาหาร",
  password: "รหัสผ่าน",
  delete: "ลบบัญชี",
};

export function Account() {
  const { me, setMe } = useApp();
  const [sheet, setSheet] = useState<AccountSheet>(null);
  const { busy, error, run } = useAction();

  // โหลดสถานะแจ้งเตือนไว้ระดับหน้า เพื่อให้ค่าบนแถวอัปเดตทันทีหลังบันทึกในแผง
  const { data: pushSettings, error: pushLoadError } = useData(() => api<PushSettingsDto>("GET", "/push/settings"), []);
  const [savedReminders, setSavedReminders] = useState<MealReminderDto[]>(() =>
    REMINDER_MEALS.map((m) => ({ mealType: m.mealType, time: m.defaultTime, enabled: false })),
  );
  const [device, setDevice] = useState<PushSupportState>({ supported: true, permission: "default", subscribed: false });

  useEffect(() => {
    if (pushSettings) setSavedReminders(pushSettings.reminders);
  }, [pushSettings]);

  useEffect(() => {
    let live = true;
    readDevicePushState(pushSettings?.publicKey).then(
      (s) => live && setDevice(s),
      () => live && setDevice((prev) => ({ ...prev, subscribed: false })),
    );
    return () => {
      live = false;
    };
  }, [pushSettings?.publicKey]);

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
      const unsent = pendingCount();
      if (unsent > 0 && !(await confirmAction(`ยังมี ${unsent} มื้อที่ไม่ได้ส่ง ออกจากระบบแล้วจะหายไป`, { action: "ออกจากระบบ" }))) return;
      await unsubscribePushBestEffort();
      await api("POST", "/auth/logout").catch((e: unknown) => {
        // session หมดอายุไปแล้วก็ถือว่าออกแล้ว อย่างอื่นต้องบอกผู้ใช้ เพราะเครื่องนี้ยังล็อกอินอยู่จริง
        if (!(e instanceof ApiError && e.status === 401)) throw e;
      });
      clearLocalData();
      refreshPending();
      setMe(null);
    });

  const initial = Array.from(me.name.trim())[0]?.toUpperCase() || "?";
  const bodySummary =
    me.heightCm != null && me.age != null
      ? `${me.heightCm} ซม. · ${me.age} ปี`
      : me.heightCm != null
        ? `${me.heightCm} ซม.`
        : me.age != null
          ? `${me.age} ปี`
          : "ยังไม่ได้กรอก";
  const goalSummary = me.goal ? `${fmt(me.goal.kcal)} kcal ต่อวัน` : "ยังไม่ได้ตั้งเป้าหมาย";
  const enabledCount = savedReminders.filter((r) => r.enabled).length;
  const reminderSummary = !device.supported
    ? "ไม่รองรับบนเครื่องนี้"
    : device.permission === "denied"
      ? "ถูกปิดสิทธิ์บนเครื่องนี้"
      : enabledCount === 0
        ? "ปิดอยู่"
        : device.subscribed
          ? `เปิด ${enabledCount} มื้อ`
          : `ตั้งเวลา ${enabledCount} มื้อ · เครื่องนี้ยังไม่เปิดรับ`;

  const closeSheet = () => setSheet(null);

  return (
    <>
      <header className="page-head">
        <h1>บัญชี</h1>
      </header>

      <section className="card profile-card">
        <div className="profile-avatar" aria-hidden="true">
          {initial}
        </div>
        <div className="profile-info">
          <strong className="profile-name">{me.name}</strong>
          <span className="muted profile-email">{me.email}</span>
        </div>
      </section>

      <section className="card menu-card">
        <MenuRow icon="user" title="ข้อมูลร่างกาย" detail={bodySummary} onClick={() => setSheet("profile")} />
        <MenuRow icon="target" title="เป้าหมายพลังงาน" detail={goalSummary} onClick={() => setSheet("goal")} />
        <MenuRow icon="bell" title="แจ้งเตือนมื้ออาหาร" detail={reminderSummary} onClick={() => setSheet("reminders")} />
        <MenuRow icon="lock" title="รหัสผ่าน" detail="เปลี่ยนรหัสผ่าน" onClick={() => setSheet("password")} />
        <MenuRow
          icon="download"
          title="ดาวน์โหลดข้อมูล"
          detail={busy ? "กำลังเตรียมไฟล์…" : "ไฟล์ JSON · ไม่รวมไฟล์รูป"}
          disabled={busy}
          onClick={exportData}
        />
      </section>
      <p className="hint account-export-hint">ไฟล์ที่ดาวน์โหลดเป็น JSON มีโปรไฟล์ น้ำหนัก มื้ออาหาร ออกกำลังกาย และอาหารของฉัน ไม่รวมไฟล์รูป</p>

      <Notice>{error}</Notice>

      <button type="button" className="logout-btn" disabled={busy} onClick={logout}>
        <Icon name="logout" size={20} />
        ออกจากระบบ
      </button>

      <section className="card menu-card">
        <MenuRow
          icon="trash"
          title="ลบบัญชี"
          detail="ลบข้อมูลและรูปภาพทั้งหมดถาวร"
          danger
          onClick={() => setSheet("delete")}
        />
      </section>

      <Sheet open={sheet !== null} title={sheet ? SHEET_TITLES[sheet] : ""} onClose={closeSheet}>
        {sheet === "profile" && <ProfileForm onNavigate={closeSheet} />}
        {sheet === "goal" && <GoalForm />}
        {sheet === "reminders" && (
          <MealRemindersForm
            settings={pushSettings}
            loadError={pushLoadError}
            savedReminders={savedReminders}
            onSaved={setSavedReminders}
            device={device}
            setDevice={setDevice}
          />
        )}
        {sheet === "password" && <PasswordForm onCancel={closeSheet} />}
        {sheet === "delete" && <DeleteAccountForm onCancel={closeSheet} />}
      </Sheet>
    </>
  );
}

function MenuRow({
  icon,
  title,
  detail,
  danger = false,
  disabled = false,
  onClick,
}: {
  icon: IconName;
  title: string;
  detail: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`menu-row${danger ? " is-danger" : ""}`} disabled={disabled} onClick={onClick}>
      <span className="menu-icon" aria-hidden="true">
        <Icon name={icon} size={20} />
      </span>
      <span className="menu-text">
        <span className="menu-title">{title}</span>
        <span className="menu-detail">{detail}</span>
      </span>
      <span className="menu-chevron" aria-hidden="true">
        <Icon name="chevronRight" size={20} />
      </span>
    </button>
  );
}

function ProfileForm({ onNavigate }: { onNavigate: () => void }) {
  const { me, setMe } = useApp();
  const [name, setName] = useState(me.name);
  const [sex, setSex] = useState<Sex | "">(me.sex ?? "");
  const [age, setAge] = useState(me.age);
  const [heightCm, setHeightCm] = useState(me.heightCm);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();

  const save = async () => {
    setSaved(false);
    if (heightCm !== me.heightCm && !(await confirmBody(me.weightKg, heightCm))) return;
    const ok = await run(async () => {
      const parsed = profileSchema.safeParse({ name, sex, age, heightCm });
      if (!parsed.success) throw new Error("กรอกชื่อ เพศ อายุ (1–120) และส่วนสูง (30–250 ซม.) ให้ครบ");
      setMe(await api<Me>("PUT", "/profile", parsed.data));
      notifyChanged();
    });
    setSaved(ok);
  };

  return (
    <div className="stack">
      <Field label="ชื่อ">
        <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="cols three account-metrics">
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
        {me.bmi != null && ` · BMI ${me.bmi}`} — บันทึกน้ำหนักได้ที่หน้า{" "}
        <a href="#/progress" onClick={onNavigate}>
          ความคืบหน้า
        </a>
      </p>
      <Notice>{error}</Notice>
      {saved && <Notice kind="ok">บันทึกโปรไฟล์แล้ว</Notice>}
      <button type="button" className="primary" disabled={busy} onClick={save}>
        บันทึกโปรไฟล์
      </button>
    </div>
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
  const [ownMacros, setOwnMacros] = useState(s?.customMacros ?? false);
  const [carbG, setCarbG] = useState<number | null>(me.goal?.carbG ?? null);
  const [proteinG, setProteinG] = useState<number | null>(me.goal?.proteinG ?? null);
  const [fatG, setFatG] = useState<number | null>(me.goal?.fatG ?? null);
  const macros = carbG != null && proteinG != null && fatG != null ? { carbG, proteinG, fatG } : null;
  const macrosFit = customKcal != null && macros != null && macrosFitKcal(customKcal, macros);
  const [saved, setSaved] = useState(false);
  const { busy, error, setError, run } = useAction();
  // แก้ตัวเลขแล้ว ข้อความผิดพลาดของการบันทึกครั้งก่อนไม่ตรงกับที่กรอกอยู่อีก
  useEffect(() => setError(""), [customKcal, ownMacros, carbG, proteinG, fatG, setError]);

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

  const toggleOwnMacros = (on: boolean) => {
    setOwnMacros(on);
    // เริ่มจากค่าที่ระบบแบ่งให้ของพลังงานที่กรอกอยู่ เว้นแต่เคยตั้งเองและยังพอดี
    if (!on || !customKcal || macrosFit) return;
    const start = macrosFromKcal(customKcal, mode);
    setCarbG(start.carbG);
    setProteinG(start.proteinG);
    setFatG(start.fatG);
  };

  // refresh = บันทึกซ้ำด้วยการตั้งค่าเดิมที่เคยบันทึกไว้ เพื่อรับค่าประมาณใหม่
  const save = async (refresh = false) => {
    setSaved(false);
    const ok = await run(async () => {
      const base = refresh && s ? { mode: s.mode, activity: s.activity, targetWeightKg: s.targetWeightKg } : { mode, activity, targetWeightKg };
      const parsed = goalSchema.safeParse(
        refresh || source === "suggested" ? { source: "suggested", ...base } : { source: "custom", ...base, kcal: customKcal, ...(ownMacros && { macros: { carbG, proteinG, fatG } }) },
      );
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new Error(
          issue.path[0] !== "macros"
            ? "เป้าหมายพลังงานต้องเป็นจำนวนเต็ม 1,000–10,000 kcal"
            : issue.path.length === 1
              ? issue.message
              : "กรอกคาร์บ โปรตีน และไขมันเป็นจำนวนเต็ม ไม่เกิน 2,500 g",
        );
      }
      setMe(await api<Me>("PUT", "/goals", parsed.data));
      notifyChanged();
    });
    setSaved(ok);
  };

  return (
    <div className="stack">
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
          <button
            type="button"
            className="link account-inline-btn"
            disabled={busy}
            onClick={() => (setMode(s!.mode), setActivity(s!.activity), setTarget(s!.targetWeightKg), setSource("suggested"), save(true))}
          >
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

      <div className="segmented account-seg" role="radiogroup" aria-label="ที่มาของเป้าหมาย">
        <button type="button" role="radio" aria-checked={source === "suggested"} onClick={() => setSource("suggested")}>
          ใช้ค่าที่ระบบแนะนำ
        </button>
        <button type="button" role="radio" aria-checked={source === "custom"} onClick={() => setSource("custom")}>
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
          <label className="check-row">
            <input type="checkbox" checked={ownMacros} onChange={(e) => toggleOwnMacros(e.target.checked)} />
            <span>ตั้งโปรตีน คาร์บ และไขมันเอง</span>
          </label>
          {ownMacros ? (
            <>
              <div className="macro-fields">
                <Field label="โปรตีน (g)">
                  <Num value={proteinG} step={1} min={0} max={2500} onChange={setProteinG} />
                </Field>
                <Field label="คาร์บ (g)">
                  <Num value={carbG} step={1} min={0} max={2500} onChange={setCarbG} />
                </Field>
                <Field label="ไขมัน (g)">
                  <Num value={fatG} step={1} min={0} max={2500} onChange={setFatG} />
                </Field>
              </div>
              {me.weightKg != null && proteinG != null && proteinG > 0 && (
                <p className="hint">โปรตีนเท่ากับ {fmt(proteinG / me.weightKg, 1)} g ต่อน้ำหนักตัว 1 กก.</p>
              )}
              {macros && customKcal != null && (
                <Notice kind={macrosFit ? "ok" : "info"}>
                  รวมได้ {fmt(macroKcal(macros))} kcal {macrosFit ? "ใกล้เป้าพลังงานแล้ว" : `ต้องใกล้เป้า ${fmt(customKcal)} kcal จึงจะบันทึกได้`}
                  {!macrosFit && macrosFitKcal(customKcal, { ...macros, carbG: carbToFit(customKcal, macros.proteinG, macros.fatG) }) && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="link account-inline-btn"
                        onClick={() => setCarbG(carbToFit(customKcal, macros.proteinG, macros.fatG))}
                      >
                        ปรับคาร์บให้พอดี
                      </button>
                    </>
                  )}
                </Notice>
              )}
            </>
          ) : (
            <p className="hint">ระบบแบ่งคาร์บ โปรตีน และไขมันให้ตามสัดส่วนของโหมดที่เลือก</p>
          )}
        </>
      )}
      <Notice>{error}</Notice>
      {saved && <Notice kind="ok">บันทึกเป้าหมายแล้ว</Notice>}
      <button type="button" className="primary" disabled={busy || (source === "suggested" && !suggestion?.ok)} onClick={() => save()}>
        บันทึกเป้าหมาย
      </button>
    </div>
  );
}

function MealRemindersForm({
  settings,
  loadError,
  savedReminders,
  onSaved,
  device,
  setDevice,
}: {
  settings: PushSettingsDto | undefined;
  loadError: string | undefined;
  savedReminders: MealReminderDto[];
  onSaved: (next: MealReminderDto[]) => void;
  device: PushSupportState;
  setDevice: (s: PushSupportState) => void;
}) {
  const [reminders, setReminders] = useState<MealReminderDto[]>(savedReminders);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "info"; text: string } | null>(null);
  const { busy, error, setError, run } = useAction();

  useEffect(() => {
    setReminders(savedReminders);
  }, [savedReminders]);

  const browserTimeZone = (() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return tz && isValidTimeZone(tz) ? tz : "Asia/Bangkok";
    } catch {
      return "Asia/Bangkok";
    }
  })();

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
      onSaved(updated.reminders);
      // ตั้งเวลาอย่างเดียวไม่พอ ต้องมีเครื่องที่เปิดรับด้วย
      if (updated.reminders.some((r) => r.enabled) && !device.subscribed)
        setStatusMsg({ kind: "info", text: 'บันทึกเวลาแล้ว แต่เครื่องนี้ยังไม่เปิดรับ กด "เปิดบนเครื่องนี้" ถ้าต้องการให้เตือนที่นี่' });
      else setStatusMsg({ kind: "ok", text: "บันทึกการแจ้งเตือนแล้ว" });
    });
  };

  const updateRow = (mealType: MealReminderDto["mealType"], patch: Partial<MealReminderDto>) =>
    setReminders((prev) => prev.map((r) => (r.mealType === mealType ? { ...r, ...patch } : r)));

  return (
    <div className="stack">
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
            className="button small reminder-btn"
            disabled={busy || !settings || !device.supported || device.permission === "denied"}
            onClick={toggleDevice}
          >
            {device.subscribed ? "ปิดบนเครื่องนี้" : "เปิดบนเครื่องนี้"}
          </button>
          <button type="button" className="button small reminder-btn" disabled={busy || !settings} onClick={sendTest}>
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
    </div>
  );
}

function PasswordForm({ onCancel }: { onCancel: () => void }) {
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
    }
    setSaved(ok);
  };

  return (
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
      {saved && <Notice kind="ok">เปลี่ยนรหัสผ่านแล้ว อุปกรณ์อื่นที่เคยเข้าสู่ระบบไว้จะต้องเข้าสู่ระบบใหม่</Notice>}
      <div className="actions">
        <button type="button" className="button" onClick={onCancel}>
          ยกเลิก
        </button>
        <button className="primary" disabled={busy}>
          บันทึกรหัสผ่านใหม่
        </button>
      </div>
    </form>
  );
}

function DeleteAccountForm({ onCancel }: { onCancel: () => void }) {
  const { setMe } = useApp();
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
      clearLocalData();
      refreshPending();
      setMe(null);
    });

  return (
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
        <button type="button" className="button" onClick={() => (setPassword(""), setError(""), onCancel())}>
          ยกเลิก
        </button>
        <button className="primary danger-fill" disabled={busy}>
          ยืนยันลบบัญชี
        </button>
      </div>
    </form>
  );
}
