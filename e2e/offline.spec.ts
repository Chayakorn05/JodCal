import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { addFood, expect, startWithAccount, summary, test, today } from "./helpers";

test.use({ serviceWorkers: "allow", allowErrors: [/Failed to load resource|Failed to fetch|ERR_/] });

/** รอจน service worker เก็บไฟล์ครบและคุมหน้านี้แล้ว */
const offlineReady = (page: Page) => page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
const storedKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("jodcal:")));

async function quickAdd(page: Page, name: string, kcal: number) {
  await page.getByRole("textbox", { name: "ชื่ออาหาร" }).fill(name);
  await page.getByLabel("พลังงาน (kcal)").fill(String(kcal));
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
}

test("ไม่มีเน็ต: เปิดแอปได้ ค้นหาอาหารได้ บันทึกมื้อแล้วส่งเองครั้งเดียวเมื่อเน็ตกลับมา", async ({ page, context }) => {
  await startWithAccount(page);
  await offlineReady(page);
  await expect.poll(() => storedKeys(page), { timeout: 10_000 }).toContain("jodcal:get:/foods");

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
  await expect(page.getByText(/ไม่มีเน็ต กำลังแสดงข้อมูล/)).toBeVisible();

  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  await page.getByRole("button", { name: "ค้นหาอาหาร" }).click();
  await addFood(page, "ข้าวมันไก่");
  await page.getByRole("button", { name: "บันทึกมื้อนี้" }).click();
  await expect(page.getByText(/รอส่ง 1 มื้อ \(ข้าวมันไก่\)/)).toBeVisible();
  await page.goto("/#/log");
  await quickAdd(page, "กล้วย", 90);
  await expect(page.getByText(/เก็บ "กล้วย" ไว้ในเครื่องแล้ว/)).toBeVisible();
  // ปิดแล้วเปิดแอปใหม่ มื้อที่รอส่งต้องยังอยู่
  await page.reload();
  await expect(page.getByText(/รอส่ง 2 มื้อ/)).toBeVisible();
  await page.waitForTimeout(700);
  await page.screenshot({ path: "test-results/offline.png" });

  await context.setOffline(false);
  await expect(page.getByText(/รอส่ง/)).toHaveCount(0);
  await expect(page.getByText(/ไม่มีเน็ต กำลังแสดงข้อมูล/)).toHaveCount(0);
  expect((await summary(page)).meals.map((m) => m.name).sort()).toEqual(["กล้วย", "ข้าวมันไก่"]);
});

test("เน็ตหลุดหลังเซิร์ฟเวอร์บันทึกแล้วแต่คำตอบมาไม่ถึง: ส่งซ้ำแล้วได้มื้อเดียว", async ({ page }) => {
  await startWithAccount(page, "log");
  let attempts = 0;
  await page.route("**/api/meals", async (route) => {
    attempts++;
    await route.fetch();
    await route.abort();
  });
  await quickAdd(page, "โจ๊ก", 250);
  await expect(page.getByText(/รอส่ง 1 มื้อ/)).toBeVisible();
  expect((await summary(page)).meals).toHaveLength(1);
  await page.unroute("**/api/meals");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText(/รอส่ง/)).toHaveCount(0);
  expect(attempts).toBeGreaterThan(0);
  expect((await summary(page)).meals).toHaveLength(1);
});

test("เซิร์ฟเวอร์ไม่รับมื้อที่รอส่ง: บอกเหตุผลและให้ลบได้ ไม่วนส่งไม่รู้จบ", async ({ page }) => {
  await startWithAccount(page, "log");
  await page.route("**/api/meals", (route) => route.abort());
  await quickAdd(page, "โจ๊ก", 250);
  await expect(page.getByText(/รอส่ง 1 มื้อ/)).toBeVisible();
  await page.unroute("**/api/meals");
  await page.route("**/api/meals", (route) => route.fulfill({ status: 400, json: { error: { code: "invalid", message: "วันที่ไม่ถูกต้อง" } } }));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText(/ส่งมื้อ "โจ๊ก" ไม่ได้: วันที่ไม่ถูกต้อง/)).toBeVisible();
  await page.getByRole("button", { name: "ลบมื้อนี้" }).click();
  await expect(page.getByText(/ส่งมื้อ "โจ๊ก" ไม่ได้/)).toHaveCount(0);
});

