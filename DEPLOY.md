# Deploy JodCal ด้วย Vercel + Supabase

หน้าเว็บและ API อยู่บน Vercel ส่วนฐานข้อมูลและรูปอาหารอยู่บน Supabase ไม่ต้องเปิดคอมทิ้งไว้ และใช้แพ็กเกจฟรีของทั้งสองที่ได้ถ้าใช้กันไม่กี่คน

เมื่อโค้ดเข้า `main` Vercel จะ deploy ให้เอง โดยก่อน build จะรัน `scripts/setup-production.ts` ซึ่งปรับตารางในฐานข้อมูล ใส่ฐานข้อมูลอาหาร สร้างที่เก็บรูปแบบ private และตั้งตัวตั้งเวลาแจ้งเตือน ถ้าขั้นนี้ไม่ผ่าน เว็บเวอร์ชันเดิมจะทำงานต่อ branch อื่นไม่ถูก deploy

## ติดตั้งครั้งแรก

1. **สร้างโปรเจกต์ใน Supabase** region Singapore แพ็กเกจ Free เก็บรหัสผ่านฐานข้อมูลไว้ และปิด Data API เพราะแอปไม่ได้ใช้
2. **สร้างโปรเจกต์ใน Vercel** จาก repo `JodCal` บน GitHub build จะไม่ผ่านจนกว่าจะใส่ค่าในข้อ 3
3. **ใส่ค่า** ที่ Vercel → Settings → Environment Variables เลือก Production

   | ชื่อ | ค่า |
   |---|---|
   | `POSTGRES_URL` | Supabase → Connect → Transaction pooler (พอร์ต 6543) แล้วใส่รหัสผ่านแทน `[YOUR-PASSWORD]` |
   | `SUPABASE_URL` | `https://<รหัสโปรเจกต์>.supabase.co` |
   | `SUPABASE_SECRET_KEY` | Supabase → Settings → API Keys → Secret key |
   | `SIGNUP_CODE` | รหัสเชิญ อย่างน้อย 8 ตัว เดายาก ไม่ตั้งจะ deploy ไม่ผ่าน |
   | `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | ค่าเดียวกับใน `.env` ไม่ตั้งก็ได้ แต่จะสแกนรูปไม่ได้ |

4. **Deploy** โดยรวมโค้ดเข้า `main` หรือกด Redeploy แล้วเปิดที่อยู่ `https://....vercel.app` สมัครด้วยรหัสเชิญ

แพ็กเกจฟรีของ Supabase มีโปรเจกต์ที่ทำงานอยู่ได้ 2 โปรเจกต์ต่อคน นับรวมทุก organization

ถ้าใช้โดเมนของตัวเอง ให้ตั้งเป็นโดเมนหลักของโปรเจกต์ใน Vercel หรือตั้ง `APP_ORIGIN` เป็นที่อยู่จริง แล้ว deploy ใหม่ เว็บรับการบันทึกข้อมูลจากที่อยู่นี้ที่เดียว

## รหัสเชิญ

- คนสมัครใหม่ต้องใส่รหัสนี้ คนที่สมัครไว้แล้วไม่ได้รับผลกระทบ
- เปลี่ยนรหัสหรือปิดรับสมัคร: แก้ `SIGNUP_CODE` ใน Vercel แล้ว Redeploy
- ยังไม่มีระบบลืมรหัสผ่าน ให้ทุกคนเก็บรหัสผ่านไว้ในที่ที่ไม่หาย

## สำรองและกู้คืนข้อมูล

แพ็กเกจฟรีของ Supabase ไม่มีไฟล์สำรองให้ ต้องสำรองเองจากคอม สร้างไฟล์ `.env.backup` (git ไม่เก็บไฟล์นี้) โดยคัดลอกค่าจากหน้า Supabase:

```
POSTGRES_URL_NON_POOLING=   # ปุ่ม Connect → Session pooler แล้วใส่รหัสผ่านฐานข้อมูลแทน [YOUR-PASSWORD]
SUPABASE_URL=               # Settings → Data API
SUPABASE_SECRET_KEY=        # Settings → API Keys → secret key
```

```bash
npm run backup
```

ได้โฟลเดอร์ `backups/jodcal-<เวลา>/` ที่มีข้อมูลทุกบัญชีและรูปอาหาร เก็บไว้ในที่ปลอดภัย เพราะเป็นข้อมูลส่วนตัวและรหัสผ่านที่เข้ารหัสแบบ hash

กู้คืนได้เฉพาะเข้าฐานข้อมูลที่ยังไม่มีผู้ใช้ ให้ deploy กับโปรเจกต์ Supabase ใหม่ก่อน แก้ `.env.backup` ให้ชี้ไปที่นั่น แล้วรัน:

```bash
npm run backup -- --restore backups/jodcal-<เวลา>
```

ทุกคนต้องเข้าสู่ระบบใหม่หลังกู้คืน

## ข้อจำกัดที่ควรรู้

- **พื้นที่ฟรี:** ฐานข้อมูล 500 MB และรูป 1 GB
- **Supabase หยุดโปรเจกต์ฟรีที่ไม่มีการใช้งานประมาณ 7 วัน** ถ้าเกิดขึ้นให้กด Restore ในหน้า Supabase
- **บัญชีที่ถูกลบยังอยู่ในไฟล์สำรอง** จนกว่าจะลบไฟล์นั้น ถ้ากู้คืนจากชุดเก่า ต้องลบบัญชีนั้นซ้ำ
- **แจ้งเตือนมื้ออาหาร:** `pg_cron` ใน Supabase เรียก `/api/cron/reminders` ทุกนาทีเมื่อมีคนเปิดแจ้งเตือนไว้ ถ้าไม่มาให้ดูตาราง `cron.job_run_details` และ `net._http_response`
