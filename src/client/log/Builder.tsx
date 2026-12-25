import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { scaleNutrients, sumNutrients } from "../../shared/calc";
import { LIMITS, MEAL_TYPES, type MealType } from "../../shared/constants";
import { searchFoods, shortSource } from "../../shared/food-search";
import { defaultMealName } from "../../shared/meal-name";
import {
  mealSchema,
  userFoodSchema,
  type AiQuotaDto,
  type AnalyzeResult,
  type DraftIngredient,
  type EstimateResult,
  type FoodDto,
  type MealDto,
  type UserFoodDto,
} from "../../shared/schemas";
import { useApp } from "../App";
import { BarcodeScanner } from "../BarcodeScanner";
import { api, fmt, isOffline, notifyChanged } from "../api";
import { compressImage } from "../image";
import { createMeal } from "../outbox";
import { Field, HAS_CAMERA_BUTTON, Icon, Notice, PhotoInput, useAction } from "../ui";
import { IngredientRow } from "./IngredientRow";
import { clearMealDraft, draft, saveMealDraft, useDebounced, userFoodToDraft, type Draft, type MealDraft } from "./shared";

/** ที่มาของค่าแบบสั้น ถ้าเป็นค่าประมาณให้เห็นต่างจากค่าที่มีแหล่งอ้างอิง */
function SourceLabel({ note }: { note: string }) {
  const { label, estimated } = shortSource(note);
  return <span className={estimated ? "food-source estimated" : "food-source"}>{label}</span>;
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
  /** มื้อที่กรอกค้างไว้และเลือกทำต่อ */
  restored: MealDraft | null;
  focusSearchKey: number;
  myFoods: UserFoodDto[];
  quota: AiQuotaDto | null;
  onQuotaRemaining: (remaining: number) => void;
  onDirtyChange: (dirty: boolean) => void;
  onClose: () => void;
}

