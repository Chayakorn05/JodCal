import { useEffect, useRef, useState } from "react";
import { exerciseKcal, round } from "../../shared/calc";
import { EXERCISES, MEAL_TYPES, type ExerciseKind, type MealType } from "../../shared/constants";
import { addDays, localToday, relativeThaiDate } from "../../shared/dates";
import type {
  CopyMealsResult,
  DailySummary,
  ExerciseDto,
  MealDto,
  WeeklyDay,
} from "../../shared/schemas";
import { hasUnknownSugar, sugarLimitG, topSugarSources } from "../../shared/sugar";
import { api, errorText, fmt, notifyChanged, useData } from "../api";
import { useApp } from "../App";
import { confirmAction, Field, Icon, MealIcon, Notice, Num, Sheet, useAction } from "../ui";

const WEEKDAYS = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"] as const;
const CORE_MEALS: readonly MealType[] = ["breakfast", "lunch", "dinner"];

/** คำทักทายตามช่วงเวลาของวัน */
function thaiGreeting(hour = new Date().getHours()): string {
  if (hour < 12) return "สวัสดีตอนเช้า";
  if (hour < 17) return "สวัสดีตอนบ่าย";
  return "สวัสดีตอนเย็น";
}

/** หาวันจันทร์ของสัปดาห์ที่มีวันที่เลือก */
function startOfWeekMonday(date: string): string {
  const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -dow);
}

