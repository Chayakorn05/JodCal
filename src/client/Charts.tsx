import { useState, type PointerEvent } from "react";
import { formatThaiDate } from "../shared/dates";

const W = 340;
const H = 170;
const H_SINGLE = 118;
const PAD = { l: 44, r: 14, t: 20, b: 26 };
const innerW = W - PAD.l - PAD.r;
const n = (v: number, d = 1) => v.toLocaleString("th-TH", { maximumFractionDigits: d });

function Tooltip({ xPct, title, value }: { xPct: number; title: string; value: string }) {
  return (
    <div className="chart-tip" style={{ left: `${Math.min(82, Math.max(18, xPct))}%` }}>
      <span>{title}</span>
      <strong>{value}</strong>
    </div>
  );
}

const pointerX = (e: PointerEvent<SVGSVGElement>) => {
  const r = e.currentTarget.getBoundingClientRect();
  return ((e.clientX - r.left) / r.width) * W;
};

/** กราฟเส้นชุดข้อมูลเดียว ชื่อกราฟบอกชุดข้อมูลแล้วจึงไม่มี legend */
export function LineChart({
  data,
  unit,
  title,
  target = null,
}: {
  data: { date: string; value: number }[];
  unit: string;
  title: string;
  /** ค่าเป้าหมาย วาดเป็นเส้นประแนวนอน */
  target?: number | null;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (data.length === 0) return <p className="muted">ยังไม่มีข้อมูล</p>;

  const single = data.length === 1;
  const h = single ? H_SINGLE : H;
  const ih = h - PAD.t - PAD.b;
  const base = h - PAD.b;

  const time = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const t0 = time(data[0].date);
  const span = time(data[data.length - 1].date) - t0 || 1;
  const values = [...data.map((d) => d.value), ...(target != null ? [target] : [])];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi - lo || 1) * 0.18;
  const [min, max] = [lo - pad, hi + pad];
  const x = (d: string) => (single ? PAD.l + innerW / 2 : PAD.l + ((time(d) - t0) / span) * innerW);
  const y = (v: number) => PAD.t + (1 - (v - min) / (max - min)) * ih;
  const pts = data.map((d) => ({ ...d, x: x(d.date), y: y(d.value) }));
  const ticks = lo === hi ? [lo] : single ? [lo, hi] : [lo, (lo + hi) / 2, hi];
  const last = pts[pts.length - 1];
  const active = hover != null ? pts[hover] : null;
  const withUnit = (v: number) => (unit ? `${n(v)} ${unit}` : n(v));
  const areaPath =
    pts.length > 1
      ? `M${pts[0].x},${base} ${pts.map((p) => `L${p.x},${p.y}`).join(" ")} L${last.x},${base} Z`
      : null;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const px = pointerX(e);
    let best = 0;
    pts.forEach((p, i) => {
      if (Math.abs(p.x - px) < Math.abs(pts[best].x - px)) best = i;
    });
    setHover(best);
  };

  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <div className="chart-box">
        <svg
          viewBox={`0 0 ${W} ${h}`}
          role="img"
          aria-label={`${title} ล่าสุด ${withUnit(last.value)}`}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((t, i) => (
            <g key={i}>
              <line className="grid" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
              <text className="axis" x={PAD.l - 6} y={y(t) + 4} textAnchor="end">
                {n(t)}
              </text>
            </g>
          ))}
          <text className="axis" x={single ? last.x : PAD.l} y={h - 6} textAnchor={single ? "middle" : "start"}>
            {formatThaiDate(data[0].date).replace(/^\S+\s/, "")}
          </text>
          {!single && (
            <text className="axis" x={W - PAD.r} y={h - 6} textAnchor="end">
              {formatThaiDate(last.date).replace(/^\S+\s/, "")}
            </text>
          )}
          {target != null && (
            <>
              <line className="goal" x1={PAD.l} x2={W - PAD.r} y1={y(target)} y2={y(target)} />
              <text className="axis strong" x={PAD.l + 4} y={y(target) - 5}>
                เป้า {n(target)}
              </text>
            </>
          )}
          {areaPath && <path className="area" d={areaPath} />}
          {!single && <polyline className="line" points={pts.map((p) => `${p.x},${p.y}`).join(" ")} />}
          {pts.length <= 31 && pts.map((p) => <circle key={p.date} className="dot" cx={p.x} cy={p.y} r={single ? 5.5 : pts.length <= 12 ? 4 : 2.5} />)}
          {active ? (
            <>
              <line className="cross" x1={active.x} x2={active.x} y1={PAD.t} y2={base} />
              <circle className="dot active" cx={active.x} cy={active.y} r={5.5} />
            </>
          ) : (
            <text className="value" x={single ? last.x : Math.min(last.x, W - PAD.r)} y={last.y - 10} textAnchor={single ? "middle" : "end"}>
              {n(last.value)}
            </text>
          )}
        </svg>
        {active && <Tooltip xPct={(active.x / W) * 100} title={formatThaiDate(active.date)} value={withUnit(active.value)} />}
      </div>
      {single && <p className="hint chart-note">บันทึกเพิ่มอีกอย่างน้อย 1 วัน เพื่อดูแนวโน้มเป็นเส้น</p>}
    </figure>
  );
}

