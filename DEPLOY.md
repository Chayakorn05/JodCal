# Deploy JodCal

JodCal เป็นเซิร์ฟเวอร์ Node ตัวเดียวที่เสิร์ฟทั้งหน้าเว็บและ API ข้อมูลทั้งหมดอยู่ในโฟลเดอร์เดียว (`/data` ใน container):

- `jodcal.db` — ฐานข้อมูล SQLite
- `uploads/` — รูปอาหาร
- `vapid.json` — กุญแจสำหรับส่งแจ้งเตือน สร้างเองครั้งแรก ถ้าหาย ผู้ใช้ต้องเปิดหน้าบัญชีอีกครั้งจึงจะได้รับแจ้งเตือนต่อ
- `backups/` — ไฟล์สำรอง (ถ้าใช้ค่าเริ่มต้น)

ที่ deploy จึงต้อง **เก็บไฟล์ถาวรได้** (volume / disk ที่ไม่หายเมื่อรีสตาร์ต) และต้องมี **HTTPS** เพราะ cookie ล็อกอินในโหมดใช้งานจริงส่งเฉพาะผ่าน HTTPS และมือถือต้องใช้ HTTPS เพื่อเพิ่มลงหน้าจอโฮม

## แบบที่ 1: เครื่องเซิร์ฟเวอร์ของตัวเอง (VPS) ด้วย Docker Compose

เหมาะที่สุดตอนนี้: ได้ HTTPS อัตโนมัติจาก Caddy และข้อมูลอยู่ใน Docker volume

**เตรียม**
1. เครื่อง Linux ที่ติดตั้ง Docker แล้ว และเปิดพอร์ต 80 กับ 443
2. ชี้ DNS ของโดเมน (เช่น `jodcal.example.com`) มาที่ IP ของเครื่อง ต้องชี้เสร็จก่อนเริ่ม ไม่อย่างนั้น Caddy ขอใบรับรอง HTTPS ไม่ได้

**ติดตั้ง**
```bash
git clone https://github.com/Chayakorn05/JodCal.git
cd JodCal
cp .env.example .env
```
แก้ `.env`: ใส่ `DOMAIN=jodcal.example.com` และค่า `AI_*` ถ้าต้องการสแกนอาหาร (ค่า `API_PORT`, `DATA_DIR`, `APP_ORIGIN`, `TRUST_PROXY` ไม่ต้องแก้ compose ตั้งให้เอง)

```bash
docker compose up -d --build
```

**ตรวจว่าใช้ได้**
```bash
docker compose ps
```
- `app` ต้องขึ้นว่า `healthy`
- เปิด `https://<โดเมน>` แล้วสมัครบัญชีได้
- `docker compose logs app` ต้องไม่มีคำว่า `(ยังไม่ได้ตั้งค่า AI)` ถ้าตั้งค่า AI ไว้

**อัปเดตเป็นเวอร์ชันใหม่**
```bash
git pull
docker compose up -d --build
```
migration ของฐานข้อมูลรันเองตอนเริ่ม ควรสำรองข้อมูลก่อนอัปเดตทุกครั้ง

## แบบที่ 2: ผู้ให้บริการที่รัน Docker image ให้ (เช่น Fly.io, Railway, Render)

ใช้ `Dockerfile` ในโปรเจกต์ได้เลย สิ่งที่ต้องตั้งที่ผู้ให้บริการ:

| ค่า | ตั้งเป็น |
|---|---|
| Volume / persistent disk | mount ที่ `/data` (ขาดไม่ได้ ไม่อย่างนั้นข้อมูลหายทุกครั้งที่ deploy) |
| พอร์ตของแอป | `3000` |
| `APP_ORIGIN` | ที่อยู่จริงของเว็บ เช่น `https://jodcal.fly.dev` |
| `TRUST_PROXY` | `1` (ผู้ให้บริการเหล่านี้มี proxy อยู่ข้างหน้า) |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | ใส่เป็น secret ของผู้ให้บริการ ไม่ต้องอัปโหลดไฟล์ `.env` |
| จำนวนเครื่อง | **1 เครื่องเท่านั้น** เพราะ SQLite เป็นไฟล์บน disk เดียว |
| Health check | `GET /api/health` |

