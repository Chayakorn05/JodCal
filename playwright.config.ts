import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT) || 4199;

/** เทสต์หน้าเว็บด้วยเบราว์เซอร์จริง กับเซิร์ฟเวอร์ในเครื่องที่ใช้ฐานข้อมูลเปล่า (ดู e2e/server.ts) */
export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: Boolean(process.env.CI),
  // ไม่ลองซ้ำ: เทสต์ที่ผ่านบ้างไม่ผ่านบ้างต้องถูกแก้ ไม่ใช่ถูกซ่อน
  retries: 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    // ในเครื่องใช้ Chrome ที่ติดตั้งอยู่แล้ว ส่วน CI ใช้ Chromium ของ Playwright
    channel: process.env.CI ? undefined : "chrome",
    viewport: { width: 360, height: 740 },
    hasTouch: true,
    isMobile: true,
    locale: "th-TH",
    timezoneId: "Asia/Bangkok",
    // แอปต้องเป็นพื้นสว่างเสมอ จึงทดสอบกับเครื่องที่ตั้งโหมดมืดทุกข้อ
    colorScheme: "dark",
    // service worker ทำให้ page.route ดักคำขอไม่ได้ เปิดเฉพาะใน offline.spec.ts
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run build && npx tsx e2e/server.ts",
    url: `http://localhost:${PORT}/api/health`,
    env: { E2E_PORT: String(PORT) },
    timeout: 90_000,
    reuseExistingServer: false,
  },
});
