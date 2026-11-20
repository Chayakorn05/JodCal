import { useState } from "react";
import { exerciseKcal } from "../../shared/calc";
import { EXERCISES, MEAL_TYPES, type ExerciseKind, type MealType } from "../../shared/constants";
import { exerciseSchema, type DailySummary, type ExerciseDto, type MealDto } from "../../shared/schemas";
import { api, errorText, fmt, notifyChanged, useData } from "../api";
import { useApp } from "../App";
import { confirmAction, DateNav, Meter, Notice, Num, useAction } from "../ui";

export function Home() {
  const { date, setDate, setEditing, go } = useApp();
  const { data, error } = useData(() => api<DailySummary>("GET", `/summary/daily?date=${date}`), [date]);
  const [actionError, setActionError] = useState("");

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
            <Meter label="โปรตีน" value={data.totals.proteinG} goal={data.goal?.proteinG ?? null} unit="g" />
            <Meter label="ไขมัน" value={data.totals.fatG} goal={data.goal?.fatG ?? null} unit="g" />
            {data.totals.partial && (
              <p className="hint">บางมื้อบันทึกไว้แค่พลังงาน ตัวเลขคาร์บ โปรตีน และไขมันจึงนับเฉพาะมื้อที่มีข้อมูล</p>
            )}
          </section>

          <section className="card">
            <div className="row-between">
              <h2>อาหาร</h2>
              <a className="button small" href="#/log">
                เพิ่ม
              </a>
            </div>
            {data.meals.length === 0 && <p className="muted">ยังไม่มีบันทึกอาหารของวันนี้</p>}
            {(Object.keys(MEAL_TYPES) as MealType[]).map((type) => {
              const list = data.meals.filter((m) => m.mealType === type);
              return list.length ? (
                <div key={type}>
                  <h3>{MEAL_TYPES[type]}</h3>
                  <ul className="list">
                    {list.map((m) => (
                      <li key={m.id}>
                        {m.imageId && <img src={`/api/images/${m.imageId}`} alt="" loading="lazy" />}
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
              {data.burnedKcal > 0 && <span className="muted">เผาผลาญรวม {fmt(data.burnedKcal)} kcal</span>}
            </div>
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
    </>
  );
}

/** รายการออกกำลังกาย แก้กิจกรรมและเวลาได้ในแถว พลังงานคิดจากน้ำหนัก ณ ตอนบันทึก */
function ExerciseRow({ item, onRemove }: { item: ExerciseDto; onRemove: () => void }) {
  const [editing, setEditing] = useState(false);
  const [activity, setActivity] = useState<ExerciseKind>(item.activity);
  const [minutes, setMinutes] = useState<number | null>(item.minutes);
  const { busy, error, run } = useAction();
  const preview = minutes ? exerciseKcal(EXERCISES[activity].met, item.weightKg, minutes) : null;

  const save = () =>
    run(async () => {
      const parsed = exerciseSchema.safeParse({ activity, minutes, date: item.date });
      if (!parsed.success) throw new Error("ระยะเวลาต้องเป็นจำนวนเต็ม 1–1,440 นาที");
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
            {item.minutes} นาที · {fmt(item.kcal)} kcal
          </span>
        </div>
        <button className="link" onClick={() => setEditing(true)}>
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
      {preview != null && <span className="hint">ประมาณ {fmt(preview)} kcal</span>}
      <Notice>{error}</Notice>
      <div className="actions">
        <button className="button small" onClick={() => (setEditing(false), setActivity(item.activity), setMinutes(item.minutes))}>
          ยกเลิก
        </button>
        <button className="primary small" disabled={busy} onClick={save}>
          บันทึก
        </button>
      </div>
    </li>
  );
}
