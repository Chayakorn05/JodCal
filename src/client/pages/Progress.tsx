import { useState } from "react";
import { formatThaiDate, localToday } from "../../shared/dates";
import { weightLogSchema, type Me, type WeeklyDay, type WeightLogDto } from "../../shared/schemas";
import { api, fmt, notifyChanged, useData } from "../api";
import { useApp } from "../App";
import { LineChart, WeekBars } from "../Charts";
import { Field, Notice, Num, useAction } from "../ui";

export function Progress() {
  const { me, setMe, date } = useApp();
  const today = localToday();
  const [day, setDay] = useState(today);
  const [weightKg, setWeightKg] = useState<number | null>(me.weightKg);
  const { busy, error, run } = useAction();
  const logs = useData(() => api<{ logs: WeightLogDto[] }>("GET", "/weight-logs"), []);
  const week = useData(() => api<{ days: WeeklyDay[] }>("GET", `/summary/weekly?date=${date}`), [date]);

  const save = () =>
    run(async () => {
      const parsed = weightLogSchema.safeParse({ date: day, weightKg });
      if (!parsed.success) throw new Error("น้ำหนักต้องอยู่ระหว่าง 20–500 กก.");
      setMe(await api<Me>("PUT", "/weight-logs", parsed.data));
      notifyChanged();
    });

  const remove = async (log: WeightLogDto) => {
    if (!window.confirm(`ลบน้ำหนักของวันที่ ${formatThaiDate(log.date)} ใช่ไหม`)) return;
    setMe(await api<Me>("DELETE", `/weight-logs/${log.id}`));
    notifyChanged();
  };

  const list = logs.data?.logs ?? [];
  const days = week.data?.days ?? [];
  const logged = days.filter((d) => d.kcal > 0);

  return (
    <>
      <section className="card">
        <h2>บันทึกน้ำหนัก</h2>
        {me.heightCm == null ? (
          <Notice kind="info">
            กรอกส่วนสูงก่อน จึงจะบันทึกน้ำหนักและคำนวณ BMI ได้ <a href="#/account">ไปหน้าบัญชี</a>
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
            <button className="primary" disabled={busy} onClick={save}>
              บันทึกน้ำหนัก
            </button>
            {me.bmi != null && (
              <p className="totals">
                ปัจจุบัน <strong>{me.weightKg} กก.</strong> · BMI <strong>{me.bmi}</strong>
              </p>
            )}
          </>
        )}
      </section>

      <section className="card">
        <h2>น้ำหนักและ BMI ย้อนหลัง 1 ปี</h2>
        <LineChart title="น้ำหนัก (กก.)" unit="กก." data={list.map((l) => ({ date: l.date, value: l.weightKg }))} />
        {list.length > 0 && <LineChart title="BMI" unit="" data={list.map((l) => ({ date: l.date, value: l.bmi }))} />}
        {list.length > 0 && (
          <details>
            <summary>ดูเป็นตาราง ({list.length} รายการ)</summary>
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
                      <button className="link danger" onClick={() => remove(l)}>
                        ลบ
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </section>

      <section className="card">
        <h2>สรุป 7 วัน</h2>
        <p className="muted">ถึงวันที่ {formatThaiDate(date)}</p>
        {days.length > 0 && (
          <>
            <WeekBars days={days} goal={me.goal?.kcal ?? null} />
            <p className="totals">
              เฉลี่ยวันที่มีบันทึก{" "}
              <strong>{logged.length ? fmt(logged.reduce((s, d) => s + d.kcal, 0) / logged.length) : 0} kcal</strong> ({logged.length} จาก 7 วัน)
            </p>
            <details>
              <summary>ดูเป็นตาราง</summary>
              <table>
                <thead>
                  <tr>
                    <th>วัน</th>
                    <th>กิน</th>
                    <th>เผา</th>
                    <th>ค / ป / ข (g)</th>
                  </tr>
                </thead>
                <tbody>
                  {days.map((d) => (
                    <tr key={d.date}>
                      <td>{formatThaiDate(d.date)}</td>
                      <td>{fmt(d.kcal)}</td>
                      <td>{fmt(d.burnedKcal)}</td>
                      <td>
                        {fmt(d.carbG)} / {fmt(d.proteinG)} / {fmt(d.fatG)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </>
        )}
      </section>
    </>
  );
}
