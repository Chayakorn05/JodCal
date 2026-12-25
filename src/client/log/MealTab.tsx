import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { MEAL_TYPES, type MealType } from "../../shared/constants";
import type { AiQuotaDto, DraftIngredient, MealDto, UserFoodDto } from "../../shared/schemas";
import { useApp } from "../App";
import { BarcodeScanner } from "../BarcodeScanner";
import { api, useData } from "../api";
import { compressImage } from "../image";
import { confirmAction, HAS_CAMERA_BUTTON, Icon, MealIcon, Notice, PhotoInput, useAction } from "../ui";
import { Builder } from "./Builder";
import { Frequent } from "./Frequent";
import { MyFoods } from "./MyFoods";
import { QuickAdd } from "./QuickAdd";
import { clearMealDraft, defaultMealType, loadMealDraft, nextSeq, type MealDraft, type MealIntent } from "./shared";

export function MealTab({
  mealDate,
  mealIntent,
  onIntentHandled,
  onBuilderDirty,
  onMealDate,
}: {
  mealDate: string;
  mealIntent: MealIntent | null;
  onIntentHandled: () => void;
  onBuilderDirty: (dirty: boolean) => void;
  onMealDate: (date: string) => void;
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
  const [restored, setRestored] = useState<MealDraft | null>(null);
  // มื้อค้างจากครั้งก่อน เสนอให้ทำต่อจนกว่าจะเริ่มกรอกมื้อใหม่ทับ
  const [unfinished, setUnfinished] = useState<MealDraft | null>(() => loadMealDraft(me.id));
  const [dirty, setDirty] = useState(false);
  const reportDirty = useCallback(
    (next: boolean) => {
      setDirty(next);
      onBuilderDirty(next);
      if (!next) setUnfinished(loadMealDraft(me.id));
    },
    [onBuilderDirty, me.id],
  );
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
    setRestored(null);
    reportDirty(false);
  }, [setEditing, reportDirty]);

  const startScan = useCallback((photo: string) => {
    setTemplate(null);
    setInitialItem(null);
    setFocusSearchKey(0);
    setScan({ id: nextSeq(), photo });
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

  const resume = (d: MealDraft) => {
    setTemplate(null);
    setScan(null);
    setInitialItem(null);
    setFocusSearchKey(0);
    setMealType(d.mealType);
    onMealDate(d.mealDate);
    setRestored(d);
    setFreshId((n) => n + 1);
    setDetailed(true);
    window.scrollTo({ top: 0 });
  };
  const discard = async () => {
    if (!(await confirmAction("ทิ้งมื้อที่กรอกค้างไว้ใช่ไหม", { action: "ทิ้ง" }))) return;
    clearMealDraft();
    setUnfinished(null);
  };

  // จัดการ intent ฝั่งอาหาร (กัน StrictMode รันซ้ำด้วย id)
  useEffect(() => {
    if (!mealIntent || handledMealIntentRef.current === mealIntent.id) return;
    handledMealIntentRef.current = mealIntent.id;
    const { intent } = mealIntent;
    onIntentHandled();
    if (intent.mealType) setMealType(intent.mealType);
    setRestored(null);

    if (intent.kind === "photo") {
      startScan(intent.photo);
    } else if (intent.kind === "search") {
      openSearchBuilder();
    } else if (intent.kind === "barcode") {
      setTemplate(null);
      setScan(null);
      setInitialItem(null);
      setDetailed(false);
      reportDirty(false);
      setBarcodeOpen(true);
    } else if (intent.kind === "quick") {
      leaveBuilder();
      setFocusQuickKey((n) => n + 1);
    }
  }, [mealIntent, onIntentHandled, startScan, openSearchBuilder, leaveBuilder, reportDirty]);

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

      {unfinished && !dirty && !editing && (
        <div className="card draft-card">
          <div className="grow">
            <strong>มีมื้อที่ยังกรอกไม่เสร็จ</strong>
            <span className="muted">
              {[unfinished.name || unfinished.items[0]?.name, unfinished.items.length > 0 && `${unfinished.items.length} รายการ`, unfinished.photo && "มีรูป"]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          <button type="button" className="link" onClick={discard}>
            ทิ้ง
          </button>
          <button type="button" className="primary small" onClick={() => resume(unfinished)}>
            ทำต่อ
          </button>
        </div>
      )}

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
          restored={restored}
          focusSearchKey={focusSearchKey}
          myFoods={myFoods.data?.foods ?? []}
          quota={quota}
          onQuotaRemaining={onQuotaRemaining}
          onDirtyChange={reportDirty}
          onClose={leaveBuilder}
        />
      ) : (
        <>
          <div className="shortcuts-wrap">
            <div className={HAS_CAMERA_BUTTON ? "shortcuts four" : "shortcuts"}>
              {/* ลำดับและสีต้องตรงกับแผงปุ่มบวก (AddSheet ใน App.tsx) */}
              <label className={`button shortcut lunch${photoDisabled ? " disabled" : ""}`}>
                <Icon name="camera" size={28} />
                <span>
                  {photoAct.busy ? "กำลังเตรียมรูป…" : HAS_CAMERA_BUTTON ? (me.aiEnabled ? "ถ่ายรูปให้ AI" : "ถ่ายรูป") : me.aiEnabled ? "เลือกรูปให้ AI" : "เพิ่มรูป"}
                </span>
                <PhotoInput camera={HAS_CAMERA_BUTTON} disabled={photoDisabled} onChange={pickShortcutPhoto} />
              </label>
              <button type="button" className="shortcut breakfast" onClick={openSearchBuilder}>
                <Icon name="search" size={28} />
                <span>ค้นหาอาหาร</span>
              </button>
              <button type="button" className="shortcut dinner" onClick={() => setBarcodeOpen(true)}>
                <Icon name="barcode" size={28} />
                <span>สแกนบาร์โค้ด</span>
              </button>
              {HAS_CAMERA_BUTTON && (
                <label className={`button shortcut plain${photoDisabled ? " disabled" : ""}`}>
                  <Icon name="image" size={28} />
                  <span>{me.aiEnabled ? "เลือกรูปให้ AI" : "เลือกรูป"}</span>
                  <PhotoInput disabled={photoDisabled} onChange={pickShortcutPhoto} />
                </label>
              )}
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

          <QuickAdd
            mealType={mealType}
            mealDate={mealDate}
            focusKey={focusQuickKey}
            canAskAi={me.aiEnabled && !quotaExhausted}
            onQuotaRemaining={onQuotaRemaining}
          />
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
              setInitialItem({ id: nextSeq(), item });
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
          setInitialItem({ id: nextSeq(), item, info });
          setDetailed(true);
          window.scrollTo({ top: 0 });
        }}
      />
    </>
  );
}
