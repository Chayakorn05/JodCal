import { useEffect, useRef, useState } from "react";
import type { MealType } from "../../shared/constants";
import { mealSchema } from "../../shared/schemas";
import { useApp } from "../App";
import { createMeal } from "../outbox";
import { Notice, Num, useAction } from "../ui";
import { queuedText, savedText } from "./shared";

/** บันทึกด่วน: รู้แค่ชื่อกับพลังงานก็บันทึกได้ สารอาหารอื่นเก็บเป็นไม่ทราบ */
export function QuickAdd({ mealType, mealDate, focusKey }: { mealType: MealType; mealDate: string; focusKey: number }) {
  const { me } = useApp();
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
      const result = await createMeal(me.id, parsed.data);
      setDone(result === "queued" ? queuedText(name.trim()) : savedText(name.trim(), kcal, mealDate));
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
