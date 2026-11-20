import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { exerciseKcal, round, scaleNutrients, sumNutrients } from "../../shared/calc";
import {
  EXERCISES,
  LIMITS,
  MEAL_TYPES,
  NUTRIENT_LABELS,
  SOURCE_LABELS,
  type ExerciseKind,
  type MealType,
  type Unit,
} from "../../shared/constants";
import { localToday, relativeThaiDate } from "../../shared/dates";
import {
  exerciseSchema,
  mealSchema,
  type AnalyzeResult,
  type DraftIngredient,
  type FoodDto,
  type FrequentMeal,
  type MealDto,
} from "../../shared/schemas";
import { api, fmt, notifyChanged, useData } from "../api";
import { useApp } from "../App";
import { compressImage } from "../image";
import { Field, Icon, Notice, Num, useAction } from "../ui";

type Serving = { label: string; grams: number };
/** ร่างส่วนประกอบในฟอร์ม: amount ว่างได้ระหว่างพิมพ์ และจำหน่วยบริโภคของอาหารจากฐานข้อมูลไว้แปลงเป็นกรัม */
type Draft = Omit<DraftIngredient, "amount"> & { amount: number | null; key: number; serving: Serving | null; byServing: boolean };

let nextKey = 1;
const draft = (i: DraftIngredient, serving: Serving | null = null): Draft => ({
  ...i,
  key: nextKey++,
  serving,
  byServing: serving != null,
});
const MACROS = ["carbG", "sugarG", "proteinG", "fatG"] as const;

const defaultMealType = (): MealType => {
  const h = new Date().getHours();
  return h < 10 ? "breakfast" : h < 15 ? "lunch" : h < 21 ? "dinner" : "snack";
};

function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function Log() {
  const [tab, setTab] = useState<"meal" | "exercise">("meal");
  return (
    <>
      <div className="segmented" role="tablist">
        <button role="tab" aria-selected={tab === "meal"} onClick={() => setTab("meal")}>
          อาหาร
        </button>
        <button role="tab" aria-selected={tab === "exercise"} onClick={() => setTab("exercise")}>
          ออกกำลังกาย
        </button>
      </div>
      {tab === "meal" ? <MealTab /> : <ExerciseForm />}
    </>
  );
}

// ---------- อาหาร ----------

function MealTab() {
  const { me, date, editing, setEditing } = useApp();
  const [mealType, setMealType] = useState<MealType>(editing?.mealType ?? defaultMealType());
  const [mealDate, setMealDate] = useState(editing?.date ?? date);
  const [detailed, setDetailed] = useState(editing != null);
  // มื้อที่โหลดเข้าฟอร์มละเอียด: มื้อที่กำลังแก้ไข หรือมื้อเก่าที่เลือก "ปรับก่อนบันทึก"
  const [template, setTemplate] = useState<MealDto | null>(editing);
  // รูปที่เพิ่งสแกน: เปิดฟอร์มละเอียดแล้ววิเคราะห์ทันที scanId ทำให้สแกนใหม่ได้ฟอร์มใหม่เสมอ
  const [scan, setScan] = useState<{ id: number; photo: string } | null>(null);

  useEffect(() => {
    if (!editing) return;
    setTemplate(editing);
    setMealType(editing.mealType);
    setMealDate(editing.date);
    setDetailed(true);
  }, [editing]);

  const leaveBuilder = () => {
    setEditing(null);
    setTemplate(null);
    setScan(null);
    setDetailed(false);
  };

  const startScan = (photo: string) => {
    setTemplate(null);
    setScan({ id: Date.now(), photo });
    setDetailed(true);
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <section className="card">
        <div className="segmented" role="radiogroup" aria-label="มื้อ">
          {(Object.keys(MEAL_TYPES) as MealType[]).map((k) => (
            <button key={k} role="radio" aria-checked={mealType === k} onClick={() => setMealType(k)}>
              {MEAL_TYPES[k]}
            </button>
          ))}
        </div>
        <label className="inline-date">
          <span className="muted">บันทึกของวันที่</span>
          <input type="date" value={mealDate} max={localToday()} onChange={(e) => e.target.value && setMealDate(e.target.value)} />
        </label>
      </section>

      {detailed ? (
        <Builder
          key={`${editing?.id ?? "new"}:${template?.id ?? ""}:${scan?.id ?? ""}`}
          mealType={mealType}
          mealDate={mealDate}
          template={template}
          editing={editing}
          initialPhoto={scan?.photo ?? null}
          onClose={leaveBuilder}
        />
      ) : (
        <>
          {me.aiEnabled && <ScanButton onPhoto={startScan} />}
          <QuickAdd mealType={mealType} mealDate={mealDate} />
          <Frequent
            mealType={mealType}
            mealDate={mealDate}
            onAdjust={(m) => {
              setTemplate(m);
              setDetailed(true);
              window.scrollTo({ top: 0 });
            }}
          />
          <button className="button" onClick={() => setDetailed(true)}>
            ใส่ส่วนประกอบทีละอย่าง
          </button>
        </>
      )}
    </>
  );
}