/** วันที่เต็มแบบไทยสำหรับ screen reader */
function fullThaiDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("th-TH", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** ช่วงวันที่ของสัปดาห์แบบสั้น เช่น "14–20 ธ.ค." */
function weekRangeLabel(mon: string, sun: string, today: string): string {
  const dMon = new Date(`${mon}T00:00:00Z`);
  const dSun = new Date(`${sun}T00:00:00Z`);
  const sameMonth = mon.slice(0, 7) === sun.slice(0, 7);
  const showYear = sun.slice(0, 4) !== today.slice(0, 4);
  const opt = (o: Intl.DateTimeFormatOptions) => ({ timeZone: "UTC", ...o });
  const endText = dSun.toLocaleDateString("th-TH", opt({ day: "numeric", month: "short", year: showYear ? "numeric" : undefined }));
  if (sameMonth) return `${dMon.getUTCDate()}–${endText}`;
  const startText = dMon.toLocaleDateString("th-TH", opt({ day: "numeric", month: "short" }));
  return `${startText} – ${endText}`;
}

/** นับจำนวนวันต่อเนื่องที่มีบันทึกพลังงานย้อนจากวันนี้ (ถ้าวันนี้ยังไม่มีให้เริ่มจากเมื่อวาน) */
function calcStreak(days: WeeklyDay[]): number {
  if (days.length === 0) return 0;
  let i = days.length - 1;
  if (days[i].kcal <= 0) i -= 1;
  let count = 0;
  while (i >= 0 && days[i].kcal > 0) {
    count += 1;
    i -= 1;
  }
  return count;
}

export function Home() {
  const { me, date, setDate, setEditing, go, openAdd } = useApp();
  const today = localToday();
  const weekMonday = startOfWeekMonday(date);
  const weekSunday = addDays(weekMonday, 6);

  const { data, error } = useData(() => api<DailySummary>("GET", `/summary/daily?date=${date}`), [date]);
  const streakWeek = useData(() => api<{ days: WeeklyDay[] }>("GET", `/summary/weekly?date=${today}`), [today]);
  const stripWeek = useData(() => api<{ days: WeeklyDay[] }>("GET", `/summary/weekly?date=${weekSunday}`), [weekSunday]);

  const [actionError, setActionError] = useState("");
  const [preview, setPreview] = useState<MealDto | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [fromDate, setFromDate] = useState(() => addDays(date, -1));
  const [copyType, setCopyType] = useState<"" | MealType>("");
  const [copyDone, setCopyDone] = useState("");
  const copyAct = useAction();

  useEffect(() => {
    setFromDate(addDays(date, -1));
    setCopyDone("");
  }, [date]);

  const copyMeals = (srcDate = fromDate, mealType: MealType | undefined = copyType || undefined) => {
    setCopyDone("");
    copyAct.run(async () => {
      const res = await api<CopyMealsResult>("POST", "/meals/copy", { fromDate: srcDate, toDate: date, mealType });
      setCopyOpen(false);
      setCopyDone(`คัดลอก ${res.copied} มื้อแล้ว`);
      notifyChanged();
    });
  };

  const remove = async (kind: "meals" | "exercises", id: string, name: string) => {
    if (!(await confirmAction(`ลบ "${name}" ใช่ไหม`, { detail: "ลบแล้วกู้คืนไม่ได้" }))) return;
    setActionError("");
    try {
      await api("DELETE", `/${kind}/${id}`);
    } catch (e) {
      setActionError(errorText(e));
    }
    notifyChanged();
  };

  const edit = (m: MealDto) => {
    setEditing(m);
    go("log");
  };

  const streak = calcStreak(streakWeek.data?.days ?? []);
  const loggedDates = new Set((stripWeek.data?.days ?? []).filter((d) => d.kcal > 0).map((d) => d.date));
  const stale = Boolean(data && data.date !== date);
  const mealOrder: MealType[] = data?.meals.some((m) => m.mealType === "snack") ? [...CORE_MEALS, "snack"] : [...CORE_MEALS];

  return (
    <>
      <header className="page-head">
        <div className="head-title">
          <p className="head-greet">
            {thaiGreeting()} {me.name}
          </p>
          <h1>{relativeThaiDate(date, today)}</h1>
        </div>
        {streak >= 2 && (
          <span className="pill warm streak">
            <Icon name="flame" size={14} />
            {streak >= 7 ? "ต่อเนื่อง 7 วันขึ้นไป" : `ต่อเนื่อง ${streak} วัน`}
          </span>
        )}
      </header>

      <WeekStrip
        date={date}
        today={today}
        weekMonday={weekMonday}
        weekSunday={weekSunday}
        loggedDates={loggedDates}
        onChange={setDate}
      />

      <Notice>{error}</Notice>
      <Notice>{actionError}</Notice>

      {!data && !error && <HomeSkeleton />}

      {data && (
        <div className={stale ? "home-body loading" : "home-body"} aria-busy={stale}>
          <SummaryCard data={data} />

          <section className="meals-section">
            <div className="row-between section-head">
              <h2>มื้ออาหาร</h2>
              <button
                type="button"
                className="small"
                onClick={() => (setCopyOpen(true), copyAct.setError(""), setCopyDone(""))}
              >
                <Icon name="copy" size={16} />
                คัดลอก
              </button>
            </div>

            <Notice kind="ok">{copyDone}</Notice>

            {data.meals.length === 0 && !copyOpen && (
              <>
                <Notice>{copyAct.error}</Notice>
                <button
                  type="button"
                  className="small copy-yesterday"
                  disabled={copyAct.busy}
                  onClick={() => copyMeals(addDays(date, -1), undefined)}
                >
                  <Icon name="copy" size={16} />
                  คัดลอกมื้อจาก{relativeThaiDate(addDays(date, -1), today)}
                </button>
              </>
            )}

            <div className="meal-cards">
              {mealOrder.map((type) => {
                const list = data.meals.filter((m) => m.mealType === type);
                const mealKcal = list.reduce((sum, m) => sum + m.totals.kcal, 0);

                if (list.length === 0) {
                  return (
                    <article key={type} className="meal-card empty">
                      <MealIcon type={type} />
                      <div className="grow">
                        <h3>{MEAL_TYPES[type]}</h3>
                        <span className="muted">ยังไม่ได้บันทึก</span>
                      </div>
                      <button
                        type="button"
                        className="icon soft"
                        aria-label={`เพิ่มมื้อ${MEAL_TYPES[type]}`}
                        onClick={() => openAdd(type)}
                      >
                        <Icon name="plus" size={20} />
                      </button>
                    </article>
                  );
                }

                return (
                  <article key={type} className="meal-card">
                    <div className="meal-card-head">
                      <MealIcon type={type} />
                      <h3 className="grow">{MEAL_TYPES[type]}</h3>
                      <strong className="meal-kcal">{fmt(mealKcal)} kcal</strong>
                      <button type="button" className="icon soft" aria-label={`เพิ่มมื้อ${MEAL_TYPES[type]}`} onClick={() => openAdd(type)}>
                        <Icon name="plus" size={20} />
                      </button>
                    </div>
                    <ul className="list">
                      {list.map((m) => (
                        <li key={m.id}>
                          {m.imageId && (
                            <button type="button" className="thumb" aria-label={`ดูรูป ${m.name}`} onClick={() => setPreview(m)}>
                              <img src={`/api/images/${m.imageId}`} alt="" loading="lazy" />
                            </button>
                          )}
                          <div className="grow">
                            <strong>{m.name}</strong>
                            <span className="muted meal-meta">
                              {fmt(m.totals.kcal)} kcal
                              {!m.totals.partial &&
                                ` · คาร์บ\u00a0${fmt(m.totals.carbG)} · โปรตีน\u00a0${fmt(m.totals.proteinG)} · ไขมัน\u00a0${fmt(m.totals.fatG)}\u00a0g`}
                            </span>
                          </div>
                          <div className="item-acts">
                            <button type="button" className="item-act" aria-label={`แก้ไข ${m.name}`} onClick={() => edit(m)}>
                              <Icon name="edit" size={18} />
                            </button>
                            <button
                              type="button"
                              className="item-act danger-act"
                              aria-label={`ลบ ${m.name}`}
                              onClick={() => remove("meals", m.id, m.name)}
                            >
                              <Icon name="trash" size={18} />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="card">
            <div className="row-between">
              <div className="exercise-head">
                <span className="exercise-icon" aria-hidden="true">
                  <Icon name="run" />
                </span>
                <div>
                  <h2>ออกกำลังกาย</h2>
                  {data.burnedKcal > 0 && <p className="muted">เผาผลาญรวม {fmt(data.burnedKcal)} kcal</p>}
                </div>
              </div>
              <a className="button small soft" href="#/log?tab=exercise">
                <Icon name="plus" size={16} />
                เพิ่ม
              </a>
            </div>
            {data.exercises.length === 0 && <p className="muted">ยังไม่มีบันทึกออกกำลังกาย</p>}
            {data.goal && data.burnedKcal > 0 && (
              <p className="hint">พลังงานที่เผาไม่ถูกบวกคืนในยอดคงเหลือ เพราะเป้าหมายรวมระดับกิจกรรมไว้แล้ว</p>
            )}
            {data.exercises.length > 0 && (
              <ul className="list">
                {data.exercises.map((e: ExerciseDto) => (
                  <ExerciseRow key={e.id} item={e} onRemove={() => remove("exercises", e.id, EXERCISES[e.activity].label)} />
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <Sheet open={copyOpen} title="คัดลอกมื้อ" onClose={() => setCopyOpen(false)}>
        <div className="cols">
          <Field label="จากวันที่">
            <input type="date" value={fromDate} max={today} onChange={(e) => e.target.value && setFromDate(e.target.value)} />
          </Field>
          <Field label="มื้อ">
            <select value={copyType} onChange={(e) => setCopyType(e.target.value as "" | MealType)}>
              <option value="">ทุกมื้อ</option>
              {(Object.keys(MEAL_TYPES) as MealType[]).map((k) => (
                <option key={k} value={k}>
                  {MEAL_TYPES[k]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Notice>{copyAct.error}</Notice>
        <div className="actions">
          <button type="button" className="button" onClick={() => setCopyOpen(false)}>
            ยกเลิก
          </button>
          <button type="button" className="primary" disabled={copyAct.busy || fromDate === date} onClick={() => copyMeals()}>
            {date === today ? "คัดลอกมาวันนี้" : `คัดลอกมาลง${relativeThaiDate(date, today)}`}
          </button>
        </div>
      </Sheet>

      <ImageLightbox meal={preview} onClose={() => setPreview(null)} />
    </>
  );
}

/** แถบเลือกวันรายสัปดาห์ (จันทร์–อาทิตย์) พร้อมปุ่มเลื่อนสัปดาห์และปฏิทินเลือกวันไกลๆ */
function WeekStrip({
  date,
  today,
  weekMonday,
  weekSunday,
  loggedDates,
  onChange,
}: {
  date: string;
  today: string;
  weekMonday: string;
  weekSunday: string;
  loggedDates: Set<string>;
  onChange: (d: string) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekMonday, i));
  const nextWeekDisabled = addDays(weekMonday, 7) > today;

  const shiftWeek = (delta: number) => {
    const target = addDays(date, delta);
    onChange(target > today ? today : target);
  };

  return (
    <section className="week-strip" aria-label="เลือกวันที่">
      <div className="week-nav">
        <button type="button" className="icon week-arrow" aria-label="สัปดาห์ก่อนหน้า" onClick={() => shiftWeek(-7)}>
          <Icon name="chevronLeft" size={18} />
        </button>
        <span className="week-range">{weekRangeLabel(weekMonday, weekSunday, today)}</span>
        <div className="week-nav-end">
          <label className="week-cal">
            <Icon name="calendar" size={18} />
            <input
              type="date"
              aria-label="เลือกวันที่จากปฏิทิน"
              value={date}
              max={today}
              onChange={(e) => e.target.value && onChange(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="icon week-arrow"
            aria-label="สัปดาห์ถัดไป"
            disabled={nextWeekDisabled}
            onClick={() => shiftWeek(7)}
          >
            <Icon name="chevronRight" size={18} />
          </button>
        </div>
      </div>

      <div className="week-days">
        {days.map((d, idx) => {
          const selected = d === date;
          const future = d > today;
          const isToday = d === today;
          const hasData = loggedDates.has(d);
          const dayNum = Number(d.slice(8, 10));
          return (
            <button
              key={d}
              type="button"
              className={`week-day${selected ? " selected" : ""}${isToday ? " today" : ""}`}
              aria-pressed={selected}
              disabled={future}
              onClick={() => onChange(d)}
            >
              <span className="visually-hidden">
                {fullThaiDate(d)}
                {hasData && " มีบันทึก"}
              </span>
              <span className="week-dow" aria-hidden="true">
                {WEEKDAYS[idx]}
              </span>
              <span className="week-num" aria-hidden="true">
                {dayNum}
              </span>
              <span className={hasData ? "week-dot on" : "week-dot"} aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** การ์ดสรุปพลังงานแบบวงแหวนและสารอาหารหลัก 3 คอลัมน์ */
function SummaryCard({ data }: { data: DailySummary }) {
  const size = 192;
  const stroke = 16;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const hasGoal = data.goal != null && data.goal.kcal > 0;
  // คิดจากเลขที่ปัดแล้วตามที่แสดง "กินแล้ว" บวก "เหลืออีก" จะได้เท่ากับเป้าพอดี
  const remaining = hasGoal ? Math.round(data.goal!.kcal) - Math.round(data.totals.kcal) : 0;
  const over = hasGoal && remaining < 0;
  const ratio = hasGoal ? Math.min(1, Math.max(0, data.totals.kcal / data.goal!.kcal)) : 0;
  const offset = circumference * (1 - ratio);

  const ringLabel = hasGoal
    ? `กินแล้ว ${fmt(data.totals.kcal)} จาก ${fmt(data.goal!.kcal)} kcal ${
        over ? `เกินเป้า ${fmt(Math.abs(remaining))}` : `เหลืออีก ${fmt(remaining)}`
      } kcal`
    : `กินแล้ว ${fmt(data.totals.kcal)} kcal ยังไม่ได้ตั้งเป้าหมายพลังงาน`;

  return (
    <section className="card summary-card">
      <div className="ring-wrap">
        <svg className="ring-svg" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={ringLabel}>
          <circle className="ring-track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} />
          <circle
            className={over ? "ring-fill over" : "ring-fill"}
            cx={size / 2}
            cy={size / 2}
            r={radius}
            strokeWidth={stroke}
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            style={{ opacity: ratio > 0 ? 1 : 0 }}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        </svg>
        <div className="ring-center" aria-hidden="true">
          <strong className="ring-num">{fmt(hasGoal ? Math.abs(remaining) : data.totals.kcal)}</strong>
          <span className={over ? "ring-label over" : "ring-label"}>
            {hasGoal ? (over ? "kcal เกินเป้า" : "kcal เหลืออีก") : "kcal กินแล้ว"}
          </span>
        </div>
      </div>

      {hasGoal ? (
        <p className="ring-sub">
          กินแล้ว <strong>{fmt(data.totals.kcal)}</strong> จาก {fmt(data.goal!.kcal)} kcal
        </p>
      ) : (
        <div className="ring-cta">
          <a className="button soft small" href="#/account">
            ตั้งเป้าหมายพลังงาน
          </a>
        </div>
      )}

      <div className="macro-grid">
        <MacroCol kind="carb" label="คาร์บ" value={data.totals.carbG} goal={data.goal?.carbG ?? null} />
        <MacroCol kind="protein" label="โปรตีน" value={data.totals.proteinG} goal={data.goal?.proteinG ?? null} />
        <MacroCol kind="fat" label="ไขมัน" value={data.totals.fatG} goal={data.goal?.fatG ?? null} />
      </div>

      <SugarLine data={data} />

      {data.totals.partial && (
        <p className="hint">บางมื้อบันทึกไว้แค่พลังงาน ตัวเลขคาร์บ น้ำตาล โปรตีน และไขมันจึงนับเฉพาะมื้อที่มีข้อมูล</p>
      )}
    </section>
  );
}

/** น้ำตาลวันนี้เทียบเกณฑ์ และมาจากอะไร */
function SugarLine({ data }: { data: DailySummary }) {
  const limit = sugarLimitG(data.goal?.kcal ?? null);
  const total = Math.round(data.totals.sugarG);
  const over = total > limit;
  const sources = topSugarSources(data.meals);

  return (
    <div className="sugar-block">
      <p className="sugar-line">
        <span className="sugar-dot" aria-hidden="true" />
        <span>
          น้ำตาล <strong>{fmt(total)} g</strong> · แนะนำไม่เกิน {fmt(limit)} g
        </span>
        {over && <span className="macro-over">เกิน {fmt(total - limit)} g</span>}
      </p>
      {sources.length > 0 && <p className="hint">มาจาก {sources.map((s) => `${s.name} ${fmt(s.grams)} g`).join(" · ")}</p>}
      {over && <p className="hint">ยอดนี้รวมน้ำตาลในผลไม้และนมด้วย ส่วนเกณฑ์ของ WHO นับน้ำตาลที่เติม น้ำผึ้ง และน้ำผลไม้</p>}
      {!data.totals.partial && hasUnknownSugar(data.meals) && <p className="hint">บางรายการไม่มีข้อมูลน้ำตาล ยอดจริงอาจมากกว่านี้</p>}
    </div>
  );
}

/** คอลัมน์สารอาหารเดี่ยวพร้อมแถบความคืบหน้า */
function MacroCol({
  kind,
  label,
  value,
  goal,
}: {
  kind: "carb" | "protein" | "fat";
  label: string;
  value: number;
  goal: number | null;
}) {
  const hasGoal = goal != null && goal > 0;
  const pct = hasGoal ? Math.min(100, Math.max(0, (value / goal) * 100)) : 0;
  const over = hasGoal && value > goal;

  return (
    <div className={`macro-col ${kind}`}>
      <div className="macro-head">
        <span>{label}</span>
        {over && <span className="macro-over">เกิน</span>}
      </div>
      <div className="macro-nums">
        <strong>{fmt(value)} g</strong>
        {hasGoal && <span className="macro-goal">/ {fmt(goal)} g</span>}
      </div>
      <div
        className="macro-track"
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="macro-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** โครงโหลดระหว่างรอข้อมูลครั้งแรก ให้รูปทรงใกล้เคียงการ์ดหลัก */
function HomeSkeleton() {
  return (
    <div className="home-body" aria-hidden="true">
      <section className="card summary-card skel-card">
        <div className="skel skel-ring" />
        <div className="skel skel-line short" />
        <div className="macro-grid">
          <div className="skel skel-macro" />
          <div className="skel skel-macro" />
          <div className="skel skel-macro" />
        </div>
      </section>
      <div className="meal-cards">
        <div className="meal-card skel-meal" />
        <div className="meal-card skel-meal" />
        <div className="meal-card skel-meal" />
      </div>
    </div>
  );
}

/** กล่องดูรูปอาหารขนาดใหญ่ */
function ImageLightbox({ meal, onClose }: { meal: MealDto | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (meal && !dialog.open) dialog.showModal();
    if (!meal && dialog.open) dialog.close();
  }, [meal]);

  const close = () => {
    ref.current?.close();
    onClose();
  };

  return (
    <dialog ref={ref} className="lightbox" onCancel={(e) => (e.preventDefault(), close())} onClick={(e) => e.target === ref.current && close()}>
      {meal?.imageId && (
        <>
          <div className="lightbox-head">
            <strong>{meal.name}</strong>
            <button type="button" className="icon" aria-label="ปิดรูปภาพ" onClick={close}>
              <Icon name="close" />
            </button>
          </div>
          <img src={`/api/images/${meal.imageId}`} alt={meal.name} />
        </>
      )}
    </dialog>
  );
}

/** รายการออกกำลังกาย แก้กิจกรรม เวลา และพลังงานได้ในแถว */
function ExerciseRow({ item, onRemove }: { item: ExerciseDto; onRemove: () => void }) {
  const { me } = useApp();
  const [editing, setEditing] = useState(false);
  const [activity, setActivity] = useState<ExerciseKind>(item.activity);
  const [minutes, setMinutes] = useState<number | null>(item.minutes);
  const [customKcal, setCustomKcal] = useState<number | null>(item.customKcal ? item.kcal : null);
  const { busy, error, setError, run } = useAction();
  const weight = item.weightKg ?? me.weightKg;
  const preview =
    customKcal != null ? round(customKcal) : minutes && weight != null ? exerciseKcal(EXERCISES[activity].met, weight, minutes) : null;
  const label = EXERCISES[item.activity].label;

  const resetForm = () => {
    setActivity(item.activity);
    setMinutes(item.minutes);
    setCustomKcal(item.customKcal ? item.kcal : null);
    setError("");
  };

  const save = () =>
    run(async () => {
      // โหลดตัวตรวจข้อมูลเมื่อใช้จริง ไฟล์แรกของแอปจะได้เล็ก
      const { exerciseSchema } = await import("../../shared/schemas");
      const parsed = exerciseSchema.safeParse({ activity, minutes, date: item.date, kcal: customKcal });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      await api("PUT", `/exercises/${item.id}`, parsed.data);
      setEditing(false);
      notifyChanged();
    });

  if (!editing)
    return (
      <li>
        <div className="grow">
          <strong>{label}</strong>
          <span className="muted">
            {item.minutes} นาที · {fmt(item.kcal)} kcal{item.customKcal ? " (กรอกเอง)" : ""}
          </span>
        </div>
        <div className="item-acts">
          <button
            type="button"
            className="item-act"
            aria-label={`แก้ไข ${label}`}
            onClick={() => (resetForm(), setEditing(true))}
          >
            <Icon name="edit" size={18} />
          </button>
          <button type="button" className="item-act danger-act" aria-label={`ลบ ${label}`} onClick={onRemove}>
            <Icon name="trash" size={18} />
          </button>
        </div>
      </li>
    );

  return (
    <li className="edit-row">
      <div className="edit-fields">
        <select aria-label="กิจกรรม" value={activity} onChange={(e) => setActivity(e.target.value as ExerciseKind)}>
          {Object.entries(EXERCISES).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
        <Num aria-label="ระยะเวลา (นาที)" value={minutes} min={1} max={1440} step={1} onChange={setMinutes} />
        <span className="muted">นาที</span>
      </div>
      <div className="edit-fields">
        <span className="muted grow">พลังงานที่เผา (kcal)</span>
        <Num aria-label="พลังงานที่เผา (kcal)" placeholder="อัตโนมัติ" value={customKcal} min={1} max={20000} onChange={setCustomKcal} />
      </div>
      {preview != null ? (
        <span className="hint">{customKcal != null ? `ใช้ค่าที่กรอก ${fmt(preview)} kcal` : `ประมาณ ${fmt(preview)} kcal`}</span>
      ) : (
        <span className="hint">กรอกพลังงานที่เผาเอง (ยังไม่มีน้ำหนักสำหรับคำนวณอัตโนมัติ)</span>
      )}
      <Notice>{error}</Notice>
      <div className="actions">
        <button type="button" className="button small" onClick={() => (setEditing(false), resetForm())}>
          ยกเลิก
        </button>
        <button type="button" className="primary small" disabled={busy || (customKcal == null && weight == null)} onClick={save}>
          บันทึก
        </button>
      </div>
    </li>
  );
}
