import { round } from "../../shared/calc";
import { NUTRIENT_LABELS, SOURCE_LABELS, type Unit } from "../../shared/constants";
import { fmt } from "../api";
import { Icon, Num } from "../ui";
import { MACROS, type Draft } from "./shared";

export function IngredientRow({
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
          {item.sourceNote && <span className="source-note">ที่มา: {item.sourceNote}</span>}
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
          <details open={item.source !== "ai-estimate" && MACROS.some((k) => item.ref[k] != null)}>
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
