# JodCal

[![CI](https://github.com/Chayakorn05/JodCal/actions/workflows/ci.yml/badge.svg)](https://github.com/Chayakorn05/JodCal/actions/workflows/ci.yml)

แอปติดตามอาหาร ออกกำลังกาย และน้ำหนัก มี 4 หน้า: หน้าแรก (สรุปรายวัน), บันทึก, ความคืบหน้า, บัญชี

*A full-stack web app (PWA) for tracking meals, exercise and body weight, with AI food-photo scanning.*

## ฟีเจอร์หลัก

- **สแกนอาหารจากรูปด้วย AI** (API แบบ OpenAI-compatible) ผู้ใช้ตรวจแก้ได้ก่อนบันทึกทุกครั้ง และคืนโควตาเมื่อ AI ล้มเหลว
- **เป้าหมายแคลอรี่** คำนวณจาก Mifflin-St Jeor และระดับกิจกรรม หรือกรอกเอง
- บันทึกด่วนด้วยชื่อกับ kcal, กดซ้ำจากรายการกินบ่อย, คัดลอกมื้อจากวันอื่น, "อาหารของฉัน" และใส่ส่วนประกอบจากฐานข้อมูลอาหาร 227 รายการ
- บันทึกออกกำลังกาย (11 กิจกรรม คิดจาก MET หรือกรอก kcal เอง) และน้ำหนัก พร้อมกราฟความคืบหน้าและสรุป 7 วัน
- ระบบบัญชี: session หมดอายุเมื่อไม่ใช้ 30 วัน, จำกัดการลองรหัส, กัน CSRF, ข้อมูลผูกกับผู้ใช้ (แก้ของคนอื่นได้ 404)
- Deploy บน Vercel + Supabase พร้อมรหัสเชิญสำหรับสมัคร และสคริปต์สำรอง/กู้คืนข้อมูล

## Tech stack

| ส่วน | ที่ใช้ |
|---|---|
| Frontend | React, Vite, TypeScript (PWA manifest) |
| Backend | Hono (Node.js), Zod (ตรวจข้อมูล ใช้ร่วมกับหน้าเว็บ) |
| ฐานข้อมูล | Postgres (Supabase) + Drizzle ORM และ migration ในเครื่องใช้ PGlite |
| รูปอาหาร | Supabase Storage (private) ในเครื่องเก็บเป็นไฟล์ |
| Test / CI | Vitest, GitHub Actions (typecheck, test, build) |
| Deploy | Vercel, Supabase |

## เริ่มใช้งาน

```bash
npm install
npm run dev
```

เปิด http://localhost:5173 (หน้าเว็บ) โดย API รันที่พอร์ต 3001 และฐานข้อมูลถูกสร้างเองใน `data/pg` ไม่ต้องติดตั้ง Postgres

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run dev` | รัน API และหน้าเว็บพร้อมกัน |
| `npm test` | รันชุดทดสอบด้วย PGlite (ตั้ง `TEST_DATABASE_URL` เพื่อรันกับ Postgres จริง) |
| `npm run test:e2e` | ทดสอบหน้าเว็บด้วยเบราว์เซอร์จริง กับฐานข้อมูลเปล่าและปิด AI |
| `npm run typecheck` | ตรวจ type |
| `npm run build` แล้ว `npm start` | build หน้าเว็บ แล้วให้ API เสิร์ฟจาก `dist/` |
| `npm run backup` | สำรองฐานข้อมูลและรูปอาหารจาก Supabase (ดู [DEPLOY.md](DEPLOY.md)) |
| `npm run reset-password -- <อีเมล>` | ตั้งรหัสผ่านชั่วคราวให้คนที่ลืม (ดู [DEPLOY.md](DEPLOY.md)) |
| `npm run scan-stats -- --days 30` | สรุปว่าผู้ใช้แก้ผลสแกน AI มากแค่ไหน |
| `npm run db:generate` | สร้างไฟล์ migration หลังแก้ `src/server/db/schema.ts` |
| `node scripts/make-icons.mjs` | สร้างไอคอน PNG ใน `public/` ใหม่ หลังแก้ `public/icon.svg` |

ตั้งค่าเพิ่มเติมได้โดยคัดลอก `.env.example` เป็น `.env` ฟีเจอร์ AI วิเคราะห์รูปอาหารจะเปิดเมื่อตั้ง `AI_BASE_URL`, `AI_API_KEY` และ `AI_MODEL` (API แบบ OpenAI-compatible) ถ้าไม่ตั้ง ส่วนอื่นใช้ได้ตามปกติ

## ใช้งานจริง

วิธี deploy ด้วย Vercel + Supabase, การสำรองและกู้คืนข้อมูล อยู่ใน [DEPLOY.md](DEPLOY.md)

สถานะของโปรเจกต์ สิ่งที่ยังไม่ได้ตรวจ และงานถัดไป อยู่ใน [docs/PROGRESS.md](docs/PROGRESS.md)

## ใช้บนมือถือ

JodCal มี manifest และไอคอนสำหรับ "เพิ่มลงหน้าจอโฮม" จึงเปิดเต็มจอเหมือนแอปได้ แต่ต้อง deploy ขึ้นเซิร์ฟเวอร์ที่มี HTTPS ก่อน มือถือจึงจะเข้าถึงได้ เมื่อไม่มีเน็ตยังเปิดแอป ดูข้อมูลที่โหลดไว้ และบันทึกมื้อใหม่ได้ มื้อจะถูกส่งเองเมื่อเปิดแอปตอนมีเน็ต

## CI

`.github/workflows/ci.yml` รันตรวจ type ทดสอบ (ทั้ง PGlite และ Postgres จริง) และ build ทุกครั้งที่ push เข้า `main` หรือเปิด PR

## โครงสร้าง

- `src/shared/` — กฎตรวจข้อมูล (zod) และสูตรคำนวณชุดเดียว ใช้ร่วมกันทั้งหน้าเว็บและ API
- `src/server/` — API (Hono) และฐานข้อมูล (Drizzle + Postgres) `index.ts` ใช้ในเครื่อง `vercel.ts` ใช้บน Vercel
- `src/client/` — หน้าเว็บ (React + Vite)
- `tests/` — ทดสอบสูตรคำนวณและ API

## หลักการสำคัญ

- หน้าเว็บคำนวณเพื่อแสดงตัวอย่างเท่านั้น ค่าที่บันทึกจริง server คำนวณใหม่เสมอ
- ข้อมูลทุกอย่างผูกกับผู้ใช้ แก้หรือลบของคนอื่นจะได้ 404
- วันที่ทุกชนิดเป็นวันตามเครื่องผู้ใช้ (`YYYY-MM-DD`) ส่วนโควตา AI รายวันนับตาม `APP_TIMEZONE`
- น้ำหนักปัจจุบันคือรายการน้ำหนักล่าสุด ไม่เก็บซ้ำในโปรไฟล์
- ฐานข้อมูลอาหารเริ่มต้น (`src/server/db/foods-seed.ts`): วัตถุดิบ 28 รายการตรวจกับ USDA FoodData Central แล้ว เมนูไทยและเครื่องดื่ม 56 จาก 72 รายการเทียบกับฐานข้อมูลของกรมอนามัย มหิดล หรือ USDA แล้ว อีก 16 รายการและน้ำหนักต่อจานส่วนใหญ่ยังเป็นค่าโดยประมาณ
