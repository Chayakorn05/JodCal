import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { MEAL_TYPES, type MealType } from "../../shared/constants";
import type { AiQuotaDto, DraftIngredient, MealDto, UserFoodDto } from "../../shared/schemas";
import { useApp } from "../App";
import { BarcodeScanner } from "../BarcodeScanner";
import { api, useData } from "../api";
import { compressImage } from "../image";
import { Icon, MealIcon, Notice, useAction } from "../ui";
import { Builder } from "./Builder";
import { Frequent } from "./Frequent";
import { MyFoods } from "./MyFoods";
import { QuickAdd } from "./QuickAdd";
import { defaultMealType, nextSeq, type MealIntent } from "./shared";

export function MealTab({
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