/** กราฟแท่งพลังงานที่กิน 7 วัน เส้นประคือเป้าหมายต่อวัน */
export function WeekBars({ days, goal }: { days: { date: string; kcal: number }[]; goal: number | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const innerH = H - PAD.t - PAD.b;
  const max = Math.max(...days.map((d) => d.kcal), goal ?? 0, 1) * 1.12;
  const y = (v: number) => PAD.t + (1 - v / max) * innerH;
  const slot = innerW / days.length;
  const bw = Math.min(28, slot - 8);
  const base = H - PAD.b;
  const active = hover != null ? days[hover] : null;

  return (
    <figure className="chart">
      <figcaption>พลังงานที่กิน 7 วัน (kcal)</figcaption>
      <div className="chart-box">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="กราฟแท่งพลังงานที่กินย้อนหลัง 7 วัน" onPointerLeave={() => setHover(null)}>
          {[0, Math.round(max / 2 / 100) * 100 || max / 2].map((t) => (
            <g key={t}>
              <line className="grid" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
              <text className="axis" x={PAD.l - 6} y={y(t) + 4} textAnchor="end">
                {n(t, 0)}
              </text>
            </g>
          ))}
          {days.map((d, i) => {
            const cx = PAD.l + slot * i + slot / 2;
            const top = y(d.kcal);
            const r = Math.min(6, bw / 2, (base - top) / 2);
            const over = goal != null && d.kcal > goal;
            return (
              <g key={d.date} onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)}>
                <rect x={PAD.l + slot * i} y={PAD.t} width={slot} height={innerH + PAD.b} fill="transparent" />
                {d.kcal > 0 && (
                  <path
                    className={`bar${over ? " over" : ""}${hover === i ? " active" : ""}`}
                    d={`M${cx - bw / 2},${base} V${top + r} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} V${base} Z`}
                  />
                )}
                <text className="axis" x={cx} y={H - 6} textAnchor="middle">
                  {formatThaiDate(d.date).split(" ")[0]}
                </text>
              </g>
            );
          })}
          {goal != null && (
            <>
              <line className="goal" x1={PAD.l} x2={W - PAD.r} y1={y(goal)} y2={y(goal)} />
              <text className="axis strong" x={W - PAD.r} y={y(goal) - 5} textAnchor="end">
                เป้า {n(goal, 0)}
              </text>
            </>
          )}
        </svg>
        {active && hover != null && (
          <Tooltip xPct={((PAD.l + slot * hover + slot / 2) / W) * 100} title={formatThaiDate(active.date)} value={`${n(active.kcal, 0)} kcal`} />
        )}
      </div>
    </figure>
  );
}
