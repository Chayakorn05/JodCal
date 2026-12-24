import { useState } from "react";
import type { MealType } from "../../shared/constants";
import { relativeThaiDate } from "../../shared/dates";
import type { FrequentMeal, MealDto } from "../../shared/schemas";
import { useApp } from "../App";
import { api, fmt, useData } from "../api";
import { createMeal } from "../outbox";
import { Icon, Notice, useAction } from "../ui";
import { queuedText, savedText, useDebounced } from "./shared";

const toInput = (m: MealDto) =>
  m.ingredients.map(({ nutrients: _n, serving: _s, packageG: _p, isLiquid: _l, ...rest }) => rest);

/** กินบ่อยและประวัติ: กดครั้งเดียวเพื่อบันทึกมื้อเดิมซ้ำ */
export function Frequent({ mealType, mealDate, onAdjust }: { mealType: MealType; mealDate: string; onAdjust: (m: MealDto) => void }) {
  const { me } = useApp();
  const [query, setQuery] = useState("");
  const [done, setDone] = useState("");
  const q = useDebounced(query.trim());
  const { busy, error, run } = useAction();
  const frequent = useData(() => api<{ frequent: FrequentMeal[] }>("GET", "/meals/frequent"), []);
  const found = useData(
    () => (q ? api<{ meals: MealDto[] }>("GET", `/meals/history?q=${encodeURIComponent(q)}&size=10`) : Promise.resolve({ meals: [] })),
    [q],
  );
  const list: { meal: MealDto; count?: number }[] = q ? (found.data?.meals ?? []).map((meal) => ({ meal })) : (frequent.data?.frequent ?? []);

  const relog = (m: MealDto) => {
    setDone("");
    run(async () => {
      const result = await createMeal(me.id, { name: m.name, mealType, date: mealDate, imageId: null, ingredients: toInput(m) });
      setDone(result === "queued" ? queuedText(m.name) : savedText(m.name, m.totals.kcal, mealDate));
    });
  };

  if (!q && frequent.data && list.length === 0) return null;
  return (
    <section className="card log-card">
      <h2>{q ? "ผลการค้นหา" : "กินบ่อย"}</h2>
      <div className="search-box">
        <span className="search-ico" aria-hidden="true">
          <Icon name="search" size={18} />
        </span>
        <input value={query} placeholder="ค้นหามื้อที่เคยบันทึก" aria-label="ค้นหามื้อที่เคยบันทึก" onChange={(e) => setQuery(e.target.value)} />
      </div>
      <Notice>{error}</Notice>
      {done && (
        <Notice kind="ok">
          {done} <a href="#/home">ดูสรุปวันนี้</a>
        </Notice>
      )}
      {q && found.data && list.length === 0 && <p className="muted">ไม่พบมื้อที่ชื่อตรงกับ "{q}"</p>}
      <ul className="list">
        {list.map(({ meal, count }) => (
          <li key={meal.id}>
            <div className="grow">
              <strong>{meal.name}</strong>
              <span className="muted item-meta">
                <span className="item-kcal">{fmt(meal.totals.kcal)} kcal</span> ·{" "}
                {count ? `บันทึกแล้ว ${count} ครั้ง` : relativeThaiDate(meal.date)}
              </span>
            </div>
            <div className="log-item-acts">
              <button
                type="button"
                className="log-act"
                aria-label={`ปรับก่อนบันทึก ${meal.name}`}
                onClick={() => onAdjust(meal)}
              >
                <Icon name="edit" size={18} />
              </button>
              <button
                type="button"
                className="icon soft"
                disabled={busy}
                aria-label={`เพิ่ม ${meal.name}`}
                onClick={() => relog(meal)}
              >
                <Icon name="plus" size={20} />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