/** ปุ่มหลักของหน้าบันทึก: ถ่ายหรือเลือกรูป ย่อรูป แล้วส่งต่อให้ฟอร์มวิเคราะห์ */
function ScanButton({ onPhoto }: { onPhoto: (photo: string) => void }) {
  const { busy, error, run } = useAction();
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) run(async () => onPhoto(await compressImage(file)));
  };
  return (
    <section className="card scan">
      <label className={`button primary scan-button${busy ? " disabled" : ""}`}>
        <Icon name="camera" size={26} />
        {busy ? "กำลังเตรียมรูป…" : "สแกนอาหารจากรูป"}
        <input type="file" accept="image/*" hidden disabled={busy} onChange={pick} />
      </label>
      <p className="hint">ถ่ายรูปมื้อนี้หรือเลือกจากคลังภาพ AI จะแยกเมนูและปริมาณให้ คุณตรวจแก้ได้ก่อนบันทึก</p>
      <Notice>{error}</Notice>
    </section>
  );
}

const savedText = (name: string, kcal: number, date: string) =>
  `บันทึก "${name}" ${fmt(kcal)} kcal ของ${relativeThaiDate(date)}แล้ว`;

/** บันทึกด่วน: รู้แค่ชื่อกับพลังงานก็บันทึกได้ สารอาหารอื่นเก็บเป็นไม่ทราบ */
function QuickAdd({ mealType, mealDate }: { mealType: MealType; mealDate: string }) {
  const [name, setName] = useState("");
  const [kcal, setKcal] = useState<number | null>(null);
  const [done, setDone] = useState("");
  const { busy, error, run } = useAction();

  const save = () => {
    setDone("");
    run(async () => {
      if (!name.trim() || !kcal) throw new Error("กรอกชื่อและพลังงาน (kcal) ก่อนบันทึก");
      const parsed = mealSchema.safeParse({
        name,
        mealType,
        date: mealDate,
        imageId: null,
        ingredients: [
          {
            name,
            amount: 1,
            refAmount: 1,
            unit: "serving",
            ref: { kcal, carbG: null, sugarG: null, proteinG: null, fatG: null },
            source: "manual",
            foodId: null,
          },
        ],
      });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      await api("POST", "/meals", parsed.data);
      notifyChanged();
      setDone(savedText(name.trim(), kcal, mealDate));
      setName("");
      setKcal(null);
    });
  };

  return (
    <section className="card">
      <h2>บันทึกด่วน</h2>
      <div className="quick">
        <input className="grow" aria-label="ชื่ออาหาร" placeholder="กินอะไร เช่น ข้าวมันไก่" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <Num aria-label="พลังงาน (kcal)" placeholder="kcal" value={kcal} onChange={setKcal} onKeyDown={(e) => e.key === "Enter" && save()} />
        <button className="primary" disabled={busy} onClick={save}>
          บันทึก
        </button>
      </div>
      <Notice>{error}</Notice>
      {done && (
        <Notice kind="ok">
          {done} <a href="#/home">ดูสรุปวันนี้</a>
        </Notice>
      )}
    </section>
  );
}

const toInput = (m: MealDto) =>
  m.ingredients.map(({ nutrients: _n, ...rest }) => rest);

