// เตรียม Supabase ตอน deploy: migration, ฐานข้อมูลอาหาร, ที่เก็บรูป และตัวตั้งเวลาแจ้งเตือน
// Vercel รันให้ก่อน build ของ production ทุกครั้ง (ดู scripts/build-vercel.mjs) รันซ้ำได้ไม่มีผลเสีย
import { createClient } from "@supabase/supabase-js";
import { sql } from "drizzle-orm";
import { loadConfig } from "../src/server/config";
import { closeDb, migrateDb, openPostgres, seedFoods } from "../src/server/db/client";
import { IMAGE_BUCKET } from "../src/server/images";
import { CRON_SECRET_KEY, ensureCronSecret } from "../src/server/routes/cron";
import { LIMITS } from "../src/shared/constants";

const fail = (msg: string): never => {
  console.error(`\n[setup] ${msg}\n`);
  process.exit(1);
};

const config = loadConfig();
// migration ใช้การเชื่อมต่อแบบ session ไม่ใช่ transaction pooler
const url = process.env.POSTGRES_URL_NON_POOLING || config.databaseUrl;
if (!url || !config.supabaseUrl || !config.supabaseSecretKey)
  fail("ยังไม่ได้เชื่อม Supabase กับโปรเจกต์ Vercel: ต้องมี POSTGRES_URL, SUPABASE_URL และ SUPABASE_SECRET_KEY");
if (!config.signupCode) fail("ตั้ง SIGNUP_CODE (รหัสเชิญอย่างน้อย 8 ตัว) ใน Environment Variables ก่อน ไม่อย่างนั้นใครก็สมัครได้");
if (!config.appOrigin) fail("ไม่รู้ที่อยู่เว็บ: ตั้ง APP_ORIGIN หรือเปิด Automatically expose System Environment Variables ใน Vercel");

const db = openPostgres(url!);
try {
  await migrateDb(db);
  await seedFoods(db);
  await ensureCronSecret(db);
  console.log("[setup] ฐานข้อมูลพร้อม");

  const storage = createClient(config.supabaseUrl!, config.supabaseSecretKey!, { auth: { persistSession: false } }).storage;
  const options = { public: false, fileSizeLimit: LIMITS.imageMaxBytes, allowedMimeTypes: ["image/jpeg"] };
  const { data: buckets, error: listError } = await storage.listBuckets();
  if (listError) throw listError;
  const { error } = buckets.some((b) => b.name === IMAGE_BUCKET)
    ? await storage.updateBucket(IMAGE_BUCKET, options)
    : await storage.createBucket(IMAGE_BUCKET, options);
  if (error) throw error;
  console.log("[setup] ที่เก็บรูปพร้อม (private)");

  // เรียกเว็บเฉพาะนาทีที่มีคนเปิดแจ้งเตือนไว้ ส่วนการเทียบเวลาและเขตเวลาทำในแอปที่เดียว
  const command = `
    select net.http_post(
      url := '${config.appOrigin!.replace(/'/g, "''")}/api/cron/reminders',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (s.value #>> '{}')),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    )
    from jodcal.app_settings s
    where s.key = '${CRON_SECRET_KEY}'
      and exists (
        select 1 from jodcal.meal_reminders r
        join jodcal.push_subscriptions p on p.user_id = r.user_id
        where r.enabled
      )`;
  await db.execute(sql`create extension if not exists pg_cron`);
  await db.execute(sql`create extension if not exists pg_net`);
  await db.execute(sql`select cron.schedule('jodcal-reminders', '* * * * *', ${command})`);
  // pg_cron เก็บประวัติทุกนาทีไม่มีวันหมดอายุ ลบของเก่ากว่า 3 วันเพื่อไม่ให้กินพื้นที่ 500 MB ของแพ็กเกจฟรี
  await db.execute(
    sql`select cron.schedule('jodcal-cron-cleanup', '17 3 * * *', 'delete from cron.job_run_details where end_time < now() - interval ''3 days''')`,
  );
  console.log("[setup] ตัวตั้งเวลาแจ้งเตือนพร้อม");
} catch (e) {
  console.error(e);
  fail("เตรียม Supabase ไม่สำเร็จ จึงหยุด deploy เพื่อไม่ให้เว็บใหม่ใช้กับฐานข้อมูลเก่า");
} finally {
  await closeDb(db);
}
