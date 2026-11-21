# ---------- build: ติดตั้งทุกแพ็กเกจ แล้ว build หน้าเว็บ ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
# better-sqlite3 อาจต้องคอมไพล์เองเมื่อไม่มีไฟล์สำเร็จรูปสำหรับเวอร์ชัน Node นี้ (เครื่องมือนี้อยู่แค่ใน stage build)
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# ---------- run: เฉพาะสิ่งที่ต้องใช้ตอนทำงาน ----------
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    DATA_DIR=/data \
    API_PORT=3000
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY src ./src
COPY drizzle ./drizzle
COPY scripts ./scripts
# ฐานข้อมูลและรูปอาหารอยู่ใน /data ต้อง mount เป็น volume ไม่อย่างนั้นข้อมูลหายเมื่อสร้าง container ใหม่
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "--import", "tsx", "src/server/index.ts"]