/** กินบ่อยและประวัติ: กดครั้งเดียวเพื่อบันทึกมื้อเดิมซ้ำ */
function Frequent({ mealType, mealDate, onAdjust }: { mealType: MealType; mealDate: string; onAdjust: (m: MealDto) => void }) {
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
      await api("POST", "/meals", { name: m.name, mealType, date: mealDate, imageId: null, ingredients: toInput(m) });
      notifyChanged();
      setDone(savedText(m.name, m.totals.kcal, mealDate));
    });
  };

  if (!q && frequent.data && list.length === 0) return null;
  return (
    <section className="card">
      <h2>{q ? "ผลการค้นหา" : "กินบ่อย"}</h2>
      <input value={query} placeholder="ค้นหามื้อที่เคยบันทึก" aria-label="ค้นหามื้อที่เคยบันทึก" onChange={(e) => setQuery(e.target.value)} />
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
              <span className="muted">
                {fmt(meal.totals.kcal)} kcal · {count ? `บันทึกแล้ว ${count} ครั้ง` : relativeThaiDate(meal.date)}
              </span>
            </div>
            <button className="link" onClick={() => onAdjust(meal)}>
              ปรับก่อน
            </button>
            <button className="primary small" disabled={busy} aria-label={`เพิ่ม ${meal.name}`} onClick={() => relog(meal)}>
              ＋ เพิ่ม
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function IngredientRow({ item, onChange, onRemove }: { item: Draft; onChange: (d: Draft) => void; onRemove: () => void }) {
  const fromCatalog = item.source === "food-catalog";
  const kcal = item.amount != null && item.ref.kcal != null ? round((item.ref.kcal * item.amount) / item.refAmount) : null;
  const perServing = item.byServing && item.serving;
  const shown = item.amount == null ? null : perServing ? round(item.amount / perServing.grams, 2) : item.amount;
  const setShown = (v: number | null) => onChange({ ...item, amount: v == null ? null : perServing ? round(v * perServing.grams, 1) : v });
  const setUnit = (unit: Unit) => onChange({ ...item, unit, refAmount: unit === "g" ? 100 : 1, amount: unit === "g" ? 100 : 1 });
  const refLabel = item.unit === "g" ? `ต่อ ${item.refAmount} g` : "ต่อ 1 หน่วย";

  return (
    <li className="ing">
      <div className="ing-head">
        <input
          className="grow"
          aria-label="ชื่อส่วนประกอบ"
          value={item.name}
          readOnly={fromCatalog}
          maxLength={80}
          onChange={(e) => onChange({ ...item, name: e.target.value })}
        />
        <button type="button" className="icon" aria-label={`ลบ ${item.name}`} onClick={onRemove}>
          ×
        </button>
      </div>
      <div className="ing-amount">
        <Num aria-label="ปริมาณ" className="amount" value={shown} onChange={setShown} />
        {fromCatalog && item.serving ? (
          <select aria-label="หน่วย" value={item.byServing ? "serving" : "g"} onChange={(e) => onChange({ ...item, byServing: e.target.value === "serving" })}>
            <option value="serving">{item.serving.label}</option>
            <option value="g">กรัม</option>
          </select>
        ) : fromCatalog ? (
          <span className="muted">กรัม</span>
        ) : (
          <select aria-label="หน่วย" value={item.unit} onChange={(e) => setUnit(e.target.value as Unit)}>
            <option value="g">กรัม</option>
            <option value="serving">หน่วย (จาน ชิ้น ซอง)</option>
          </select>
        )}
        <strong className="ing-kcal">{kcal == null ? "— kcal" : `${fmt(kcal)} kcal`}</strong>
      </div>
      {fromCatalog ? (
        <p className="hint">
          <span className="tag">{SOURCE_LABELS[item.source]}</span>{" "}
          {perServing ? `1 ${perServing.label} ประมาณ ${perServing.grams} g · ` : ""}
          {fmt(item.ref.kcal!)} kcal ต่อ 100 g
        </p>
      ) : (
        <>
          <label className={`ref-kcal${item.ref.kcal == null ? " missing" : ""}`}>
            <span>
              <span className="tag">{SOURCE_LABELS[item.source]}</span> พลังงาน{refLabel} (kcal)
            </span>
            <Num value={item.ref.kcal} placeholder="ต้องกรอก" onChange={(v) => onChange({ ...item, ref: { ...item.ref, kcal: v } })} />
          </label>
          <details open={MACROS.some((k) => item.ref[k] != null)}>
            <summary>สารอาหารอื่น{refLabel} (ไม่บังคับ)</summary>
            <div className="nutrient-grid">
              {MACROS.map((k) => (
                <label key={k}>
                  <span>{NUTRIENT_LABELS[k]} (g)</span>
                  <Num value={item.ref[k]} placeholder="–" onChange={(v) => onChange({ ...item, ref: { ...item.ref, [k]: v } })} />
                </label>
              ))}
            </div>
          </details>
        </>
      )}
    </li>
  );
}

interface BuilderProps {
  mealType: MealType;
  mealDate: string;
  template: MealDto | null;
  editing: MealDto | null;
  /** รูปจากปุ่มสแกน: วิเคราะห์ทันทีเมื่อเปิดฟอร์ม */
  initialPhoto: string | null;
  onClose: () => void;
}

/** ฟอร์มละเอียด: ประกอบมื้อจากส่วนประกอบทีละอย่าง ใช้ตอนแก้ไขมื้อ ปรับมื้อเก่า หรือวิเคราะห์จากรูป */
function Builder({ mealType, mealDate, template, editing, initialPhoto, onClose }: BuilderProps) {
  const { me, setDate, go } = useApp();
  const [name, setName] = useState(template?.name ?? "");
  const [items, setItems] = useState<Draft[]>(() => (template ? toInput(template).map((i) => draft(i)) : []));
  const [imageId, setImageId] = useState<string | null>(editing?.imageId ?? null);
  const [photo, setPhoto] = useState<string | null>(initialPhoto);
  const [analyzing, setAnalyzing] = useState(false);
  const [query, setQuery] = useState("");
  const [foods, setFoods] = useState<FoodDto[]>([]);
  const [info, setInfo] = useState("");
  const { busy, error, setError, run } = useAction();
  const q = useDebounced(query.trim());

  useEffect(() => {
    if (!q) return setFoods([]);
    let live = true;
    api<{ foods: FoodDto[] }>("GET", `/foods/search?q=${encodeURIComponent(q)}`).then((r) => live && setFoods(r.foods), () => {});
    return () => {
      live = false;
    };
  }, [q]);

  const add = (d: Draft) => {
    if (items.length >= LIMITS.maxIngredients) return setError(`ใส่ส่วนประกอบได้สูงสุด ${LIMITS.maxIngredients} รายการ`);
    setItems((list) => [...list, d]);
    setQuery("");
  };
  const addFood = (f: FoodDto) =>
    add(draft({ name: f.name, amount: f.serving?.grams ?? 100, refAmount: 100, unit: "g", ref: f.per100g, source: "food-catalog", foodId: f.id }, f.serving));
  const addManual = () =>
    add(
      draft({
        name: query.trim(),
        amount: 1,
        refAmount: 1,
        unit: "serving",
        ref: { kcal: null, carbG: null, sugarG: null, proteinG: null, fatG: null },
        source: "manual",
        foodId: null,
      }),
    );

  const ready = items.length > 0 && items.every((i) => i.amount != null && i.amount > 0 && i.ref.kcal != null);
  const totals = sumNutrients(items.map((i) => scaleNutrients(i.ref, i.refAmount, i.amount ?? 0)));

  const doAnalyze = async (img: string, dishName?: string) => {
    setInfo("");
    setAnalyzing(true);
    try {
      const r = await api<AnalyzeResult>("POST", "/ai/analyze", { imageBase64: img, dishName });
      setName(r.dishName);
      setItems(r.ingredients.map((i) => draft(i)));
      setInfo(`AI ประมาณให้แล้ว กรุณาตรวจปริมาณก่อนบันทึก (โควตาวันนี้เหลือ ${r.quotaRemaining} ครั้ง)`);
    } finally {
      setAnalyzing(false);
    }
  };

  const pickPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    run(async () => {
      const img = await compressImage(file);
      setPhoto(img);
      setImageId(null);
      // ยังไม่มีส่วนประกอบ: วิเคราะห์ให้เลย ถ้ามีแล้วให้ผู้ใช้กดเองเพื่อไม่ทับสิ่งที่แก้ไว้
      if (me.aiEnabled && items.length === 0) await doAnalyze(img);
    });
  };

  const analyze = () => photo && run(() => doAnalyze(photo, name.trim() || undefined));

  // รูปจากปุ่มสแกน: วิเคราะห์ครั้งเดียวตอนเปิดฟอร์ม (ref กันเรียกซ้ำตอน StrictMode ใน dev)
  const scanned = useRef(false);
  useEffect(() => {
    if (!initialPhoto || !me.aiEnabled || scanned.current) return;
    scanned.current = true;
    run(() => doAnalyze(initialPhoto));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const askAi = () =>
    run(async () => add(draft((await api<{ ingredient: DraftIngredient }>("POST", "/ai/estimate", { name: query.trim() })).ingredient)));

  const save = () =>
    run(async () => {
      if (!ready) throw new Error("กรอกปริมาณและพลังงานของทุกส่วนประกอบก่อนบันทึก");
      const ingredients = items.map(({ key: _k, serving: _s, byServing: _b, ...rest }) => rest);
      const parsed = mealSchema.safeParse({ name: name.trim() || items[0].name, mealType, date: mealDate, imageId, ingredients });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      const body = { ...parsed.data };
      if (photo) body.imageId = (await api<{ imageId: string }>("POST", "/images", { imageBase64: photo })).imageId;
      await (editing ? api("PUT", `/meals/${editing.id}`, body) : api("POST", "/meals", body));
      notifyChanged();
      setDate(mealDate);
      onClose();
      go("home");
    });

  const preview = photo ? `data:image/jpeg;base64,${photo}` : imageId ? `/api/images/${imageId}` : null;

  return (
    <section className="card">
      <div className="row-between">
        <h2>{editing ? "แก้ไขมื้ออาหาร" : initialPhoto ? "สแกนอาหาร" : "ใส่ส่วนประกอบ"}</h2>
        <button className="link" onClick={onClose}>
          {editing ? "ยกเลิกการแก้ไข" : "กลับไปบันทึกด่วน"}
        </button>
      </div>

      {(me.aiEnabled || preview) && (
        <div className="photo">
          {preview && <img src={preview} alt="รูปอาหาร" />}
          <div className="photo-actions">
            {me.aiEnabled && (
              <label className="button">
                {preview ? "เปลี่ยนรูป" : "ถ่ายหรือเลือกรูปให้ AI วิเคราะห์"}
                <input type="file" accept="image/*" hidden onChange={pickPhoto} />
              </label>
            )}
            {preview && (
              <button type="button" className="link" onClick={() => (setPhoto(null), setImageId(null))}>
                เอารูปออก
              </button>
            )}
            {photo && me.aiEnabled && (
              <button type="button" className="primary" disabled={busy} onClick={analyze}>
                {analyzing ? "กำลังวิเคราะห์…" : items.length ? "วิเคราะห์อีกครั้ง" : "วิเคราะห์ด้วย AI"}
              </button>
            )}
          </div>
          {analyzing && <Notice kind="info">กำลังวิเคราะห์รูป… ปกติใช้เวลาประมาณ 10 วินาที</Notice>}
          {photo && !analyzing && items.length > 0 && (
            <p className="hint">ถ้า AI เดาชื่อเมนูผิด แก้ชื่อด้านล่างแล้วกดวิเคราะห์อีกครั้งได้</p>
          )}
          {photo && !analyzing && error && <p className="hint">กรอกส่วนประกอบเองด้านล่างได้ รูปยังอยู่และจะถูกบันทึกไปกับมื้อ</p>}
        </div>
      )}

      <Field label="ชื่อมื้อ">
        <input value={name} maxLength={80} placeholder="เช่น ข้าวมันไก่ (เว้นว่างได้)" onChange={(e) => setName(e.target.value)} />
      </Field>

      <ul className="ings">
        {items.map((item) => (
          <IngredientRow
            key={item.key}
            item={item}
            onChange={(d) => setItems((list) => list.map((x) => (x.key === d.key ? d : x)))}
            onRemove={() => setItems((list) => list.filter((x) => x.key !== item.key))}
          />
        ))}
      </ul>

      <Field label={items.length ? "เพิ่มส่วนประกอบอีก" : "ค้นหาอาหารเพื่อเพิ่มส่วนประกอบ"}>
        <input value={query} maxLength={80} placeholder="พิมพ์ชื่ออาหาร เช่น ข้าวสวย ไข่ต้ม" onChange={(e) => setQuery(e.target.value)} />
      </Field>
      {query.trim() && (
        <ul className="list compact">
          {foods.map((f) => (
            <li key={f.id}>
              <div className="grow">
                <strong>{f.name}</strong>
                <span className="muted">
                  {f.serving ? `1 ${f.serving.label} ประมาณ ${fmt((f.per100g.kcal * f.serving.grams) / 100)} kcal` : `${fmt(f.per100g.kcal)} kcal ต่อ 100 g`}
                </span>
              </div>
              <button className="button small" onClick={() => addFood(f)}>
                เพิ่ม
              </button>
            </li>
          ))}
          <li>
            <span className="grow muted">{foods.length ? "ไม่ใช่รายการข้างบน?" : "ไม่พบในฐานข้อมูลอาหาร"}</span>
            {me.aiEnabled && (
              <button className="button small" disabled={busy} onClick={askAi}>
                ถาม AI
              </button>
            )}
            <button className="button small" onClick={addManual}>
              กรอกเอง
            </button>
          </li>
        </ul>
      )}

      {items.length > 0 && (
        <p className="totals">
          รวม <strong>{fmt(totals.kcal)} kcal</strong>
          {!totals.partial && ` · คาร์บ ${fmt(totals.carbG, 1)} · โปรตีน ${fmt(totals.proteinG, 1)} · ไขมัน ${fmt(totals.fatG, 1)} g`}
        </p>
      )}
      <Notice kind="info">{info}</Notice>
      <Notice>{error}</Notice>
      <button className="primary" disabled={busy || items.length === 0} onClick={save}>
        {editing ? "บันทึกการแก้ไข" : "บันทึกมื้อนี้"}
      </button>
    </section>
  );
}

// ---------- ออกกำลังกาย ----------

function ExerciseForm() {
  const { me, date, setDate, go } = useApp();
  const [activity, setActivity] = useState<ExerciseKind>("brisk_walk");
  const [minutes, setMinutes] = useState<number | null>(30);
  const [day, setDay] = useState(date);
  const { busy, error, run } = useAction();
  const kcal = me.weightKg != null && minutes ? exerciseKcal(EXERCISES[activity].met, me.weightKg, minutes) : null;

  const save = () =>
    run(async () => {
      const parsed = exerciseSchema.safeParse({ activity, minutes, date: day });
      if (!parsed.success) throw new Error("ระยะเวลาต้องเป็นจำนวนเต็ม 1–1,440 นาที");
      await api("POST", "/exercises", parsed.data);
      setDate(day);
      notifyChanged();
      go("home");
    });

  return (
    <section className="card">
      <h2>บันทึกออกกำลังกาย</h2>
      {me.weightKg == null && (
        <Notice kind="info">
          ต้องบันทึกน้ำหนักก่อน จึงจะคำนวณพลังงานที่เผาได้ <a href="#/progress">ไปบันทึกน้ำหนัก</a>
        </Notice>
      )}
      <Field label="กิจกรรม">
        <select value={activity} onChange={(e) => setActivity(e.target.value as ExerciseKind)}>
          {Object.entries(EXERCISES).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="cols">
        <Field label="ระยะเวลา (นาที)">
          <Num value={minutes} min={1} max={1440} step={1} onChange={setMinutes} />
        </Field>
        <Field label="วันที่">
          <input type="date" value={day} max={localToday()} onChange={(e) => e.target.value && setDay(e.target.value)} />
        </Field>
      </div>
      {kcal != null && (
        <p className="totals">
          เผาผลาญประมาณ <strong>{fmt(kcal)} kcal</strong> (คิดจากน้ำหนัก {me.weightKg} กก.)
        </p>
      )}
      <Notice>{error}</Notice>
      <button className="primary" disabled={busy || me.weightKg == null} onClick={save}>
        บันทึก
      </button>
    </section>
  );
}
