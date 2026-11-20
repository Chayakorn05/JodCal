// วันที่ทุกชนิดในระบบเป็นสตริง YYYY-MM-DD ตามวันของผู้ใช้ (เครื่องผู้ใช้เป็นคนบอก)
// server ไม่แปลงเขตเวลาเอง จึงไม่มีปัญหาอาหารกับน้ำหนักนับวันไม่ตรงกัน

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** วันนี้ตามเวลาเครื่อง (ใช้ฝั่งเบราว์เซอร์) */
export function localToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** วันนี้ตามเขตเวลาที่กำหนด (ใช้นับโควตารายวันฝั่ง server) */
export function dateInZone(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** วันที่ล่าสุดที่เป็นไปได้บนโลก ณ ขณะนี้ (UTC+14) ใช้กันการบันทึกวันอนาคต */
export function latestDateOnEarth(now = new Date()): string {
  return new Date(now.getTime() + 14 * 3600_000).toISOString().slice(0, 10);
}

/** เช่น "ศ. 14 พ.ย." และต่อท้ายปี พ.ศ. เมื่อไม่ใช่ปีเดียวกับวันนี้ */
export function formatThaiDate(date: string, today = localToday()): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("th-TH", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
  });
}

/** วันนี้ / เมื่อวาน / วันที่แบบไทย */
export function relativeThaiDate(date: string, today = localToday()): string {
  if (date === today) return "วันนี้";
  if (date === addDays(today, -1)) return "เมื่อวาน";
  return formatThaiDate(date, today);
}
