import { useCallback, useEffect, useRef, useState } from "react";
import { localToday, relativeThaiDate } from "../../shared/dates";
import { useApp, type AddIntent } from "../App";
import { ExerciseForm } from "../log/ExerciseForm";
import { MealTab } from "../log/MealTab";
import { clearMealDraft, nextSeq, useDay, type MealIntent } from "../log/shared";
import { confirmAction, Icon } from "../ui";

const hashLogTab = (): "meal" | "exercise" =>
  new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("tab") === "exercise" ? "exercise" : "meal";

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
        setMealIntent({ id: nextSeq(), intent: current });
      }
    };

    if (builderDirtyRef.current) {
      void confirmAction("ทิ้งรายการที่ยังไม่บันทึกใช่ไหม", { action: "ทิ้ง" }).then((ok) => {
        if (!ok || !mountedRef.current) return;
        if (!editingRef.current) clearMealDraft();
        apply();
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
          onMealDate={setMealDate}
        />
      ) : (
        <ExerciseForm />
      )}
    </>
  );
}
