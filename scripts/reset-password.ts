// ตั้งรหัสผ่านชั่วคราวให้คนที่ลืมรหัส (ใช้กับเว็บจริง)
//   npm run reset-password               ดูรายชื่อบัญชี
//   npm run reset-password -- <อีเมล>     ตั้งรหัสใหม่และออกจากระบบทุกเครื่อง
// อ่านค่าเชื่อมต่อจาก .env.backup เหมือน npm run backup
import { asc } from "drizzle-orm";
import { openPostgres } from "../src/server/db/client";
import { users } from "../src/server/db/schema";
import { resetPassword } from "../src/server/reset-password";

try {
  process.loadEnvFile(".env.backup");
} catch {
  // ใช้ค่าจาก environment แทน
}
const url = process.env.POSTGRES_URL_NON_POOLING;
if (!url) {
  console.error("ใส่ POSTGRES_URL_NON_POOLING ในไฟล์ .env.backup ก่อน (ดู DEPLOY.md)");
  process.exit(1);
}

const db = openPostgres(url);
try {
  const email = process.argv[2];
  if (!email) {
    const rows = await db.select({ email: users.email, name: users.name }).from(users).orderBy(asc(users.createdAt));
    console.log(`มี ${rows.length} บัญชี`);
    for (const u of rows) console.log(`- ${u.email} (${u.name})`);
    console.log("\nตั้งรหัสผ่านใหม่: npm run reset-password -- <อีเมล>");
  } else {
    const done = await resetPassword(db, email);
    if (!done) throw new Error(`ไม่พบบัญชี ${email} (รันโดยไม่ใส่อีเมลเพื่อดูรายชื่อ)`);
    console.log(`รหัสผ่านชั่วคราวของ ${done.email}: ${done.password}`);
    console.log("ทุกเครื่องถูกออกจากระบบแล้ว หลังเข้าสู่ระบบให้เปลี่ยนรหัสที่หน้าบัญชี → รหัสผ่าน");
  }
} catch (e) {
  // ข้อความของ Drizzle มีคำสั่ง SQL และ hash ของรหัสผ่านติดมาด้วย จึงแสดงแค่สาเหตุ
  const cause = e instanceof Error && e.cause instanceof Error ? e.cause : e;
  console.error(cause instanceof Error ? cause.message || (cause as NodeJS.ErrnoException).code : cause);
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
