import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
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
  userFoodSchema,
  type AiQuotaDto,
  type AnalyzeResult,
  type DraftIngredient,
  type EstimateResult,
  type FoodDto,
  type FrequentMeal,
  type MealDto,
  type ServingInfo,
  type UserFoodDto,
} from "../../shared/schemas";
import { api, fmt, notifyChanged, useData } from "../api";
import { useApp, type AddIntent } from "../App";
import { BarcodeScanner } from "../BarcodeScanner";
import { compressImage } from "../image";
import { confirmAction, Field, Icon, MealIcon, Notice, Num, useAction } from "../ui";

/** ร่างส่วนประกอบในฟอร์ม: amount ว่างได้ระหว่างพิมพ์ และจำหน่วยบริโภคของอาหารจากฐานข้อมูลไว้แปลงเป็นกรัม */
type Draft = Omit<DraftIngredient, "amount"> & { amount: number | null; key: number; byServing: boolean };

type MealIntent = { id: number; intent: Exclude<AddIntent, { kind: "exercise" }> };

const preferServing = (amount: number, serving: ServingInfo | null) => {
  if (!serving || serving.grams <= 0) return false;
  const ratio = amount / serving.grams;
  return Math.abs(ratio - Math.round(ratio * 4) / 4) < 0.001;
};

let nextKey = 1;
let nextSeq = 1;
const draft = (i: DraftIngredient): Draft => ({
  ...i,
  key: nextKey++,
  byServing: preferServing(i.amount, i.serving),
});
const MACROS = ["carbG", "sugarG", "proteinG", "fatG"] as const;
const DURATION_PRESETS = [15, 30, 45, 60] as const;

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

const hashLogTab = (): "meal" | "exercise" =>
  new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("tab") === "exercise" ? "exercise" : "meal";

/** วันที่ในฟอร์ม: ตามวันที่ของแอปเมื่อข้ามเที่ยงคืน เว้นแต่ผู้ใช้เลือกวันอื่นไว้ หรือกำลังแก้มื้อเดิม (fixed) */
function useDay(date: string, fixed?: string) {
  const [day, setDay] = useState(fixed ?? date);
  const prev = useRef(date);
  useEffect(() => {
    const before = prev.current;
    prev.current = date;
    if (!fixed) setDay((d) => (d === before ? date : d));
  }, [date, fixed]);
  return [day, setDay] as const;
}

