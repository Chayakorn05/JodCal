import { useState } from "react";
import { NUTRIENT_LABELS, type MealType, type Unit } from "../../shared/constants";
import { userFoodSchema, type DraftIngredient, type UserFoodDto } from "../../shared/schemas";
import { useApp } from "../App";
import { api, fmt, notifyChanged } from "../api";
import { createMeal } from "../outbox";
import { confirmAction, Field, Icon, Notice, Num, useAction } from "../ui";
import { MACROS, queuedText, savedText, userFoodToDraft } from "./shared";

const EMPTY_REF = {
  kcal: null as number | null,
  carbG: null as number | null,
  sugarG: null as number | null,
  proteinG: null as number | null,
  fatG: null as number | null,
};

/** อาหารของฉัน: บันทึกเมนูหรือวัตถุดิบประจำไว้กดเพิ่มได้ทันที */
export function MyFoods({
  mealType,
  mealDate,
  foods,
  onAdjust,
}: {
  mealType: MealType;
  mealDate: string;
  foods: UserFoodDto[];
  onAdjust: (item: DraftIngredient) => void;
}) {
  const { me } = useApp();
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState<Unit>("serving");
  const [refAmount, setRefAmount] = useState(1);
  const [ref, setRef] = useState(EMPTY_REF);
  const [done, setDone] = useState("");
  const { busy, error, setError, run } = useAction();

  const openCreate = () => {
    setEditId(null);
    setName("");
    setUnit("serving");
    setRefAmount(1);
    setRef(EMPTY_REF);
    setError("");
    setFormOpen(true);
  };

  const openEdit = (f: UserFoodDto) => {
    setEditId(f.id);
    setName(f.name);
    setUnit(f.unit);
    setRefAmount(f.refAmount);
    setRef(f.ref);
    setError("");
    setFormOpen(true);
  };

  const changeUnit = (u: Unit) => {
    setUnit(u);
    setRefAmount(u === "g" ? 100 : 1);
  };

  const saveForm = () =>
    run(async () => {
      const parsed = userFoodSchema.safeParse({ name, unit, refAmount, ref });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      if (editId) await api<UserFoodDto>("PUT", `/my-foods/${editId}`, parsed.data);
      else await api<UserFoodDto>("POST", "/my-foods", parsed.data);
      setFormOpen(false);
      setEditId(null);
      notifyChanged();
    });

  const remove = async (f: UserFoodDto) => {
    if (!(await confirmAction(`ลบ "${f.name}" จากอาหารของฉันใช่ไหม`, { detail: "ลบแล้วกู้คืนไม่ได้" }))) return;
    await run(async () => {
      await api("DELETE", `/my-foods/${f.id}`);
      notifyChanged();
    });
  };

  const logNow = (f: UserFoodDto) => {
    setDone("");
    run(async () => {
      const { serving: _s, ...ing } = userFoodToDraft(f);
      const result = await createMeal(me.id, { name: f.name, mealType, date: mealDate, imageId: null, ingredients: [{ ...ing, ref: f.ref }] });
      setDone(result === "queued" ? queuedText(f.name) : savedText(f.name, f.ref.kcal, mealDate));
    });
  };

  const refLabel = unit === "g" ? `ต่อ ${refAmount} g` : "ต่อ 1 หน่วย";

  return (
    <section className="card log-card">
      <div className="row-between">
        <h2>อาหารของฉัน</h2>
        {!formOpen && (
          <button type="button" className="button small soft" onClick={openCreate}>
            <Icon name="plus" size={16} />
            สร้างใหม่
          </button>
        )}
      </div>

      {formOpen && (
        <div className="my-food-form">
          <Field label="ชื่ออาหาร">
            <input value={name} maxLength={80} placeholder="เช่น อกไก่ปั่น" onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="cols">
            <Field label="หน่วยอ้างอิง">
              <select value={unit} onChange={(e) => changeUnit(e.target.value as Unit)}>
                <option value="serving">1 หน่วย (จาน ชิ้น แก้ว)</option>
                <option value="g">100 กรัม</option>
              </select>
            </Field>
            <Field label={`พลังงาน${refLabel} (kcal)`}>
              <Num value={ref.kcal} placeholder="ต้องกรอก" onChange={(kcal) => setRef({ ...ref, kcal })} />
            </Field>
          </div>
          <details open={MACROS.some((k) => ref[k] != null)}>
            <summary>สารอาหารอื่น{refLabel} (ไม่บังคับ)</summary>
            <div className="nutrient-grid">
              {MACROS.map((k) => (
                <label key={k}>
                  <span>{NUTRIENT_LABELS[k]} (g)</span>
                  <Num value={ref[k]} placeholder="–" onChange={(v) => setRef({ ...ref, [k]: v })} />
                </label>
              ))}
            </div>
          </details>
          <div className="actions">
            <button type="button" className="button small" onClick={() => setFormOpen(false)}>
              ยกเลิก
            </button>
            <button type="button" className="primary small" disabled={busy} onClick={saveForm}>
              {editId ? "บันทึกการแก้ไข" : "บันทึก"}
            </button>
          </div>
        </div>
      )}

      <Notice>{error}</Notice>
      {done && (
        <Notice kind="ok">
          {done} <a href="#/home">ดูสรุปวันนี้</a>
        </Notice>
      )}
      {foods.length === 0 && !formOpen && <p className="muted">บันทึกเมนูหรือวัตถุดิบที่กินประจำไว้กดเพิ่มได้เร็วขึ้น</p>}
      {foods.length > 0 && (
        <ul className="list">
          {foods.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                className="item-main grow"
                title="ปรับปริมาณก่อนบันทึก"
                onClick={() => onAdjust(userFoodToDraft(f))}
              >
                <strong>{f.name}</strong>
                <span className="muted item-meta">
                  <span className="item-kcal">{fmt(f.ref.kcal)} kcal</span> · {f.unit === "g" ? `ต่อ ${f.refAmount} g` : "ต่อ 1 หน่วย"}
                </span>
                <span className="visually-hidden"> — ปรับก่อนบันทึก</span>
              </button>
              <div className="log-item-acts">
                <button type="button" className="log-act" aria-label={`แก้ไข ${f.name}`} onClick={() => openEdit(f)}>
                  <Icon name="edit" size={18} />
                </button>
                <button
                  type="button"
                  className="log-act danger-act"
                  aria-label={`ลบ ${f.name}`}
                  onClick={() => remove(f)}
                >
                  <Icon name="trash" size={18} />
                </button>
                <button
                  type="button"
                  className="icon soft"
                  disabled={busy}
                  aria-label={`เพิ่ม ${f.name}`}
                  onClick={() => logNow(f)}
                >
                  <Icon name="plus" size={20} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
