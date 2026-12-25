import { useEffect, useState } from "react";
import { bmi } from "../../shared/calc";
import { addDays, formatThaiDate, localToday } from "../../shared/dates";
import { weightLogSchema, type Me, type RangeSummary, type WeightLogDto } from "../../shared/schemas";
import { ON_TARGET_RATIO, RANGES, rangeStats, weeklyWeightChange, weightTrend, type RangeDays } from "../../shared/stats";
import { api, fmt, notifyChanged, useData } from "../api";
import { useApp } from "../App";
import { DayBars, LineChart, type BarMetric } from "../Charts";
import { confirmAction, confirmBody, Field, Icon, Notice, Num, Sheet, useAction } from "../ui";

export function Progress() {
  const { me, setMe } = useApp();
  const today = localToday();
  const [logOpen, setLogOpen] = useState(false);
  const [day, setDay] = useState(today);
  const [weightKg, setWeightKg] = useState<number | null>(me.weightKg);
  const [metric, setMetric] = useState<"weight" | "bmi">("weight");
  const { busy, error, setError, run } = useAction();
  const removeAction = useAction();
  const logs = useData(() => api<{ logs: WeightLogDto[] }>("GET", "/weight-logs"), []);

  const openLog = () => {
    setWeightKg(me.weightKg);
    setDay(localToday());
    setError("");
    setLogOpen(true);
  };

  const save = async () => {
    if (!(await confirmBody(weightKg, me.heightCm))) return;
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
  // แนวโน้มมีประโยชน์เมื่อชั่งหลายครั้งพอ น้อยกว่านี้เส้นตรงระหว่างจุดอ่านง่ายกว่า
  const trend = list.length >= 7 ? weightTrend(list) : null;
  const weeklyChange = weeklyWeightChange(list);
  const targetWeight = me.goal?.settings.targetWeightKg ?? null;
  const targetBmi = targetWeight != null && me.heightCm != null ? bmi(targetWeight, me.heightCm) : null;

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
              trend={trend}
            />
            {weeklyChange != null && (
              <p className="hint">
                {Math.abs(weeklyChange) < 0.05
                  ? "4 สัปดาห์ล่าสุดน้ำหนักค่อนข้างคงที่"
                  : `4 สัปดาห์ล่าสุด${weeklyChange < 0 ? "ลดลง" : "เพิ่มขึ้น"}ราว ${fmt(Math.abs(weeklyChange), 1)} กก. ต่อสัปดาห์`}
              </p>
            )}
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

      <EnergySummary end={today} />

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

/** สรุปพลังงานและสารอาหาร 7, 30 หรือ 90 วัน เลื่อนดูช่วงก่อนได้ และเทียบกับช่วงก่อนหน้า */
function EnergySummary({ end: lastDay }: { end: string }) {
  const { me } = useApp();
  const [range, setRange] = useState<RangeDays>(7);
  const [bars, setBars] = useState<BarMetric>("kcal");
  const [end, setEnd] = useState(lastDay);
  useEffect(() => setEnd(lastDay), [lastDay]);
  const { data, error } = useData(() => api<RangeSummary>("GET", `/summary/range?date=${end}&days=${range}`), [end, range]);

  const goal = me.goal?.kcal ?? null;
  const days = data?.days ?? [];
  const now = rangeStats(days, goal);
  const before = rangeStats(data?.previous ?? [], goal);
  // บันทึกด่วนมีแค่พลังงาน ถ้าทั้งช่วงไม่มีสารอาหารเลย อย่าแสดงเป็น 0 g
  const noMacros = now.loggedDays > 0 && now.carbG + now.proteinG + now.fatG === 0;
  // กล่องค่าเฉลี่ยต้องเป็นเรื่องเดียวกับกราฟที่เลือก
  const unit = bars === "kcal" ? "kcal" : "g";
  const diff = Math.round(now[bars] - before[bars]);
  const comparable = now.loggedDays > 0 && before.loggedDays > 0 && (bars === "kcal" || before.carbG + before.proteinG + before.fatG > 0);
  const move = (step: 1 | -1) => setEnd((e) => (step > 0 && addDays(e, range) > lastDay ? lastDay : addDays(e, step * range)));

  return (
    <section className="card">
      <h2>พลังงานและสารอาหาร</h2>
      <div className="segmented progress-tabs" role="tablist" aria-label="ช่วงเวลา">
        {RANGES.map((r) => (
          <button key={r} type="button" role="tab" aria-selected={range === r} onClick={() => (setRange(r), setEnd(lastDay))}>
            {r} วัน
          </button>
        ))}
      </div>
      <div className="range-nav">
        <button type="button" className="icon" aria-label="ช่วงก่อนหน้า" onClick={() => move(-1)}>
          <Icon name="chevronLeft" size={20} />
        </button>
        <span aria-live="polite">
          {formatThaiDate(addDays(end, 1 - range))} – {formatThaiDate(end)}
        </span>
        <button type="button" className="icon" aria-label="ช่วงถัดไป" disabled={end >= lastDay} onClick={() => move(1)}>
          <Icon name="chevronRight" size={20} />
        </button>
      </div>
      <Notice>{error}</Notice>
      {days.length > 0 && now.loggedDays === 0 && now.exerciseDays === 0 && <p className="muted">ช่วงนี้ยังไม่มีบันทึก</p>}
      {(now.loggedDays > 0 || now.exerciseDays > 0) && (
        <>
          <div className="segmented progress-tabs" role="tablist" aria-label="ข้อมูลในกราฟ">
            <button type="button" role="tab" aria-selected={bars === "kcal"} onClick={() => setBars("kcal")}>
              พลังงาน
            </button>
            <button type="button" role="tab" aria-selected={bars === "proteinG"} onClick={() => setBars("proteinG")}>
              โปรตีน
            </button>
          </div>
          {bars === "proteinG" && noMacros ? (
            <p className="muted">ช่วงนี้บันทึกไว้แค่พลังงาน จึงไม่มีข้อมูลโปรตีน</p>
          ) : (
            <DayBars days={days} goal={bars === "kcal" ? goal : (me.goal?.proteinG ?? null)} metric={bars} />
          )}
          {(bars === "kcal" || !noMacros) && (
            <div className="week-avg">
              <div className="week-avg-main">
                <span className="week-avg-label">{bars === "kcal" ? "เฉลี่ยวันที่มีบันทึก" : "โปรตีนเฉลี่ยวันที่มีบันทึก"}</span>
                <strong className="week-avg-num">
                  {fmt(now[bars])} <span>{unit}</span>
                </strong>
                <span className="week-avg-label">
                  {!comparable
                    ? "ไม่มีข้อมูลช่วงก่อนให้เทียบ"
                    : diff === 0
                      ? "เท่ากับช่วงก่อน"
                      : `${diff > 0 ? "มากกว่า" : "น้อยกว่า"}ช่วงก่อน ${fmt(Math.abs(diff))} ${unit}`}
                </span>
              </div>
              <span className="pill">
                {now.loggedDays} จาก {days.length} วัน
              </span>
            </div>
          )}
          <div className="summary-grid">
            {[
              { label: "คาร์บเฉลี่ย", val: now.carbG, goal: me.goal?.carbG, tone: "carb" },
              { label: "โปรตีนเฉลี่ย", val: now.proteinG, goal: me.goal?.proteinG, tone: "protein" },
              { label: "ไขมันเฉลี่ย", val: now.fatG, goal: me.goal?.fatG, tone: "fat" },
            ].map((s) => (
              <div key={s.label} className="summary-stat">
                <span className="stat-head">
                  <span className={`stat-dot ${s.tone}`} aria-hidden="true" />
                  {s.label}
                </span>
                <strong>{noMacros ? "ไม่มีข้อมูล" : `${fmt(s.val)} g/วัน`}</strong>
                {s.goal != null && <span className="hint">เป้า {fmt(s.goal)} g</span>}
              </div>
            ))}
            <div className="summary-stat">
              <span className="stat-head">
                <span className="stat-flame" aria-hidden="true">
                  <Icon name="flame" size={16} />
                </span>
                เผาผลาญรวม
              </span>
              <strong>{fmt(now.burnedKcal)} kcal</strong>
              <span className="hint">{now.exerciseDays > 0 ? `${now.exerciseDays} วัน` : "ยังไม่มีบันทึก"}</span>
            </div>
            {now.onTargetDays != null && (
              <div className="summary-stat wide">
                <span className="stat-head">วันที่พลังงานใกล้เป้า</span>
                <strong>
                  {now.onTargetDays} จาก {now.loggedDays} วันที่บันทึก
                </strong>
                <span className="hint">ต่างจากเป้าปัจจุบัน {fmt(goal!)} kcal ไม่เกิน {ON_TARGET_RATIO * 100}%</span>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