export function Log() {
  const { date, editing, setEditing, intent, setIntent } = useApp();
  const [tab, setTab] = useState<"meal" | "exercise">(() => (editing ? "meal" : hashLogTab()));
  const [mealDate, setMealDate] = useDay(date, editing?.date);
  const [mealIntent, setMealIntent] = useState<MealIntent | null>(null);

  const mountedRef = useRef(false);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const builderDirtyRef = useRef(false);
  const handledIntentRef = useRef<AddIntent | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!editing) return;
    setTab("meal");
    setMealDate(editing.date);
  }, [editing]);

  useEffect(() => {
    const onHash = () => setTab(editingRef.current ? "meal" : hashLogTab());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // รับ intent จากปุ่มบวกและล้างค่าทิ้งครั้งเดียว (กัน StrictMode รันซ้ำด้วย ref)
  useEffect(() => {
    if (!intent || handledIntentRef.current === intent) return;
    handledIntentRef.current = intent;
    const current = intent;
    setIntent(null);

    const apply = () => {
      if (editingRef.current) setEditing(null);
      if (window.location.hash.includes("?")) window.history.replaceState(null, "", "#/log");
      if (current.kind === "exercise") {
        builderDirtyRef.current = false;
        setMealIntent(null);
        setTab("exercise");
        window.scrollTo({ top: 0 });
      } else {
        setTab("meal");
        setMealIntent({ id: nextSeq++, intent: current });
      }
    };

    if (builderDirtyRef.current) {
      void confirmAction("ทิ้งรายการที่ยังไม่บันทึกใช่ไหม", { action: "ทิ้ง" }).then((ok) => {
        if (ok && mountedRef.current) apply();
      });
    } else {
      apply();
    }
  }, [intent, setIntent, setEditing]);

  const selectTab = (next: "meal" | "exercise") => {
    if (next === "exercise") {
      builderDirtyRef.current = false;
      setMealIntent(null);
    }
    setTab(next);
    if (window.location.hash.includes("?")) window.history.replaceState(null, "", "#/log");
  };

  const onBuilderDirty = useCallback((dirty: boolean) => {
    builderDirtyRef.current = dirty;
  }, []);

  const clearMealIntent = useCallback(() => {
    setMealIntent(null);
  }, []);

  return (
    <>
      <header className="page-head">
        <h1>{editing ? "แก้ไขมื้อ" : "บันทึก"}</h1>
        {tab === "meal" && (
          <label className="date-pill">
            <Icon name="calendar" size={18} />
            <span>{relativeThaiDate(mealDate)}</span>
            <input
              type="date"
              aria-label="บันทึกของวันที่"
              value={mealDate}
              max={localToday()}
              onChange={(e) => e.target.value && setMealDate(e.target.value)}
            />
          </label>
        )}
      </header>

      <div className="segmented log-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "meal"} onClick={() => selectTab("meal")}>
          อาหาร
        </button>
        <button type="button" role="tab" aria-selected={tab === "exercise"} onClick={() => selectTab("exercise")}>
          ออกกำลังกาย
        </button>
      </div>

      {tab === "meal" ? (
        <MealTab
          mealDate={mealDate}
          mealIntent={mealIntent}
          onIntentHandled={clearMealIntent}
          onBuilderDirty={onBuilderDirty}
        />
      ) : (
        <ExerciseForm />
      )}
    </>
  );
}

// ---------- อาหาร ----------

function MealTab({
  mealDate,
  mealIntent,
  onIntentHandled,
  onBuilderDirty,
}: {
  mealDate: string;
  mealIntent: MealIntent | null;
  onIntentHandled: () => void;
  onBuilderDirty: (dirty: boolean) => void;
}) {
  const { me, editing, setEditing } = useApp();
  const [mealType, setMealType] = useState<MealType>(editing?.mealType ?? defaultMealType());
  const [detailed, setDetailed] = useState(editing != null);
  // มื้อที่โหลดเข้าฟอร์มละเอียด: มื้อที่กำลังแก้ไข หรือมื้อเก่าที่เลือก "ปรับก่อนบันทึก"
  const [template, setTemplate] = useState<MealDto | null>(editing);
  // รูปที่เพิ่งสแกนหรือเลือก: เปิดฟอร์มละเอียดและวิเคราะห์ทันทีเมื่อเปิด AI (id ทำให้เปิดฟอร์มใหม่เสมอ)
  const [scan, setScan] = useState<{ id: number; photo: string } | null>(null);
  const [initialItem, setInitialItem] = useState<{ id: number; item: DraftIngredient; info?: string } | null>(null);
  const [freshId, setFreshId] = useState(0);
  const [focusSearchKey, setFocusSearchKey] = useState(0);
  const [focusQuickKey, setFocusQuickKey] = useState(0);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [quota, setQuota] = useState<AiQuotaDto | null>(null);
  const photoAct = useAction();
  const handledMealIntentRef = useRef(0);
  const myFoods = useData(() => api<{ foods: UserFoodDto[] }>("GET", "/my-foods"), []);

  useEffect(() => {
    if (!me.aiEnabled) return;
    let live = true;
    api<AiQuotaDto>("GET", "/ai/quota").then((q) => live && setQuota(q), () => {});
    return () => {
      live = false;
    };
  }, [me.aiEnabled]);

  const onQuotaRemaining = (remaining: number) =>
    setQuota((q) => (q ? { ...q, remaining, used: Math.max(0, q.limit - remaining) } : q));

  useEffect(() => {
    if (!editing) return;
    setTemplate(editing);
    setScan(null);
    setInitialItem(null);
    setFocusSearchKey(0);
    setMealType(editing.mealType);
    setDetailed(true);
  }, [editing]);

  const leaveBuilder = useCallback(() => {
    setEditing(null);
    setTemplate(null);
    setScan(null);
    setInitialItem(null);
    setFocusSearchKey(0);
    setDetailed(false);
    onBuilderDirty(false);
  }, [setEditing, onBuilderDirty]);

  const startScan = useCallback((photo: string) => {
    setTemplate(null);
    setInitialItem(null);
    setFocusSearchKey(0);
    setScan({ id: nextSeq++, photo });
    setDetailed(true);
    window.scrollTo({ top: 0 });
  }, []);

  const openSearchBuilder = useCallback(() => {
    setTemplate(null);
    setScan(null);
    setInitialItem(null);
    setFreshId((n) => n + 1);
    setFocusSearchKey((n) => n + 1);
    setDetailed(true);
  }, []);

  // จัดการ intent ฝั่งอาหาร (กัน StrictMode รันซ้ำด้วย id)
  useEffect(() => {
    if (!mealIntent || handledMealIntentRef.current === mealIntent.id) return;
    handledMealIntentRef.current = mealIntent.id;
    const { intent } = mealIntent;
    onIntentHandled();
    if (intent.mealType) setMealType(intent.mealType);

    if (intent.kind === "photo") {
      startScan(intent.photo);
    } else if (intent.kind === "search") {
      openSearchBuilder();
    } else if (intent.kind === "barcode") {
      setTemplate(null);
      setScan(null);
      setInitialItem(null);
      setDetailed(false);
      onBuilderDirty(false);
      setBarcodeOpen(true);
    } else if (intent.kind === "quick") {
      leaveBuilder();
      setFocusQuickKey((n) => n + 1);
    }
  }, [mealIntent, onIntentHandled, startScan, openSearchBuilder, leaveBuilder, onBuilderDirty]);

  const quotaExhausted = me.aiEnabled && quota != null && quota.remaining === 0;
  const photoDisabled = photoAct.busy || quotaExhausted;

  const pickShortcutPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file && !quotaExhausted) photoAct.run(async () => startScan(await compressImage(file)));
  };

  return (
    <>
      <div className="meal-picker" role="radiogroup" aria-label="มื้อ">
        {(Object.keys(MEAL_TYPES) as MealType[]).map((k) => (
          <button
            key={k}
            type="button"
            className="meal-opt"
            role="radio"
            aria-checked={mealType === k}
            onClick={() => setMealType(k)}
          >
            <MealIcon type={k} />
            <span>{MEAL_TYPES[k]}</span>
          </button>
        ))}
      </div>

      {detailed ? (
        <Builder
          key={`${editing?.id ?? "new"}:${template?.id ?? ""}:${scan?.id ?? ""}:${initialItem?.id ?? ""}:${freshId}`}
          mealType={mealType}
          mealDate={mealDate}
          template={template}
          editing={editing}
          initialPhoto={scan?.photo ?? null}
          initialItem={initialItem?.item ?? null}
          initialInfo={initialItem?.info}
          focusSearchKey={focusSearchKey}
          myFoods={myFoods.data?.foods ?? []}
          quota={quota}
          onQuotaRemaining={onQuotaRemaining}
          onDirtyChange={onBuilderDirty}
          onClose={leaveBuilder}
        />
      ) : (
        <>
          <div className="shortcuts-wrap">
            <div className="shortcuts">
              <button type="button" className="shortcut breakfast" onClick={openSearchBuilder}>
                <Icon name="search" size={28} />
                <span>ค้นหาอาหาร</span>
              </button>
              <button type="button" className="shortcut dinner" onClick={() => setBarcodeOpen(true)}>
                <Icon name="barcode" size={28} />
                <span>สแกนบาร์โค้ด</span>
              </button>
              <label className={`button shortcut lunch${photoDisabled ? " disabled" : ""}`}>
                <Icon name="camera" size={28} />
                <span>{photoAct.busy ? "กำลังเตรียมรูป…" : me.aiEnabled ? "สแกนจากรูป" : "เพิ่มรูป"}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="visually-hidden"
                  disabled={photoDisabled}
                  onChange={pickShortcutPhoto}
                />
              </label>
            </div>
            {me.aiEnabled &&
              (quotaExhausted ? (
                <Notice kind="info">
                  ใช้โควตา AI ครบ {quota!.limit} ครั้งของวันนี้แล้ว กรอกข้อมูลเองหรือเลือกจากฐานข้อมูลได้ตามปกติ
                </Notice>
              ) : (
                quota != null && (
                  <p className="hint ai-quota-hint">
                    โควตา AI วันนี้เหลือ {quota.remaining} จาก {quota.limit} ครั้ง
                  </p>
                )
              ))}
            <Notice>{photoAct.error}</Notice>
          </div>

          <QuickAdd mealType={mealType} mealDate={mealDate} focusKey={focusQuickKey} />
          <Frequent
            mealType={mealType}
            mealDate={mealDate}
            onAdjust={(m) => {
              setScan(null);
              setInitialItem(null);
              setFocusSearchKey(0);
              setTemplate(m);
              setDetailed(true);
              window.scrollTo({ top: 0 });
            }}
          />
          <MyFoods
            mealType={mealType}
            mealDate={mealDate}
            foods={myFoods.data?.foods ?? []}
            onAdjust={(item) => {
              setTemplate(null);
              setScan(null);
              setFocusSearchKey(0);
              setInitialItem({ id: nextSeq++, item });
              setDetailed(true);
              window.scrollTo({ top: 0 });
            }}
          />
        </>
      )}

      <BarcodeScanner
        open={barcodeOpen}
        onClose={() => setBarcodeOpen(false)}
        onResult={(item, info) => {
          setBarcodeOpen(false);
          setTemplate(null);
          setScan(null);
          setFocusSearchKey(0);
          setInitialItem({ id: nextSeq++, item, info });
          setDetailed(true);
          window.scrollTo({ top: 0 });
        }}
      />
    </>
  );
}