/** ฟอร์มละเอียด: ประกอบมื้อจากส่วนประกอบทีละอย่าง ใช้ตอนแก้ไขมื้อ ปรับมื้อเก่า หรือวิเคราะห์จากรูป */
export function Builder({
  mealType,
  mealDate,
  template,
  editing,
  initialPhoto,
  initialItem,
  initialInfo,
  restored,
  focusSearchKey,
  myFoods,
  quota,
  onQuotaRemaining,
  onDirtyChange,
  onClose,
}: BuilderProps) {
  const { me, setDate, go } = useApp();
  const [name, setName] = useState(restored?.name ?? template?.name ?? initialItem?.name ?? "");
  const [items, setItems] = useState<Draft[]>(() =>
    restored ? restored.items : template ? template.ingredients.map(({ nutrients: _n, ...rest }) => draft(rest)) : initialItem ? [draft(initialItem)] : [],
  );
  const [savedKeys, setSavedKeys] = useState<number[]>([]);
  const [imageId, setImageId] = useState<string | null>(restored?.imageId ?? editing?.imageId ?? null);
  const [scanId, setScanId] = useState<string | null>(restored?.scanId ?? null);
  const [photo, setPhoto] = useState<string | null>(restored?.photo ?? initialPhoto);
  const [analyzing, setAnalyzing] = useState(false);
  const [query, setQuery] = useState("");
  const [foods, setFoods] = useState<FoodDto[]>([]);
  const [info, setInfo] = useState(initialInfo ?? "");
  const [aiInfo, setAiInfo] = useState("");
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  const { busy, error, setError, run } = useAction();
  const q = useDebounced(query.trim());

  const dirty = items.length > 0 || photo != null || imageId != null;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  // เก็บที่กรอกค้างไว้ทุกครั้งที่เปลี่ยน แต่ฟอร์มที่ยังว่างต้องไม่ลบของค้างเดิม
  const touched = useRef(false);
  const savedRef = useRef(false);
  useEffect(() => {
    if (editing || savedRef.current) return;
    if (dirty) {
      touched.current = true;
      saveMealDraft({ userId: me.id, mealType, mealDate, name, items, imageId, scanId, photo });
    } else if (touched.current) clearMealDraft();
  }, [editing, dirty, me.id, mealType, mealDate, name, items, imageId, scanId, photo]);

  useEffect(() => {
    if (focusSearchKey === 0) return;
    // เปิดจากปุ่มค้นหา: ช่องค้นหาต้องอยู่บนจอ มีที่ให้ผลค้นหา และไม่อยู่ใต้แถบบันทึก
    searchRef.current?.focus({ preventScroll: true });
    searchRef.current?.closest(".field")?.scrollIntoView({ block: "start" });
  }, [focusSearchKey]);

  useEffect(() => {
    if (!q) return setFoods([]);
    let live = true;
    api<{ foods: FoodDto[] }>("GET", `/foods/search?q=${encodeURIComponent(q)}`)
      .then((r) => r.foods)
      // ไม่มีเน็ต: ค้นจากรายชื่ออาหารที่เก็บไว้ในเครื่อง
      .catch(async () => (isOffline() ? searchFoods((await api<{ foods: FoodDto[] }>("GET", "/foods")).foods, q).slice(0, 30) : []))
      .then((list) => live && setFoods(list), () => {});
    return () => {
      live = false;
    };
  }, [q]);

  // ชื่อที่ยังตรงกับชื่ออัตโนมัติแปลว่าผู้ใช้ไม่ได้ตั้งเอง ให้เปลี่ยนตามส่วนประกอบที่เพิ่มหรือลบ
  const autoName = defaultMealName(items);
  const lastAutoName = useRef(autoName);
  useEffect(() => {
    const previous = lastAutoName.current;
    lastAutoName.current = autoName;
    if (previous !== "" && previous !== autoName) setName((n) => (n === previous ? autoName : n));
  }, [autoName]);

  // AI วิเคราะห์เสร็จ: พาไปที่รายการอาหาร ไม่งั้นเห็นแค่ยอดรวมแล้วเผลอบันทึกโดยไม่ได้ตรวจ
  useEffect(() => {
    if (aiInfo) reviewRef.current?.scrollIntoView({ block: "start" });
  }, [aiInfo]);

  // เริ่มพิมพ์แล้วเลื่อนช่องค้นหาขึ้นบน ไม่งั้นแถบบันทึก (และแป้นพิมพ์บนมือถือ) บังผลการค้นหา
  const searching = q !== "";
  useEffect(() => {
    if (searching) searchRef.current?.closest(".field")?.scrollIntoView({ block: "start" });
  }, [searching, foods]);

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
        sourceNote: f.sourceNote,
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
    setAiInfo("");
    setAnalyzing(true);
    const before = new Set(items.map((i) => i.key));
    try {
      const r = await api<AnalyzeResult>("POST", "/ai/analyze", { imageBase64: img, dishName });
      onQuotaRemaining(r.quotaRemaining);
      setScanId(r.scanId);
      setName(r.dishName);
      // แทนที่รายการเดิม แต่เก็บสิ่งที่ผู้ใช้เพิ่มเองระหว่างรอ
      setItems((list) => [...r.ingredients.map((i) => draft(i)), ...list.filter((i) => !before.has(i.key))]);
      setAiInfo(`AI เจอ ${r.ingredients.length} อย่าง กรุณาตรวจชื่อและปริมาณก่อนบันทึก`);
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
      const ingredients = items.map(({ key: _k, serving: _s, byServing: _b, packageG: _p, isLiquid: _l, sourceNote: _n, ...rest }) => rest);
      const parsed = mealSchema.safeParse({ name: name.trim() || autoName, mealType, date: mealDate, imageId, ingredients, scanId });
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      if (editing) {
        const body = { ...parsed.data };
        if (photo) body.imageId = (await api<{ imageId: string }>("POST", "/images", { imageBase64: photo })).imageId;
        await api("PUT", `/meals/${editing.id}`, body);
        notifyChanged();
      } else {
        await createMeal(me.id, parsed.data, photo);
        savedRef.current = true;
        clearMealDraft();
      }
      setDate(mealDate);
      onClose();
      go("home");
    });
  };

  const preview = photo ? `data:image/jpeg;base64,${photo}` : imageId ? `/api/images/${imageId}` : null;

  // ระหว่างวิเคราะห์หรือบันทึก ห้ามเปลี่ยนรูป ไม่งั้นผลที่ได้จะไม่ตรงกับรูปบนจอ
  const photoLabel = busy ? "button disabled" : "button";

  return (
    <div className="builder">
      <section className="card builder-card">
        <div className="row-between">
          <h2>{editing ? "แก้ไขมื้ออาหาร" : initialPhoto && me.aiEnabled ? "วิเคราะห์รูปอาหาร" : "ใส่ส่วนประกอบ"}</h2>
          <button type="button" className="link" onClick={onClose}>
            {editing ? "ยกเลิกการแก้ไข" : "กลับไปบันทึกด่วน"}
          </button>
        </div>

        <div className="photo">
          {preview && <img src={preview} alt="รูปอาหาร" />}
          <div className="photo-actions">
            {HAS_CAMERA_BUTTON && (
              <label className={photoLabel}>
                <Icon name="camera" size={18} />
                {preview ? "ถ่ายใหม่" : "ถ่ายรูป"}
                <PhotoInput camera disabled={busy} onChange={pickPhoto} />
              </label>
            )}
            <label className={photoLabel}>
              <Icon name="image" size={18} />
              {preview ? "เปลี่ยนรูป" : HAS_CAMERA_BUTTON ? "เลือกรูป" : me.aiEnabled ? "เลือกรูปให้ AI วิเคราะห์" : "เพิ่มรูปอาหาร"}
              <PhotoInput disabled={busy} onChange={pickPhoto} />
            </label>
            {preview && (
              <button type="button" className="link" disabled={busy} onClick={() => (setPhoto(null), setImageId(null), setScanId(null))}>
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
          {me.aiEnabled && photo && !analyzing && items.length > 0 && (
            <p className="hint">ถ้า AI เดาชื่อเมนูผิด แก้ชื่อด้านล่างแล้วกดวิเคราะห์อีกครั้งได้</p>
          )}
          {photo && !analyzing && error && <p className="hint">กรอกส่วนประกอบเองด้านล่างได้ รูปยังอยู่และจะถูกบันทึกไปกับมื้อ</p>}
        </div>

        <div ref={reviewRef} className="builder-review">
          <Notice kind="info">{items.length > 0 && aiInfo}</Notice>
        </div>

        <Field label="ชื่อมื้อ">
          <input value={name} maxLength={80} placeholder={autoName || "เช่น ข้าวมันไก่ (เว้นว่างได้)"} onChange={(e) => setName(e.target.value)} />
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
          const myMatches = searchFoods(myFoods, query);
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
                      {" · "}
                      <SourceLabel note={f.sourceNote} />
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
        {analyzing && <Notice kind="info">กำลังวิเคราะห์รูป… ปกติใช้เวลา 10–20 วินาที</Notice>}
        <div className="builder-row">
          {items.length === 0 ? (
            !error && !analyzing && <span className="muted builder-hint">เพิ่มอาหารอย่างน้อย 1 อย่างเพื่อบันทึกมื้อนี้</span>
          ) : (
            <div className="builder-totals">
              <div className="builder-kcal">
                <strong>{fmt(totals.kcal)} kcal</strong>
                <span className="muted">{MEAL_TYPES[mealType]}</span>
              </div>
              {!totals.partial && (
                <span className="builder-macros">
                  คาร์บ&nbsp;{fmt(totals.carbG)} · โปรตีน&nbsp;{fmt(totals.proteinG)} · ไขมัน&nbsp;{fmt(totals.fatG)} · น้ำตาล&nbsp;{fmt(totals.sugarG)}&nbsp;g
                </span>
              )}
            </div>
          )}
          <button type="button" className="primary builder-save" disabled={busy} onClick={save}>
            {editing ? "บันทึกการแก้ไข" : "บันทึกมื้อนี้"}
          </button>
        </div>
      </div>
    </div>
  );
}
