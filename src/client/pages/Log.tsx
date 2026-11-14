import { useEffect, useState, type ChangeEvent } from "react";
import { exerciseKcal, isComplete, round, scaleNutrients } from "../../shared/calc";
import {
  EXERCISES,
  LIMITS,
  MEAL_TYPES,
  NUTRIENT_KEYS,
  NUTRIENT_LABELS,
  SOURCE_LABELS,
  type ExerciseKind,
  type MealType,
} from "../../shared/constants";
import { localToday } from "../../shared/dates";
import {
  exerciseSchema,
  favoriteSchema,
  mealSchema,
  type AnalyzeResult,
  type DraftIngredient,
  type FavoriteDto,
  type FoodDto,
  type MealDto,
} from "../../shared/schemas";
import { api, fmt, notifyChanged, useData } from "../api";
import { useApp } from "../App";
import { compressImage } from "../image";
import { Field, Notice, Num, useAction } from "../ui";

type Draft = Omit<DraftIngredient, "amountG"> & { amountG: number | null; key: number };
let nextKey = 1;
const withKey = (i: DraftIngredient): Draft => ({ ...i, key: nextKey++ });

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
  const { editing } = useApp();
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
      {tab === "meal" ? <MealForm key={editing?.id ?? "new"} /> : <ExerciseForm />}
    </>
  );
}

function IngredientRow({ item, onChange, onRemove }: { item: Draft; onChange: (d: Draft) => void; onRemove: () => void }) {
  const fromCatalog = item.source === "food-catalog";
  const kcal = item.amountG != null && item.ref.kcal != null ? round((item.ref.kcal * item.amountG) / item.refAmountG) : null;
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
        <Num aria-label="ปริมาณ (กรัม)" className="amount" value={item.amountG} onChange={(amountG) => onChange({ ...item, amountG })} />
        <span className="muted">g</span>
        <button type="button" className="icon" aria-label={`ลบ ${item.name}`} onClick={onRemove}>
          ×
        </button>
      </div>
      <div className="ing-meta">
        <span className="tag">{SOURCE_LABELS[item.source]}</span>
        <strong>{kcal == null ? "— kcal" : `${fmt(kcal)} kcal`}</strong>
      </div>
      {fromCatalog ? (
        <p className="hint">
          ต่อ 100 g: {fmt(item.ref.kcal!)} kcal · คาร์บ {item.ref.carbG} · น้ำตาล {item.ref.sugarG} · โปรตีน {item.ref.proteinG} · ไขมัน {item.ref.fatG} g
        </p>
      ) : (
        <div className="nutrient-grid">
          <span className="hint">ต่อ {item.refAmountG} g</span>
          {NUTRIENT_KEYS.map((k) => (
            <label key={k} className={item.ref[k] == null ? "missing" : ""}>
              <span>{NUTRIENT_LABELS[k]}</span>
              <Num value={item.ref[k]} placeholder="?" onChange={(v) => onChange({ ...item, ref: { ...item.ref, [k]: v } })} />
            </label>
          ))}
        </div>
      )}
    </li>
  );
}

