import { useEffect, useRef, useState } from "react";
import { scaleNutrients } from "../../shared/calc";
import type { MealType } from "../../shared/constants";
import { mealSchema, type DraftIngredient, type EstimateResult } from "../../shared/schemas";
import { useApp } from "../App";
import { api, fmt } from "../api";
import { createMeal } from "../outbox";
import { Icon, Notice, Num, useAction } from "../ui";
import { queuedText, savedText } from "./shared";

/** "1 จาน (320 g) · คาร์บ 73 · โปรตีน 22 · ไขมัน 22 g" */
function describe(item: DraftIngredient): string {
  const n = scaleNutrients(item.ref, item.refAmount, item.amount);
  const portion = item.serving ? `1 ${item.serving.label} (${fmt(item.amount)} g)` : `ประมาณ ${fmt(item.amount)} g`;
  const macros = [
    ["คาร์บ", n.carbG],
    ["โปรตีน", n.proteinG],
    ["ไขมัน", n.fatG],
  ].flatMap(([label, v]) => (typeof v === "number" ? [`${label} ${fmt(v)}`] : []));
  return macros.length ? `${portion} · ${macros.join(" · ")} g` : portion;
}

/** บันทึกด่วน: รู้แค่ชื่อกับพลังงานก็บันทึกได้ ไม่รู้พลังงานให้ AI เดาจากชื่อ สารอาหารที่ไม่รู้เก็บเป็นไม่ทราบ */
export function QuickAdd({
  mealType,
  mealDate,
  focusKey,
  canAskAi,
  onQuotaRemaining,
}: {
  mealType: MealType;
  mealDate: string;
  focusKey: number;
  canAskAi: boolean;
  onQuotaRemaining: (remaining: number) => void;
}) {
  const { me } = useApp();
  const [name, setName] = useState("");
  const [kcal, setKcal] = useState<number | null>(null);
  const [done, setDone] = useState("");
  // ค่าที่ AI หรือฐานข้อมูลเดาให้ ใช้ได้จนกว่าจะแก้ชื่อหรือตัวเลข
  const [guess, setGuess] = useState<DraftIngredient | null>(null);
  // เพิ่มทุกครั้งที่ผู้ใช้พิมพ์ คำตอบที่มาช้ากว่านั้นจึงไม่ทับสิ่งที่เพิ่งกรอก
  const edits = useRef(0);
  const nameRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const { busy, error, setError, run } = useAction();
  // แยกจากการบันทึก ระหว่างรอ AI ยังกรอกเองแล้วบันทึกได้
  const ai = useAction();

  const changeName = (next: string) => {
    edits.current++;
    setName(next);
    if (guess) setKcal(null);
    setGuess(null);
  };
  const changeKcal = (next: number | null) => {
    edits.current++;
    setKcal(next);
    setGuess(null);
  };

  const askAi = () => {
    setDone("");
    setError("");
    const asked = edits.current;
    ai.run(async () => {
      const r = await api<EstimateResult>("POST", "/ai/portion", { name: name.trim() });
      if (r.quotaRemaining != null) onQuotaRemaining(r.quotaRemaining);
      if (edits.current !== asked) return;
      setGuess(r.ingredient);
      setKcal(Math.round(scaleNutrients(r.ingredient.ref, r.ingredient.refAmount, r.ingredient.amount).kcal ?? 0));
    });
  };

  useEffect(() => {
    if (focusKey > 0) nameRef.current?.focus();
  }, [focusKey]);

  // ผลลัพธ์อยู่ท้ายการ์ด บนมือถือมักตกไปอยู่ใต้เมนูล่าง
  const message = error || ai.error;
  useEffect(() => {
    if (guess || done || message) resultRef.current?.scrollIntoView({ block: "nearest" });
  }, [guess, done, message]);

  const save = () => {
    // Enter ไม่ผ่านปุ่มที่ปิดไว้ จึงต้องกันบันทึกซ้ำเอง
    if (busy) return;
    setDone("");
    ai.setError("");
    run(async () => {
      if (!name.trim() || !kcal) throw new Error("กรอกชื่อและพลังงาน (kcal) ก่อนบันทึก");
      const parsed = mealSchema.safeParse({
        name,
        mealType,
        date: mealDate,
        imageId: null,
        ingredients: [
          guess ?? {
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
      edits.current++;
      setName("");
      setKcal(null);
      setGuess(null);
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
          onChange={(e) => changeName(e.target.value)}
        />
        <Num aria-label="พลังงาน (kcal)" placeholder="kcal" value={kcal} onChange={changeKcal} onKeyDown={(e) => e.key === "Enter" && save()} />
        <button type="button" className="primary" disabled={busy} onClick={save}>
          บันทึก
        </button>
      </div>
      {canAskAi && !guess && (
        <button type="button" className="soft small quick-ai" disabled={ai.busy || busy || !name.trim()} onClick={askAi}>
          <Icon name="sparkles" size={18} />
          {ai.busy ? "AI กำลังเดา…" : "ไม่รู้แคลอรี ให้ AI เดาจากชื่อ"}
        </button>
      )}
      <div ref={resultRef} className="quick-result">
        {guess && (
          <Notice kind="info">
            {guess.source === "ai-estimate" ? "AI เดาให้: " : `จากฐานข้อมูล "${guess.name}": `}
            {describe(guess)}
            <br />
            ถ้าแก้ตัวเลข จะบันทึกเฉพาะพลังงาน
          </Notice>
        )}
        <Notice>{message}</Notice>
        {done && (
          <Notice kind="ok">
            {done} <a href="#/home">ดูสรุปวันนี้</a>
          </Notice>
        )}
      </div>
    </section>
  );
}