คำสั่งและหน้าตั้งค่าของแต่ละเจ้าต่างกันและเปลี่ยนบ่อย ให้ดูคู่มือของผู้ให้บริการประกอบ

## สำรองข้อมูล

`npm run backup` สำรองฐานข้อมูล (ทำได้ขณะระบบทำงาน) และรูปอาหาร ไปที่ `<DATA_DIR>/backups/jodcal-<วันเวลา>/` และเก็บไว้ `BACKUP_KEEP` ชุดล่าสุด (ค่าเริ่มต้น 7)

ใน Docker Compose:
```bash
docker compose exec -T app npm run -s backup
```

ตั้งให้รันทุกวันด้วย cron บนเครื่องเซิร์ฟเวอร์ (`crontab -e`) เช่น ตี 3 ทุกวัน:
```
0 3 * * * cd /path/to/JodCal && docker compose exec -T app npm run -s backup >> backup.log 2>&1
```

ไฟล์สำรองอยู่ใน volume เดียวกับข้อมูลจริง ถ้าดิสก์เสียจะหายไปพร้อมกัน ควรคัดลอกออกไปเก็บที่อื่นเป็นระยะ เช่น
```bash
docker compose cp app:/data/backups ./backups
```

## กู้คืนข้อมูล

1. หยุดแอป
   ```bash
   docker compose stop app
   ```
2. คัดลอกชุดสำรองที่ต้องการกลับเข้า volume ต้องรันเป็น root แล้วคืนสิทธิ์ให้ผู้ใช้ `node` เพราะแอปรันด้วยผู้ใช้นั้น ตัวอย่างนี้ใช้ชุดล่าสุดใน `/data/backups` (volume ชื่อ `jodcal_jodcal-data` เมื่อโฟลเดอร์ชื่อ `JodCal` เช็กชื่อจริงด้วย `docker volume ls`)
   ```bash
   docker run --rm --user root -v jodcal_jodcal-data:/data --entrypoint sh jodcal-app -c '
     b="$(ls -d /data/backups/jodcal-* | tail -1)";
     rm -f /data/jodcal.db-wal /data/jodcal.db-shm;
     cp "$b/jodcal.db" /data/jodcal.db;
     if [ -f "$b/vapid.json" ]; then cp "$b/vapid.json" /data/vapid.json; fi;
     if [ -d "$b/uploads" ]; then rm -rf /data/uploads && cp -r "$b/uploads" /data/; fi;
     chown -R node:node /data'
   ```
   (`jodcal-app` คือชื่อ image ที่ compose สร้าง เช็กด้วย `docker image ls`)
3. เริ่มแอปใหม่ แล้วล็อกอินดูว่าข้อมูลกลับมาครบ
   ```bash
   docker compose start app
   ```

ควรลองกู้คืนบนเครื่องทดสอบสักครั้งก่อนเกิดเหตุจริง

## ข้อจำกัดที่ควรรู้

- **เครื่องเดียวเท่านั้น:** SQLite รองรับผู้ใช้หลักร้อยถึงหลักพันคนบนเครื่องเดียวได้สบาย แต่ขยายเป็นหลายเครื่องไม่ได้
- **บัญชีที่ถูกลบยังอยู่ในไฟล์สำรอง** จนกว่าชุดนั้นจะถูกลบตาม `BACKUP_KEEP` (สำรองวันละครั้งที่ 7 ชุดคือประมาณ 7 วัน) รวมถึงสำเนาที่คัดลอกไปเก็บที่อื่น และถ้ากู้คืนจากชุดเก่า บัญชีที่ลบไปแล้วจะกลับมา ต้องลบซ้ำ
- **`TRUST_PROXY=1` ถือว่ามี proxy ข้างหน้าชั้นเดียว** ถ้ามีมากกว่านั้น (เช่น Cloudflare ซ้อนกับ Caddy) IP ที่ใช้จำกัดการล็อกอินจะเป็นของ proxy ชั้นนอก
