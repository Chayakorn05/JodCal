import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * เซิร์ฟเวอร์สำหรับเทสต์: ฐานข้อมูลเปล่าในโฟลเดอร์ชั่วคราว ปิด AI และไม่อ่าน .env
 * ล้างค่าที่ชี้ไปบริการจริงออกทั้งหมด เทสต์จึงแตะเว็บจริงหรือเสียเงินไม่ได้
 */
for (const key of Object.keys(process.env))
  if (/^(AI_|SUPABASE_|POSTGRES_|DATABASE_URL|VAPID_|APP_ORIGIN|SIGNUP_CODE|VERCEL|NODE_ENV)/.test(key)) delete process.env[key];

// ล้างก่อนเริ่มทุกครั้ง เพราะบน Windows ตัวเทสต์ปิดเซิร์ฟเวอร์ทันทีจนล้างตอนจบไม่ทัน
const dataDir = path.join(tmpdir(), `jodcal-e2e-${process.env.E2E_PORT}`);
rmSync(dataDir, { recursive: true, force: true });

process.env.SKIP_ENV_FILE = "1";
process.env.DATA_DIR = dataDir;
process.env.API_PORT = process.env.E2E_PORT;
// แต่ละเทสต์ส่ง X-Forwarded-For ของตัวเอง จะได้ไม่แย่งโควตาการล็อกอินกัน
process.env.TRUST_PROXY = "1";

await import("../src/server/index");
