import { useEffect, useRef, useState } from "react";
import { exerciseKcal, round } from "../../shared/calc";
import { EXERCISES, MEAL_TYPES, type ExerciseKind, type MealType } from "../../shared/constants";
import { addDays, localToday, relativeThaiDate } from "../../shared/dates";
import { exerciseSchema, type CopyMealsResult, type DailySummary, type ExerciseDto, type MealDto } from "../../shared/schemas";
import { api, errorText, fmt, notifyChanged, useData } from "../api";
import { useApp } from "../App";
import { confirmAction, DateNav, Field, Meter, Notice, Num, useAction } from "../ui";

export function Home() {
  const { date, setDate, setEditing, go } = useApp();
  const { data, error } = useData(() => api<DailySummary>("GET", `/summary/daily?date=${date}`), [date]);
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

  return (
    <>
      <DateNav date={date} onChange={setDate} />
      <Notice>{error}</Notice>
      <Notice>{actionError}</Notice>
      {data && data.date === date && (
        <>
          <section className="card">
            {data.goal ? (
              <div className="hero">
                <div>
                  <span className="muted">{data.remainingKcal! >= 0 ? "เหลืออีก" : "เกินเป้า"}</span>
                  <strong className="big">{fmt(Math.abs(data.remainingKcal!))}</strong>
                  <span className="muted">kcal</span>
                </div>
                <dl>
                  <dt>เป้าหมาย</dt>
                  <dd>{fmt(data.goal.kcal)}</dd>
                  <dt>กินแล้ว</dt>
                  <dd>{fmt(data.totals.kcal)}</dd>
                </dl>
              </div>
            ) : (
              <div className="hero">
                <div>
                  <span className="muted">กินแล้ว</span>
                  <strong className="big">{fmt(data.totals.kcal)}</strong>
                  <span className="muted">kcal</span>
                </div>
                <p className="muted">
                  ยังไม่ได้ตั้งเป้าหมาย <a href="#/account">ตั้งเป้าหมายพลังงาน</a>
                </p>
              </div>
            )}
            <Meter label="พลังงาน" value={data.totals.kcal} goal={data.goal?.kcal ?? null} unit="kcal" />
            <Meter label="คาร์บ" value={data.totals.carbG} goal={data.goal?.carbG ?? null} unit="g" />
            <Meter label="น้ำตาล" value={data.totals.sugarG} goal={null} unit="g" />
            <Meter label="โปรตีน" value={data.totals.proteinG} goal={data.goal?.proteinG ?? null} unit="g" />
            <Meter label="ไขมัน" value={data.totals.fatG} goal={data.goal?.fatG ?? null} unit="g" />
            {data.totals.partial && (
              <p className="hint">บางมื้อบันทึกไว้แค่พลังงาน ตัวเลขคาร์บ น้ำตาล โปรตีน และไขมันจึงนับเฉพาะมื้อที่มีข้อมูล</p>
            )}
          </section>

          <section className="card">
            <div className="row-between">
              <h2>อาหาร</h2>
              <div className="row-actions">
                <button
                  type="button"
                  className="button small"
                  onClick={() => (setCopyOpen((o) => !o), copyAct.setError(""), setCopyDone(""))}
                >
                  คัดลอก
                </button>
                <a className="button small" href="#/log">
                  เพิ่ม
                </a>
              </div>
            </div>
            {copyOpen && (
              <div className="copy-panel">
                <div className="cols">
                  <Field label="จากวันที่">
                    <input type="date" value={fromDate} max={localToday()} onChange={(e) => e.target.value && setFromDate(e.target.value)} />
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
                  <button type="button" className="button small" onClick={() => setCopyOpen(false)}>
                    ยกเลิก
                  </button>
                  <button type="button" className="primary small" disabled={copyAct.busy || fromDate === date} onClick={() => copyMeals()}>
                    คัดลอกมาวันนี้
                  </button>
                </div>
              </div>
            )}
            <Notice kind="ok">{copyDone}</Notice>
            {data.meals.length === 0 && (
              <>
                <p className="muted">ยังไม่มีบันทึกอาหารของวันนี้</p>
                {!copyOpen && (
                  <>
                    <Notice>{copyAct.error}</Notice>
                    <button
                      type="button"
                      className="button small"
                      disabled={copyAct.busy}
                      onClick={() => copyMeals(addDays(date, -1), undefined)}
                    >
                      คัดลอกมื้อจาก{relativeThaiDate(addDays(date, -1))}
                    </button>
                  </>
                )}
              </>
            )}
            {(Object.keys(MEAL_TYPES) as MealType[]).map((type) => {
              const list = data.meals.filter((m) => m.mealType === type);
              return list.length ? (
                <div key={type}>
                  <h3>{MEAL_TYPES[type]}</h3>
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
                          <span className="muted">
                            {fmt(m.totals.kcal)} kcal
                            {!m.totals.partial && ` · คาร์บ ${fmt(m.totals.carbG)} · โปรตีน ${fmt(m.totals.proteinG)} · ไขมัน ${fmt(m.totals.fatG)} g`}
                          </span>
                        </div>
                        <button className="link" onClick={() => edit(m)}>
                          แก้ไข
                        </button>
                        <button className="link danger" onClick={() => remove("meals", m.id, m.name)}>
                          ลบ
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null;
            })}
          </section>

          <section className="card">
            <div className="row-between">
              <h2>ออกกำลังกาย</h2>
              <a className="button small" href="#/log?tab=exercise">
                เพิ่ม
              </a>
            </div>
            {data.burnedKcal > 0 && <p className="muted">เผาผลาญรวม {fmt(data.burnedKcal)} kcal</p>}
            {data.exercises.length === 0 && <p className="muted">ยังไม่มีบันทึกออกกำลังกาย</p>}
            {data.goal && data.burnedKcal > 0 && (
              <p className="hint">พลังงานที่เผาไม่ถูกบวกคืนในยอดคงเหลือ เพราะเป้าหมายรวมระดับกิจกรรมไว้แล้ว</p>
            )}
            <ul className="list">
              {data.exercises.map((e: ExerciseDto) => (
                <ExerciseRow key={e.id} item={e} onRemove={() => remove("exercises", e.id, EXERCISES[e.activity].label)} />
              ))}
            </ul>
          </section>
        </>
      )}
      <ImageLightbox meal={preview} onClose={() => setPreview(null)} />
    </>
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
              ×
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

  const resetForm = () => {
    setActivity(item.activity);
    setMinutes(item.minutes);
    setCustomKcal(item.customKcal ? item.kcal : null);
    setError("");
  };

  const save = () =>
    run(async () => {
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
          <strong>{EXERCISES[item.activity].label}</strong>
          <span className="muted">
            {item.minutes} นาที · {fmt(item.kcal)} kcal{item.customKcal ? " (กรอกเอง)" : ""}
          </span>
        </div>
        <button className="link" onClick={() => (resetForm(), setEditing(true))}>
          แก้ไข
        </button>
        <button className="link danger" onClick={onRemove}>
          ลบ
        </button>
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
        <button className="button small" onClick={() => (setEditing(false), resetForm())}>
          ยกเลิก
        </button>
        <button className="primary small" disabled={busy || (customKcal == null && weight == null)} onClick={save}>
          บันทึก
        </button>
      </div>
    </li>
  );
}