test("ฟอร์มที่กรอกค้างไม่หายเมื่อปิดแอป และหายเมื่อบันทึกแล้ว", async ({ page }) => {
  await startWithAccount(page);
  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  await page.getByRole("button", { name: "ค้นหาอาหาร" }).click();
  await page.getByLabel("บันทึกของวันที่").fill(today(-1));
  await addFood(page, "ข้าวมันไก่");
  await page.getByPlaceholder("เช่น ข้าวมันไก่ (เว้นว่างได้)").fill("มื้อค้าง");
  await page.reload();
  await expect(page.getByText("มีมื้อที่ยังกรอกไม่เสร็จ")).toBeVisible();
  await page.waitForTimeout(700);
  await page.screenshot({ path: "test-results/draft.png" });
  await page.getByRole("button", { name: "ทำต่อ" }).click();
  await expect(page.getByPlaceholder("เช่น ข้าวมันไก่ (เว้นว่างได้)")).toHaveValue("มื้อค้าง");
  await page.getByRole("button", { name: "บันทึกมื้อนี้" }).click();
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
  await expect.poll(async () => (await summary(page, today(-1))).meals.map((m) => m.name)).toEqual(["มื้อค้าง"]);
  await page.goto("/#/log");
  await expect(page.getByRole("heading", { name: "บันทึกด่วน" })).toBeVisible();
  await expect(page.getByText("มีมื้อที่ยังกรอกไม่เสร็จ")).toHaveCount(0);
});

test("ออกจากระบบแล้วไม่เหลือข้อมูลในเครื่อง และเตือนก่อนถ้ามีมื้อที่ยังไม่ส่ง", async ({ page }) => {
  await startWithAccount(page, "log");
  await page.route("**/api/meals", (route) => route.abort());
  await quickAdd(page, "โจ๊ก", 250);
  await expect(page.getByText(/รอส่ง 1 มื้อ/)).toBeVisible();
  await page.goto("/#/account");
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page.getByText(/ยังมี 1 มื้อที่ไม่ได้ส่ง/)).toBeVisible();
  await page.locator("dialog.confirm").getByRole("button", { name: "ออกจากระบบ", exact: true }).click();
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  expect(await storedKeys(page)).toEqual([]);
});

test("มีเวอร์ชันใหม่: หน้าที่เปิดค้างมีปุ่มอัปเดต และเปิดใหม่ได้เวอร์ชันใหม่ทันที", async ({ page }) => {
  // จำลองเว็บสองเวอร์ชันจาก dist: v2 เปลี่ยนชื่อไฟล์หลักเหมือน build ใหม่จริง
  const root = mkdtempSync(path.join(tmpdir(), "jodcal-versions-"));
  const v1 = path.join(root, "v1");
  const v2 = path.join(root, "v2");
  cpSync("dist", v1, { recursive: true });
  cpSync("dist", v2, { recursive: true });
  const entry = readFileSync("dist/index.html", "utf8").match(/assets\/(index-[^"]+\.js)/)![1];
  // build จริงเปลี่ยนชื่อทุกไฟล์ที่อ้างถึงไฟล์หลักด้วย ถ้าเปลี่ยนแค่ไฟล์หลักจะได้ React สองชุดปนกัน
  const next = (n: string) => n.replace(/\.js$/, "NEXT.js");
  const scripts = readdirSync(path.join(v2, "assets")).filter((n) => n.endsWith(".js") && !n.startsWith("esm-"));
  for (const n of scripts) renameSync(path.join(v2, "assets", n), path.join(v2, "assets", next(n)));
  for (const f of ["index.html", "sw.js", ...scripts.map((n) => `assets/${next(n)}`)]) {
    const file = path.join(v2, f);
    const text = scripts.reduce((t, n) => t.replaceAll(n, next(n)), readFileSync(file, "utf8"));
    writeFileSync(file, text.replace(/"version":"\w+"/, '"version":"next"'));
  }
  let current = v1;
  const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".svg": "image/svg+xml" };
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost").pathname;
    if (url.startsWith("/api")) return res.writeHead(401, { "content-type": "application/json" }).end('{"error":{"code":"unauthorized","message":"-"}}');
    const file = path.join(current, url === "/" ? "index.html" : url);
    try {
      const body = readFileSync(file);
      res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const running = () => page.evaluate(() => document.querySelector<HTMLScriptElement>('script[type="module"][src]')!.src.split("/").pop()).catch(() => null);
  const update = page.getByRole("button", { name: "อัปเดต", exact: true });
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await offlineReady(page);
    expect(await running()).toBe(entry);
    await expect(update).toHaveCount(0);

    // หน้าเปิดค้าง: กลับมาดูแล้วเจอปุ่ม กดแล้วได้เวอร์ชันใหม่
    current = v2;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(update).toBeVisible();
    await update.click();
    await expect.poll(running).toBe(next(entry));
    await expect(update).toHaveCount(0);

    // เปิดใหม่ตามปกติ: ได้เวอร์ชันล่าสุดเลยโดยไม่ต้องกดอะไร และไม่มีปุ่มค้าง
    current = v1;
    await page.reload();
    expect(await running()).toBe(entry);
    await page.waitForTimeout(1000);
    await expect(update).toHaveCount(0);
    await expect.poll(() => page.evaluate(async () => (await caches.keys()).length)).toBe(1);
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