const savedText = (name: string, kcal: number, date: string) =>
  `บันทึก "${name}" ${fmt(kcal)} kcal ของ${relativeThaiDate(date)}แล้ว`;

/** บันทึกด่วน: รู้แค่ชื่อกับพลังงานก็บันทึกได้ สารอาหารอื่นเก็บเป็นไม่ทราบ */
function QuickAdd({ mealType, mealDate, focusKey }: { mealType: MealType; mealDate: string; focusKey: number }) {
  const [name, setName] = useState("");
  const [kcal, setKcal] = useState<number | null>(null);
  const [done, setDone] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const { busy, error, run } = useAction();

  useEffect(() => {
    if (focusKey > 0) nameRef.current?.focus();
  }, [focusKey]);

  const save = () => {
    // Enter ไม่ผ่านปุ่มที่ปิดไว้ จึงต้องกันบันทึกซ้ำเอง
    if (busy) return;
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
    <section className="card log-card">
      <h2>บันทึกด่วน</h2>
      <div className="quick">
        <input
          ref={nameRef}
          className="grow"
          aria-label="ชื่ออาหาร"
          placeholder="กินอะไร เช่น ข้าวมันไก่"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
        />
        <Num aria-label="พลังงาน (kcal)" placeholder="kcal" value={kcal} onChange={setKcal} onKeyDown={(e) => e.key === "Enter" && save()} />
        <button type="button" className="primary" disabled={busy} onClick={save}>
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
  m.ingredients.map(({ nutrients: _n, serving: _s, packageG: _p, isLiquid: _l, ...rest }) => rest);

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

const userFoodToDraft = (f: UserFoodDto): DraftIngredient => ({
  name: f.name,
  amount: f.refAmount,
  refAmount: f.refAmount,
  unit: f.unit,
  ref: f.ref,
  source: "manual",
  foodId: null,
  serving: null,
});

const EMPTY_REF = {
  kcal: null as number | null,
  carbG: null as number | null,
  sugarG: null as number | null,
  proteinG: null as number | null,
  fatG: null as number | null,
};

/** อาหารของฉัน: บันทึกเมนูหรือวัตถุดิบประจำไว้กดเพิ่มได้ทันที */
function MyFoods({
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
      await api("POST", "/meals", { name: f.name, mealType, date: mealDate, imageId: null, ingredients: [ing] });
      notifyChanged();
      setDone(savedText(f.name, f.ref.kcal, mealDate));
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

function IngredientRow({
  item,
  onChange,
  onRemove,
  onSaveMyFood,
  savedMyFood,
}: {
  item: Draft;
  onChange: (d: Draft) => void;
  onRemove: () => void;
  onSaveMyFood?: () => void;
  savedMyFood?: boolean;
}) {
  const fromCatalog = item.source === "food-catalog";
  const fromBarcode = item.source === "barcode";
  const fromFixed = fromCatalog || fromBarcode;
  const liquid = fromBarcode && Boolean(item.isLiquid);
  const unitShort = liquid ? "ml" : "g";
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
          placeholder="ชื่อส่วนประกอบ"
          value={item.name}
          readOnly={fromCatalog}
          maxLength={80}
          onChange={(e) => onChange({ ...item, name: e.target.value })}
        />
        <button type="button" className="icon ing-del" aria-label={`ลบ ${item.name}`} onClick={onRemove}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="ing-amount">
        <Num aria-label="ปริมาณ" className="amount" value={shown} onChange={setShown} />
        {fromFixed && item.serving ? (
          <select aria-label="หน่วย" value={item.byServing ? "serving" : "g"} onChange={(e) => onChange({ ...item, byServing: e.target.value === "serving" })}>
            <option value="serving">{item.serving.label}</option>
            <option value="g">{liquid ? "ml" : "กรัม"}</option>
          </select>
        ) : fromFixed ? (
          <span className="muted">{liquid ? "ml" : "กรัม"}</span>
        ) : (
          <select aria-label="หน่วย" value={item.unit} onChange={(e) => setUnit(e.target.value as Unit)}>
            <option value="g">กรัม</option>
            <option value="serving">หน่วย (จาน ชิ้น ซอง)</option>
          </select>
        )}
        <strong className="ing-kcal">{kcal == null ? "— kcal" : `${fmt(kcal)} kcal`}</strong>
      </div>
      {fromBarcode && (item.serving || item.packageG != null) && (
        <div className="ing-shortcuts">
          {item.serving && (
            <button
              type="button"
              className="button small"
              onClick={() => onChange({ ...item, amount: item.serving!.grams, byServing: true })}
            >
              1 หน่วยบริโภค ({fmt(item.serving.grams)} {unitShort})
            </button>
          )}
          {item.packageG != null && (
            <button
              type="button"
              className="button small"
              onClick={() => onChange({ ...item, amount: item.packageG!, byServing: false })}
            >
              ทั้งห่อ ({fmt(item.packageG)} {unitShort})
            </button>
          )}
        </div>
      )}
      {fromFixed ? (
        <p className="hint">
          <span className="tag">{SOURCE_LABELS[item.source]}</span>{" "}
          {perServing ? `1 ${perServing.label} ประมาณ ${fmt(perServing.grams)} ${unitShort} · ` : ""}
          {fmt(item.ref.kcal!)} kcal ต่อ 100 {unitShort}
          {liquid && " · คิด 1 ml = 1 g"}
          {fromBarcode && (
            <>
              {" · "}
              <a href="https://world.openfoodfacts.org" target="_blank" rel="noopener noreferrer">
                ข้อมูลจาก Open Food Facts
              </a>{" "}
              (กรุณาเทียบกับฉลาก)
            </>
          )}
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
          {onSaveMyFood && item.name.trim() && item.ref.kcal != null && item.ref.kcal > 0 && (
            <div className="ing-foot">
              {savedMyFood ? (
                <span className="hint">บันทึกในอาหารของฉันแล้ว</span>
              ) : (
                <button type="button" className="link" onClick={onSaveMyFood}>
                  บันทึกเป็นอาหารของฉัน
                </button>
              )}
            </div>
          )}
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
  /** รูปจากปุ่มสแกนหรือปุ่มเพิ่มรูป: วิเคราะห์ทันทีเมื่อเปิด AI */
  initialPhoto: string | null;
  initialItem: DraftIngredient | null;
  initialInfo?: string;
  focusSearchKey: number;
  myFoods: UserFoodDto[];
  quota: AiQuotaDto | null;
  onQuotaRemaining: (remaining: number) => void;
  onDirtyChange: (dirty: boolean) => void;
  onClose: () => void;
}

/** ฟอร์มละเอียด: ประกอบมื้อจากส่วนประกอบทีละอย่าง ใช้ตอนแก้ไขมื้อ ปรับมื้อเก่า หรือวิเคราะห์จากรูป */
function Builder({
  mealType,
  mealDate,
  template,
  editing,
  initialPhoto,
  initialItem,
  initialInfo,
  focusSearchKey,
  myFoods,
  quota,
  onQuotaRemaining,
  onDirtyChange,
  onClose,
}: BuilderProps) {
  const { me, setDate, go } = useApp();
  const [name, setName] = useState(template?.name ?? initialItem?.name ?? "");
  const [items, setItems] = useState<Draft[]>(() =>
    template ? template.ingredients.map(({ nutrients: _n, ...rest }) => draft(rest)) : initialItem ? [draft(initialItem)] : [],
  );
  const [savedKeys, setSavedKeys] = useState<number[]>([]);
  const [imageId, setImageId] = useState<string | null>(editing?.imageId ?? null);
  const [scanId, setScanId] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(initialPhoto);
  const [analyzing, setAnalyzing] = useState(false);
  const [query, setQuery] = useState("");
  const [foods, setFoods] = useState<FoodDto[]>([]);
  const [info, setInfo] = useState(initialInfo ?? "");
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { busy, error, setError, run } = useAction();
  const q = useDebounced(query.trim());

  const dirty = items.length > 0 || photo != null || imageId != null;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  useEffect(() => {
    if (focusSearchKey > 0) searchRef.current?.focus();
  }, [focusSearchKey]);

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
    setError("");
  };
  const addFood = (f: FoodDto) =>
    add(
      draft({
        name: f.name,
        amount: f.serving?.grams ?? 100,
        refAmount: 100,
        unit: "g",
        ref: f.per100g,
        source: "food-catalog",
        foodId: f.id,
        serving: f.serving,
      }),
    );
  const addUserFood = (f: UserFoodDto) => add(draft(userFoodToDraft(f)));
  const saveMyFood = (item: Draft) =>
    run(async () => {
      const parsed = userFoodSchema.safeParse({ name: item.name, unit: item.unit, refAmount: item.refAmount, ref: item.ref });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      await api<UserFoodDto>("POST", "/my-foods", parsed.data);
      setSavedKeys((keys) => (keys.includes(item.key) ? keys : [...keys, item.key]));
      notifyChanged();
    });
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
        serving: null,
      }),
    );

  const ready = items.length > 0 && items.every((i) => i.amount != null && i.amount > 0 && i.ref.kcal != null);
  const quotaExhausted = quota != null && quota.remaining === 0;
  const totals = sumNutrients(items.map((i) => scaleNutrients(i.ref, i.refAmount, i.amount ?? 0)));

  const doAnalyze = async (img: string, dishName?: string) => {
    setInfo("");
    setAnalyzing(true);
    try {
      const r = await api<AnalyzeResult>("POST", "/ai/analyze", { imageBase64: img, dishName });
      onQuotaRemaining(r.quotaRemaining);
      setScanId(r.scanId);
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
      setScanId(null);
      // ยังไม่มีส่วนประกอบ: วิเคราะห์ให้เลย ถ้ามีแล้วให้ผู้ใช้กดเองเพื่อไม่ทับสิ่งที่แก้ไว้
      if (me.aiEnabled && !quotaExhausted && items.length === 0) await doAnalyze(img);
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
    run(async () => {
      const r = await api<EstimateResult>("POST", "/ai/estimate", { name: query.trim() });
      if (r.quotaRemaining != null) onQuotaRemaining(r.quotaRemaining);
      add(draft(r.ingredient));
    });

  const save = () => {
    // มีแค่รูปหรือชื่อมื้อ: บอกสิ่งที่ขาดแล้วพาไปที่ช่องค้นหา
    if (items.length === 0) {
      setError("ยังบันทึกไม่ได้ ค้นหาแล้วเพิ่มอาหารอย่างน้อย 1 อย่างก่อน");
      searchRef.current?.focus({ preventScroll: true });
      // รอให้ข้อความเตือนแสดงก่อน ไม่งั้นแถบบันทึกสูงขึ้นมาบังช่องค้นหา
      requestAnimationFrame(() => searchRef.current?.closest(".field")?.scrollIntoView({ block: "start" }));
      return;
    }
    return run(async () => {
      if (!ready) throw new Error("กรอกปริมาณและพลังงานของทุกส่วนประกอบก่อนบันทึก");
      const ingredients = items.map(({ key: _k, serving: _s, byServing: _b, packageG: _p, isLiquid: _l, ...rest }) => rest);
      const parsed = mealSchema.safeParse({ name: name.trim() || items[0].name, mealType, date: mealDate, imageId, ingredients, scanId });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      const body = { ...parsed.data };
      if (photo) body.imageId = (await api<{ imageId: string }>("POST", "/images", { imageBase64: photo })).imageId;
      await (editing ? api("PUT", `/meals/${editing.id}`, body) : api("POST", "/meals", body));
      notifyChanged();
      setDate(mealDate);
      onClose();
      go("home");
    });
  };

  const preview = photo ? `data:image/jpeg;base64,${photo}` : imageId ? `/api/images/${imageId}` : null;

  return (
    <div className="builder">
      <section className="card builder-card">
        <div className="row-between">
          <h2>{editing ? "แก้ไขมื้ออาหาร" : initialPhoto && me.aiEnabled ? "สแกนอาหาร" : "ใส่ส่วนประกอบ"}</h2>
          <button type="button" className="link" onClick={onClose}>
            {editing ? "ยกเลิกการแก้ไข" : "กลับไปบันทึกด่วน"}
          </button>
        </div>

        <div className="photo">
          {preview && <img src={preview} alt="รูปอาหาร" />}
          <div className="photo-actions">
            <label className="button">
              <Icon name="camera" size={18} />
              {preview ? "เปลี่ยนรูป" : me.aiEnabled ? "ถ่ายหรือเลือกรูปให้ AI วิเคราะห์" : "เพิ่มรูปอาหาร"}
              <input type="file" accept="image/*" className="visually-hidden" onChange={pickPhoto} />
            </label>
            {preview && (
              <button type="button" className="link" onClick={() => (setPhoto(null), setImageId(null), setScanId(null))}>
                เอารูปออก
              </button>
            )}
            {photo && me.aiEnabled && (
              <button type="button" className="primary" disabled={busy || quotaExhausted} onClick={analyze}>
                {analyzing ? "กำลังวิเคราะห์…" : items.length ? "วิเคราะห์อีกครั้ง" : "วิเคราะห์ด้วย AI"}
              </button>
            )}
          </div>
          {me.aiEnabled &&
            quota != null &&
            (quotaExhausted ? (
              <Notice kind="info">ใช้โควตา AI ครบ {quota.limit} ครั้งของวันนี้แล้ว</Notice>
            ) : (
              <p className="hint">โควตา AI วันนี้เหลือ {quota.remaining} จาก {quota.limit} ครั้ง</p>
            ))}
          {me.aiEnabled && analyzing && <Notice kind="info">กำลังวิเคราะห์รูป… ปกติใช้เวลา 10–20 วินาที</Notice>}
          {me.aiEnabled && photo && !analyzing && items.length > 0 && (
            <p className="hint">ถ้า AI เดาชื่อเมนูผิด แก้ชื่อด้านล่างแล้วกดวิเคราะห์อีกครั้งได้</p>
          )}
          {photo && !analyzing && error && <p className="hint">กรอกส่วนประกอบเองด้านล่างได้ รูปยังอยู่และจะถูกบันทึกไปกับมื้อ</p>}
        </div>

        <Field label="ชื่อมื้อ">
          <input value={name} maxLength={80} placeholder="เช่น ข้าวมันไก่ (เว้นว่างได้)" onChange={(e) => setName(e.target.value)} />
        </Field>

        {items.length > 0 && (
          <ul className="ings">
            {items.map((item) => (
              <IngredientRow
                key={item.key}
                item={item}
                savedMyFood={savedKeys.includes(item.key)}
                onSaveMyFood={() => saveMyFood(item)}
                onChange={(d) => {
                  setSavedKeys((keys) => keys.filter((k) => k !== d.key));
                  setItems((list) => list.map((x) => (x.key === d.key ? d : x)));
                }}
                onRemove={() => setItems((list) => list.filter((x) => x.key !== item.key))}
              />
            ))}
          </ul>
        )}

        <div className="field">
          <span>{items.length ? "เพิ่มส่วนประกอบอีก" : "ค้นหาอาหารเพื่อเพิ่มส่วนประกอบ"}</span>
          <div className="barcode-search-row">
            <div className="search-box grow">
              <span className="search-ico" aria-hidden="true">
                <Icon name="search" size={18} />
              </span>
              <input
                ref={searchRef}
                aria-label={items.length ? "เพิ่มส่วนประกอบอีก" : "ค้นหาอาหารเพื่อเพิ่มส่วนประกอบ"}
                value={query}
                maxLength={80}
                placeholder="พิมพ์ชื่ออาหาร เช่น ข้าวสวย ไข่ต้ม"
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="icon barcode-btn"
              aria-label="สแกนบาร์โค้ด"
              onClick={() => setBarcodeOpen(true)}
            >
              <Icon name="barcode" size={22} />
            </button>
          </div>
        </div>

        <BarcodeScanner
          open={barcodeOpen}
          onClose={() => setBarcodeOpen(false)}
          onResult={(item, msg) => {
            setBarcodeOpen(false);
            add(draft(item));
            setInfo(msg ?? "");
          }}
        />

        {query.trim() && (() => {
          const needle = query.trim().toLowerCase();
          const myMatches = myFoods.filter((f) => f.name.toLowerCase().includes(needle));
          return (
            <ul className="list">
              {myMatches.map((f) => (
                <li key={`my-${f.id}`}>
                  <div className="grow">
                    <strong>{f.name}</strong>
                    <span className="muted item-meta">
                      <span className="tag">ของฉัน</span>{" "}
                      <span className="item-kcal">{fmt(f.ref.kcal)} kcal</span>{" "}
                      {f.unit === "g" ? `ต่อ ${f.refAmount} g` : "ต่อ 1 หน่วย"}
                    </span>
                  </div>
                  <button type="button" className="icon soft" aria-label={`เพิ่ม ${f.name}`} onClick={() => addUserFood(f)}>
                    <Icon name="plus" size={20} />
                  </button>
                </li>
              ))}
              {foods.map((f) => (
                <li key={f.id}>
                  <div className="grow">
                    <strong>{f.name}</strong>
                    <span className="muted item-meta">
                      {f.serving
                        ? `1 ${f.serving.label} ประมาณ ${fmt((f.per100g.kcal * f.serving.grams) / 100)} kcal`
                        : `${fmt(f.per100g.kcal)} kcal ต่อ 100 g`}
                    </span>
                  </div>
                  <button type="button" className="icon soft" aria-label={`เพิ่ม ${f.name}`} onClick={() => addFood(f)}>
                    <Icon name="plus" size={20} />
                  </button>
                </li>
              ))}
              <li>
                <span className="grow muted">{myMatches.length || foods.length ? "ไม่ใช่รายการข้างบน?" : "ไม่พบในฐานข้อมูลอาหาร"}</span>
                {me.aiEnabled && (
                  <button type="button" className="button small" disabled={busy || quotaExhausted} onClick={askAi}>
                    ถาม AI
                  </button>
                )}
                <button type="button" className="button small" onClick={addManual}>
                  กรอกเอง
                </button>
              </li>
            </ul>
          );
        })()}

        <Notice kind="info">{info}</Notice>
      </section>

      <div className="builder-bar">
        <Notice>{error}</Notice>
        {items.length === 0 ? (
          !error && <span className="muted builder-hint">เพิ่มอาหารอย่างน้อย 1 อย่างเพื่อบันทึกมื้อนี้</span>
        ) : (
          <div className="builder-totals">
            <div className="builder-kcal">
              <span className="muted">รวม</span>
              <strong>{fmt(totals.kcal)} kcal</strong>
            </div>
            {!totals.partial && (
              <span className="builder-macros">
                คาร์บ {fmt(totals.carbG, 1)} · น้ำตาล {fmt(totals.sugarG, 1)} · โปรตีน {fmt(totals.proteinG, 1)} · ไขมัน{" "}
                {fmt(totals.fatG, 1)} g
              </span>
            )}
          </div>
        )}
        <button type="button" className="primary builder-save" disabled={busy} onClick={save}>
          {editing ? "บันทึกการแก้ไข" : "บันทึกมื้อนี้"}
        </button>
      </div>
    </div>
  );
}

// ---------- ออกกำลังกาย ----------

function ExerciseForm() {
  const { me, date, setDate, go } = useApp();
  const [activity, setActivity] = useState<ExerciseKind>("brisk_walk");
  const [minutes, setMinutes] = useState<number | null>(30);
  const [day, setDay] = useDay(date);
  const [customKcal, setCustomKcal] = useState<number | null>(null);
  const { busy, error, run } = useAction();
  const metKcal = me.weightKg != null && minutes ? exerciseKcal(EXERCISES[activity].met, me.weightKg, minutes) : null;
  const canSave = customKcal != null || me.weightKg != null;

  const save = () =>
    run(async () => {
      const parsed = exerciseSchema.safeParse({ activity, minutes, date: day, kcal: customKcal });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      await api("POST", "/exercises", parsed.data);
      setDate(day);
      notifyChanged();
      go("home");
    });

  return (
    <section className="card log-card">
      <h2>บันทึกออกกำลังกาย</h2>
      {me.weightKg == null && (
        <Notice kind="info">
          ยังไม่ได้บันทึกน้ำหนัก — กรอกพลังงานที่เผาเอง (เช่น จากนาฬิกา) หรือ <a href="#/progress">ไปบันทึกน้ำหนัก</a> เพื่อให้ระบบคำนวณอัตโนมัติ
        </Notice>
      )}
      <div className="field">
        <span>กิจกรรม</span>
        <div className="chip-grid" role="radiogroup" aria-label="กิจกรรม">
          {(Object.entries(EXERCISES) as [ExerciseKind, (typeof EXERCISES)[ExerciseKind]][]).map(([k, v]) => (
            <button
              key={k}
              type="button"
              className="chip"
              role="radio"
              aria-checked={activity === k}
              onClick={() => setActivity(k)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>
      <div className="cols">
        <Field label="ระยะเวลา (นาที)">
          <Num value={minutes} min={1} max={1440} step={1} onChange={setMinutes} />
        </Field>
        <Field label="วันที่">
          <input type="date" value={day} max={localToday()} onChange={(e) => e.target.value && setDay(e.target.value)} />
        </Field>
      </div>
      <div className="dur-presets" role="group" aria-label="เลือกระยะเวลาด่วน">
        {DURATION_PRESETS.map((m) => (
          <button
            key={m}
            type="button"
            className="chip dur-chip"
            aria-pressed={minutes === m}
            onClick={() => setMinutes(m)}
          >
            {m} นาที
          </button>
        ))}
      </div>
      <Field label="พลังงานที่เผา (kcal) — เว้นว่างให้คำนวณอัตโนมัติ">
        <Num value={customKcal} min={1} max={20000} placeholder="อัตโนมัติ" onChange={setCustomKcal} />
      </Field>
      {customKcal != null ? (
        <p className="totals">
          เผาผลาญ <strong>{fmt(round(customKcal))} kcal</strong> (กรอกเอง)
        </p>
      ) : (
        metKcal != null && (
          <p className="totals">
            เผาผลาญประมาณ <strong>{fmt(metKcal)} kcal</strong> (คิดจากน้ำหนัก {me.weightKg} กก.)
          </p>
        )
      )}
      <Notice>{error}</Notice>
      <button type="button" className="primary" disabled={busy || !canSave} onClick={save}>
        บันทึก
      </button>
    </section>
  );
}
