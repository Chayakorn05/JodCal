import { randomInt, randomUUID } from "node:crypto";
import { test as base, expect, type Page } from "@playwright/test";

export { expect };
export const PASSWORD = "e2e-password-1";

interface Fixtures {
  /** ข้อความใน console ที่เทสต์นั้นตั้งใจให้เกิด เช่น 401 ตอนรหัสผ่านผิด */
  allowErrors: RegExp[];
  health: void;
}

/** ทุกเทสต์ตรวจเพิ่มให้เองว่าไม่มี error ใน console และหน้าไม่ล้นจอ */
export const test = base.extend<Fixtures>({
  allowErrors: [[], { option: true }],
  extraHTTPHeaders: async ({}, use) => {
    await use({ "x-forwarded-for": `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}` });
  },
  health: [
    async ({ page, allowErrors }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(`${m.text()} (${m.location().url})`);
      });
      await use();
      expect(errors.filter((e) => !allowErrors.some((r) => r.test(e)))).toEqual([]);
      await expectHealthyLayout(page);
    },
    { auto: true },
  ],
});

/** ไม่ล้นจอแนวนอน และพื้นสว่างแม้เครื่องตั้งโหมดมืด */
export async function expectHealthyLayout(page: Page) {
  const r = await page.evaluate(() => {
    const rgb = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g)!.map(Number);
    return { overflow: document.documentElement.scrollWidth - window.innerWidth, light: Math.min(rgb[0], rgb[1], rgb[2]), alpha: rgb[3] ?? 1 };
  });
  expect(r.overflow, "หน้าล้นจอแนวนอน").toBeLessThanOrEqual(0);
  expect(r.alpha === 0 ? 255 : r.light, "พื้นหลังต้องสว่าง").toBeGreaterThan(200);
}

/** เรียก API ในนามผู้ใช้ของหน้านี้ (ใช้ cookie ร่วมกับเบราว์เซอร์) */
export async function call<T = unknown>(page: Page, method: string, url: string, data?: unknown): Promise<T> {
  const origin = test.info().project.use.baseURL!;
  const res = await page.request.fetch(`${origin}/api${url}`, { method, data, headers: { origin } });
  expect(res.ok(), `${method} ${url} → ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

export const newEmail = () => `e2e-${randomUUID()}@example.test`;

/** สร้างบัญชีใหม่ที่กรอกข้อมูลร่างกายแล้ว และเปิดหน้าแรก */
export async function startWithAccount(page: Page, hash = "home") {
  const email = newEmail();
  await call(page, "POST", "/auth/register", { email, password: PASSWORD, name: "ทดสอบ" });
  await call(page, "PUT", "/profile", { name: "ทดสอบ", sex: "male", age: 30, heightCm: 175 });
  await call(page, "PUT", "/weight-logs", { date: today(), weightKg: 70 });
  await call(page, "PUT", "/goals", { source: "suggested", mode: "maintain", activity: "moderate", targetWeightKg: null });
  await page.goto(`/#/${hash}`);
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
  return { email };
}

/** วันที่ตามเวลาไทย ตรงกับ timezoneId ของเบราว์เซอร์ */
export function today(offset = 0): string {
  return new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
}

export const manualMeal = (name: string, kcal: number, date = today(), mealType = "lunch") => ({
  name,
  mealType,
  date,
  imageId: null,
  ingredients: [
    {
      name,
      amount: 1,
      refAmount: 1,
      unit: "serving",
      ref: { kcal, carbG: null, sugarG: null, proteinG: null, fatG: null },
      source: "manual",
      foodId: null,
    },
  ],
});

export const summary = (page: Page, date = today()) =>
  call<{ meals: { id: string; name: string; imageId: string | null; mealType: string; totals: { kcal: number } }[]; exercises: { kcal: number; minutes: number }[] }>(
    page,
    "GET",
    `/summary/daily?date=${date}`,
  );

/** ค้นหาแล้วเพิ่มอาหารลงในฟอร์มละเอียด */
export async function addFood(page: Page, query: string, name = query) {
  await page.getByRole("textbox", { name: /ค้นหาอาหารเพื่อเพิ่มส่วนประกอบ|เพิ่มส่วนประกอบอีก/ }).fill(query);
  await page.getByRole("button", { name: `เพิ่ม ${name}`, exact: true }).click();
}

export const confirmDialog = (page: Page, action: string) => page.locator("dialog.confirm").getByRole("button", { name: action, exact: true }).click();
