import { useState } from "react";
import { bmi } from "../../shared/calc";
import { formatThaiDate, localToday } from "../../shared/dates";
import { weightLogSchema, type Me, type WeeklyDay, type WeightLogDto } from "../../shared/schemas";
import { api, fmt, notifyChanged, useData } from "../api";
import { useApp } from "../App";
import { LineChart, WeekBars } from "../Charts";
import { confirmAction, Field, Icon, Notice, Num, Sheet, useAction } from "../ui";

export function Progress() {
  const { me, setMe, date } = useApp();
  const today = localToday();
  const [logOpen, setLogOpen] = useState(false);
  const [day, setDay] = useState(today);
  const [weightKg, setWeightKg] = useState<number | null>(me.weightKg);
  const [metric, setMetric] = useState<"weight" | "bmi">("weight");
  const { busy, error, setError, run } = useAction();
  const removeAction = useAction();
  const logs = useData(() => api<{ logs: WeightLogDto[] }>("GET", "/weight-logs"), []);
  const week = useData(() => api<{ days: WeeklyDay[] }>("GET", `/summary/weekly?date=${date}`), [date]);

  const openLog = () => {
    setWeightKg(me.weightKg);
    setDay(localToday());
    setError("");
    setLogOpen(true);
  };

  const save = async () => {
    const ok = await run(async () => {
      const parsed = weightLogSchema.safeParse({ date: day, weightKg });
      if (!parsed.success) throw new Error("น้ำหนักต้องอยู่ระหว่าง 20–500 กก.");
      setMe(await api<Me>("PUT", "/weight-logs", parsed.data));
      notifyChanged();
    });
    if (ok) setLogOpen(false);
  };

  const remove = async (log: WeightLogDto) => {
    if (!(await confirmAction(`ลบน้ำหนักของ${formatThaiDate(log.date)} ใช่ไหม`, { detail: "ลบแล้วกู้คืนไม่ได้" }))) return;
    await removeAction.run(async () => {
      setMe(await api<Me>("DELETE", `/weight-logs/${log.id}`));
      notifyChanged();
    });
  };

  const list = logs.data?.logs ?? [];
  const days = week.data?.days ?? [];
  const logged = days.filter((d) => d.kcal > 0);
  const targetWeight = me.goal?.settings.targetWeightKg ?? null;
  const targetBmi = targetWeight != null && me.heightCm != null ? bmi(targetWeight, me.heightCm) : null;
  const avgOf = (pick: (d: WeeklyDay) => number) => (logged.length ? logged.reduce((s, d) => s + pick(d), 0) / logged.length : 0);
  const avgKcal = avgOf((d) => d.kcal);
  const avgCarb = avgOf((d) => d.carbG);
  const avgProtein = avgOf((d) => d.proteinG);
  const avgFat = avgOf((d) => d.fatG);
  const totalBurned = days.reduce((s, d) => s + d.burnedKcal, 0);
  const exerciseDays = days.filter((d) => d.burnedKcal > 0).length;

  return (
    <>
      <header className="page-head">
        <h1>ความคืบหน้า</h1>
        <button type="button" className="small soft weight-log-btn" onClick={openLog}>
          <Icon name="scale" size={18} />
          บันทึกน้ำหนัก
        </button>
      </header>

      <section className="card">
        <div className="weight-hero">
          <div className="weight-hero-main">
            <span className="weight-num">{me.weightKg != null ? me.weightKg : "—"}</span>
            <span className="weight-unit">กก.</span>
          </div>
          <div className="weight-hero-meta">
            {me.bmi != null && <span className="pill">BMI {me.bmi}</span>}
            {targetWeight != null && me.weightKg != null && (
              <span className="weight-target">
                {me.weightKg === targetWeight ? "ถึงเป้าแล้ว" : `อีก ${fmt(Math.abs(me.weightKg - targetWeight), 1)} กก. ถึงเป้า`}
              </span>
            )}
          </div>
        </div>

        <div className="segmented progress-tabs" role="tablist" aria-label="เลือกกราฟ">
          <button type="button" role="tab" aria-selected={metric === "weight"} onClick={() => setMetric("weight")}>
            น้ำหนัก
          </button>
          <button type="button" role="tab" aria-selected={metric === "bmi"} onClick={() => setMetric("bmi")}>
            BMI
          </button>
        </div>

        {metric === "weight" ? (
          <>
            <LineChart
              title="น้ำหนัก (กก.)"
              unit="กก."
              data={list.map((l) => ({ date: l.date, value: l.weightKg }))}
              target={targetWeight}
            />
            {targetWeight != null && me.weightKg != null && (
              <p className="hint">
                เป้าหมาย {targetWeight} กก.
                {me.weightKg === targetWeight ? " — ถึงเป้าแล้ว" : ` — อีก ${fmt(Math.abs(me.weightKg - targetWeight), 1)} กก.`}
              </p>
            )}
          </>
        ) : (
          <>
            <LineChart title="BMI" unit="" data={list.map((l) => ({ date: l.date, value: l.bmi }))} target={targetBmi} />
            {me.bmi != null && (
              <p className="hint">
                BMI ปัจจุบัน {me.bmi}
                {targetBmi != null && ` · เป้าหมาย ${targetBmi}`}
              </p>
            )}
          </>
        )}

        <Notice>{removeAction.error}</Notice>

        {list.length > 0 && (
          <details>
            <summary>ดูเป็นตาราง ({list.length} รายการ)</summary>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>วันที่</th>
                    <th>น้ำหนัก</th>
                    <th>BMI</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {[...list].reverse().map((l) => (
                    <tr key={l.id}>
                      <td>{formatThaiDate(l.date)}</td>
                      <td>{l.weightKg}</td>
                      <td>{l.bmi}</td>
                      <td>
                        <button type="button" className="link danger table-del" disabled={removeAction.busy} onClick={() => remove(l)}>
                          ลบ
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </section>

      <section className="card">
        <div className="row-between week-head">
          <h2>สรุป 7 วัน</h2>
          <span className="muted">ถึงวันที่ {formatThaiDate(date)}</span>
        </div>
        {days.length > 0 && (
          <>
            <WeekBars days={days} goal={me.goal?.kcal ?? null} />
            <div className="week-avg">
              <div className="week-avg-main">
                <span className="week-avg-label">เฉลี่ยวันที่มีบันทึก</span>
                <strong className="week-avg-num">
                  {fmt(avgKcal)} <span>kcal</span>
                </strong>
              </div>
              <span className="pill">{logged.length} จาก 7 วัน</span>
            </div>
            <div className="summary-grid">
              {[
                { label: "คาร์บเฉลี่ย", val: avgCarb, goal: me.goal?.carbG, tone: "carb" },
                { label: "โปรตีนเฉลี่ย", val: avgProtein, goal: me.goal?.proteinG, tone: "protein" },
                { label: "ไขมันเฉลี่ย", val: avgFat, goal: me.goal?.fatG, tone: "fat" },
              ].map((s) => (
                <div key={s.label} className="summary-stat">
                  <span className="stat-head">
                    <span className={`stat-dot ${s.tone}`} aria-hidden="true" />
                    {s.label}
                  </span>
                  <strong>{fmt(s.val)} g/วัน</strong>
                  {s.goal != null && <span className="hint">เป้า {fmt(s.goal)} g</span>}
                </div>
              ))}
              <div className="summary-stat">
                <span className="stat-head">
                  <span className="stat-flame" aria-hidden="true">
                    <Icon name="flame" size={16} />
                  </span>
                  เผาผลาญ 7 วัน
                </span>
                <strong>{fmt(totalBurned)} kcal</strong>
                <span className="hint">{exerciseDays > 0 ? `${exerciseDays} วัน` : "ยังไม่มีบันทึก"}</span>
              </div>
            </div>
          </>
        )}
      </section>

      <Sheet open={logOpen} title="บันทึกน้ำหนัก" onClose={() => setLogOpen(false)}>
        {me.heightCm == null ? (
          <Notice kind="info">
            กรอกส่วนสูงก่อน จึงจะบันทึกน้ำหนักและคำนวณ BMI ได้{" "}
            <a href="#/account" onClick={() => setLogOpen(false)}>
              ไปหน้าบัญชี
            </a>
          </Notice>
        ) : (
          <>
            <div className="cols">
              <Field label="น้ำหนัก (กก.)">
                <Num value={weightKg} min={20} max={500} onChange={setWeightKg} />
              </Field>
              <Field label="วันที่">
                <input type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} />
              </Field>
            </div>
            <Notice>{error}</Notice>
            <button type="button" className="primary" disabled={busy} onClick={save}>
              บันทึกน้ำหนัก
            </button>
          </>
        )}
      </Sheet>
    </>
  );
}