function MealForm() {
  const { me, date, setDate, editing, setEditing, go } = useApp();
  const [name, setName] = useState(editing?.name ?? "");
  const [mealType, setMealType] = useState<MealType>(editing?.mealType ?? defaultMealType());
  const [mealDate, setMealDate] = useState(editing?.date ?? date);
  const [items, setItems] = useState<Draft[]>(() => (editing?.ingredients ?? []).map(withKey));
  const [imageId, setImageId] = useState<string | null>(editing?.imageId ?? null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [foods, setFoods] = useState<FoodDto[]>([]);
  const [info, setInfo] = useState("");
  const { busy, error, setError, run } = useAction();
  const q = useDebounced(query.trim());
  const favorites = useData(() => api<{ favorites: FavoriteDto[] }>("GET", "/favorites"), []);

  useEffect(() => {
    if (!q) return setFoods([]);
    let live = true;
    api<{ foods: FoodDto[] }>("GET", `/foods/search?q=${encodeURIComponent(q)}`).then((r) => live && setFoods(r.foods), () => {});
    return () => {
      live = false;
    };
  }, [q]);

  const add = (i: DraftIngredient) => {
    if (items.length >= LIMITS.maxIngredients) return setError(`ใส่ส่วนประกอบได้สูงสุด ${LIMITS.maxIngredients} รายการ`);
    setItems((list) => [...list, withKey(i)]);
    setQuery("");
  };
  const load = (src: { name: string; mealType: MealType; ingredients: DraftIngredient[] }) => {
    setName(src.name);
    setMealType(src.mealType);
    setItems(src.ingredients.map(withKey));
    setInfo(`โหลด "${src.name}" แล้ว ตรวจปริมาณก่อนบันทึก`);
  };

  const complete = items.length > 0 && items.every((i) => i.amountG != null && i.amountG > 0 && isComplete(i.ref));
  const totals = { kcal: 0, carbG: 0, sugarG: 0, proteinG: 0, fatG: 0 };
  for (const i of items) {
    const n = scaleNutrients(i.ref, i.refAmountG, i.amountG ?? 0);
    for (const k of NUTRIENT_KEYS) totals[k] += n[k] ?? 0;
  }
  const ingredients = () => items.map(({ key: _key, ...rest }) => rest);

  const pickPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) run(async () => (setPhoto(await compressImage(file)), setImageId(null)));
  };

  const analyze = () =>
    run(async () => {
      const r = await api<AnalyzeResult>("POST", "/ai/analyze", { imageBase64: photo, dishName: name.trim() || undefined });
      setName(r.dishName);
      setItems(r.ingredients.map(withKey));
      setInfo(`AI ประมาณให้แล้ว กรุณาตรวจและแก้ก่อนบันทึก (โควตาวันนี้เหลือ ${r.quotaRemaining} ครั้ง)`);
    });

  const askAi = () =>
    run(async () => add((await api<{ ingredient: DraftIngredient }>("POST", "/ai/estimate", { name: query.trim() })).ingredient));

  const save = () =>
    run(async () => {
      if (!complete) throw new Error("กรอกปริมาณและสารอาหารของทุกส่วนประกอบให้ครบก่อนบันทึก");
      const draft = { name, mealType, date: mealDate, imageId, ingredients: ingredients() };
      const parsed = mealSchema.safeParse(draft);
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      const body = { ...parsed.data };
      if (photo) body.imageId = (await api<{ imageId: string }>("POST", "/images", { imageBase64: photo })).imageId;
      await (editing ? api<MealDto>("PUT", `/meals/${editing.id}`, body) : api<MealDto>("POST", "/meals", body));
      setEditing(null);
      setDate(mealDate);
      notifyChanged();
      go("home");
    });

  const saveFavorite = () =>
    run(async () => {
      if (!complete) throw new Error("กรอกส่วนประกอบให้ครบก่อนเก็บเป็นเมนูโปรด");
      const parsed = favoriteSchema.safeParse({ name, mealType, ingredients: ingredients() });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      await api("POST", "/favorites", parsed.data);
      notifyChanged();
      setInfo(`เก็บ "${name}" เป็นเมนูโปรดแล้ว`);
    });

  const removeFavorite = async (f: FavoriteDto) => {
    if (!window.confirm(`ลบเมนูโปรด "${f.name}" ใช่ไหม`)) return;
    await api("DELETE", `/favorites/${f.id}`).catch(() => {});
    notifyChanged();
  };

  const preview = photo ? `data:image/jpeg;base64,${photo}` : imageId ? `/api/images/${imageId}` : null;

  return (
    <>
      <section className="card">
        <div className="row-between">
          <h2>{editing ? "แก้ไขมื้ออาหาร" : "บันทึกมื้ออาหาร"}</h2>
          {editing && (
            <button className="link" onClick={() => setEditing(null)}>
              ยกเลิกการแก้ไข
            </button>
          )}
        </div>

        <div className="photo">
          {preview && <img src={preview} alt="รูปอาหาร" />}
          <div className="photo-actions">
            <label className="button">
              {preview ? "เปลี่ยนรูป" : "ถ่ายหรือเลือกรูป"}
              <input type="file" accept="image/*" hidden onChange={pickPhoto} />
            </label>
            {preview && (
              <button type="button" className="link" onClick={() => (setPhoto(null), setImageId(null))}>
                เอารูปออก
              </button>
            )}
            {photo && me.aiEnabled && (
              <button type="button" className="primary" disabled={busy} onClick={analyze}>
                {busy ? "กำลังวิเคราะห์…" : "วิเคราะห์ด้วย AI"}
              </button>
            )}
          </div>
          {photo && !me.aiEnabled && <p className="hint">ระบบยังไม่ได้ตั้งค่า AI จึงวิเคราะห์รูปไม่ได้ กรอกส่วนประกอบเองได้ตามปกติ</p>}
          {photo && me.aiEnabled && <p className="hint">ถ้า AI เดาชื่อเมนูผิด แก้ชื่อด้านล่างแล้วกดวิเคราะห์อีกครั้งได้</p>}
        </div>

        <Field label="ชื่อมื้อ">
          <input value={name} maxLength={80} placeholder="เช่น ข้าวมันไก่" onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="cols">
          <Field label="มื้อ">
            <select value={mealType} onChange={(e) => setMealType(e.target.value as MealType)}>
              {Object.entries(MEAL_TYPES).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="วันที่">
            <input type="date" value={mealDate} max={localToday()} onChange={(e) => e.target.value && setMealDate(e.target.value)} />
          </Field>
        </div>

        <h3>ส่วนประกอบ</h3>
        {items.length === 0 && <p className="muted">ยังไม่มีส่วนประกอบ ค้นหาด้านล่างเพื่อเพิ่ม</p>}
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

        <Field label="เพิ่มส่วนประกอบ">
          <input value={query} maxLength={80} placeholder="พิมพ์ชื่ออาหาร เช่น ข้าวสวย" onChange={(e) => setQuery(e.target.value)} />
        </Field>
        {query.trim() && (
          <ul className="list compact">
            {foods.map((f) => (
              <li key={f.id}>
                <div className="grow">
                  <strong>{f.name}</strong>
                  <span className="muted">{fmt(f.per100g.kcal)} kcal ต่อ 100 g</span>
                </div>
                <button
                  className="button small"
                  onClick={() => add({ name: f.name, amountG: 100, refAmountG: 100, ref: f.per100g, source: "food-catalog", foodId: f.id })}
                >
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
              <button
                className="button small"
                onClick={() =>
                  add({
                    name: query.trim(),
                    amountG: 100,
                    refAmountG: 100,
                    ref: { kcal: null, carbG: null, sugarG: null, proteinG: null, fatG: null },
                    source: "manual",
                    foodId: null,
                  })
                }
              >
                กรอกเอง
              </button>
            </li>
          </ul>
        )}

        {items.length > 0 && (
          <p className="totals">
            รวม <strong>{fmt(totals.kcal)} kcal</strong> · คาร์บ {fmt(totals.carbG, 1)} · น้ำตาล {fmt(totals.sugarG, 1)} · โปรตีน {fmt(totals.proteinG, 1)} · ไขมัน{" "}
            {fmt(totals.fatG, 1)} g{!complete && <em> (ข้อมูลยังไม่ครบ)</em>}
          </p>
        )}
        <Notice kind="info">{info}</Notice>
        <Notice>{error}</Notice>
        <div className="actions">
          <button className="primary" disabled={busy || items.length === 0} onClick={save}>
            {editing ? "บันทึกการแก้ไข" : "บันทึกมื้อนี้"}
          </button>
          <button className="button" disabled={busy || items.length === 0} onClick={saveFavorite}>
            เก็บเป็นเมนูโปรด
          </button>
        </div>
      </section>

      {!!favorites.data?.favorites.length && (
        <section className="card">
          <h2>เมนูโปรด</h2>
          <ul className="list">
            {favorites.data.favorites.map((f) => (
              <li key={f.id}>
                <div className="grow">
                  <strong>{f.name}</strong>
                  <span className="muted">
                    {MEAL_TYPES[f.mealType]} · {f.ingredients.length} ส่วนประกอบ
                  </span>
                </div>
                <button className="button small" onClick={() => load({ ...f, ingredients: f.ingredients.map((i) => ({ ...i, foodId: i.foodId ?? null })) })}>
                  ใช้
                </button>
                <button className="link danger" onClick={() => removeFavorite(f)}>
                  ลบ
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <History onUse={load} />
    </>
  );
}

function History({ onUse }: { onUse: (m: MealDto) => void }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const q = useDebounced(query.trim());
  useEffect(() => setPage(1), [q]);
  const { data } = useData(
    () => api<{ meals: MealDto[]; hasMore: boolean }>("GET", `/meals/history?q=${encodeURIComponent(q)}&page=${page}&size=10`),
    [q, page],
  );
  return (
    <section className="card">
      <h2>ประวัติอาหาร</h2>
      <input value={query} placeholder="ค้นหาจากชื่อมื้อ" aria-label="ค้นหาประวัติอาหาร" onChange={(e) => setQuery(e.target.value)} />
      {data?.meals.length === 0 && <p className="muted">ไม่พบรายการ</p>}
      <ul className="list">
        {data?.meals.map((m) => (
          <li key={m.id}>
            <div className="grow">
              <strong>{m.name}</strong>
              <span className="muted">
                {m.date} · {fmt(m.totals.kcal)} kcal
              </span>
            </div>
            <button className="button small" onClick={() => (onUse(m), window.scrollTo({ top: 0, behavior: "smooth" }))}>
              ใช้อีกครั้ง
            </button>
          </li>
        ))}
      </ul>
      {(page > 1 || data?.hasMore) && (
        <div className="actions">
          <button className="button small" disabled={page === 1} onClick={() => setPage(page - 1)}>
            ก่อนหน้า
          </button>
          <button className="button small" disabled={!data?.hasMore} onClick={() => setPage(page + 1)}>
            ถัดไป
          </button>
        </div>
      )}
    </section>
  );
}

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
