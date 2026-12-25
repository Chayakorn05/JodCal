import { call, expect, manualMeal, startWithAccount, summary, test, today } from "./helpers";
import type { Page } from "@playwright/test";

const PHONE = { width: 390, height: 844 };

/** เซิร์ฟเวอร์เทสต์ปิด AI ไว้ จึงตอบแทนที่หน้าเว็บ */
async function fakeAi(page: Page, portion: { name: string; kcal: number }, wait?: Promise<void>) {
  await page.route("**/api/auth/me", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), aiEnabled: true } });
  });
  await page.route("**/api/ai/quota", (route) => route.fulfill({ json: { limit: 50, used: 0, remaining: 50 } }));
  await page.route("**/api/ai/portion", async (route) => {
    await wait;
    await route.fulfill({
      json: {
        ingredient: { name: portion.name, amount: 300, refAmount: 100, unit: "g", ref: { kcal: portion.kcal, carbG: 20, sugarG: 2, proteinG: 8, fatG: 5 }, source: "ai-estimate", foodId: null, serving: null },
        quotaRemaining: 49,
      },
    });
  });
}

const withNutrients = (name: string, n: { kcal: number; sugarG?: number; proteinG?: number }, date = today()) => {
  const meal = manualMeal(name, n.kcal, date);
  return { ...meal, ingredients: [{ ...meal.ingredients[0], ref: { kcal: n.kcal, carbG: 60, sugarG: n.sugarG ?? 0, proteinG: n.proteinG ?? 0, fatG: 5 } }] };
};

test("บันทึกด่วน: AI เดาแคลอรีจากชื่อ บันทึกพร้อมสารอาหาร แต่แก้ตัวเลขแล้วเก็บเฉพาะพลังงาน", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await fakeAi(page, { name: "ข้าวหน้าปลาไหล", kcal: 180 });
  await startWithAccount(page, "log");
  const ask = page.getByRole("button", { name: "ไม่รู้แคลอรี ให้ AI เดาจากชื่อ" });
  const name = page.getByRole("textbox", { name: "ชื่ออาหาร" });
  const kcal = page.getByRole("spinbutton", { name: "พลังงาน (kcal)" });
  await expect(ask).toBeDisabled();

  await name.fill("ข้าวหน้าปลาไหล");
  await ask.click();
  await expect(kcal).toHaveValue("540");
  await expect(page.getByText("AI เดาให้: ประมาณ 300 g · คาร์บ 60 · โปรตีน 24 · ไขมัน 15 g")).toBeVisible();
  await page.screenshot({ path: "test-results/quick-ai.png" });
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByText('บันทึก "ข้าวหน้าปลาไหล" 540 kcal')).toBeVisible();

  await name.fill("ข้าวหน้าปลาไหล");
  await ask.click();
  await expect(kcal).toHaveValue("540");
  await kcal.fill("700");
  await expect(page.getByText("AI เดาให้")).toBeHidden();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByText('บันทึก "ข้าวหน้าปลาไหล" 700 kcal')).toBeVisible();

  const totals = (await summary(page)).meals.map((m) => m.totals as { kcal: number; proteinG?: number });
  expect(totals.map((t) => [t.kcal, t.proteinG]).sort()).toEqual([[540, 24], [700, 0]]);
});

test("บันทึกด่วน: คำตอบ AI ที่มาช้าไม่ทับตัวเลขที่พิมพ์เอง และบันทึกได้ระหว่างรอ", async ({ page }) => {
  let finish = () => {};
  await fakeAi(page, { name: "ข้าวแกง", kcal: 180 }, new Promise<void>((resolve) => (finish = resolve)));
  await startWithAccount(page, "log");
  await page.getByRole("textbox", { name: "ชื่ออาหาร" }).fill("ข้าวแกง");
  await page.getByRole("button", { name: "ไม่รู้แคลอรี ให้ AI เดาจากชื่อ" }).click();
  await expect(page.getByRole("button", { name: "AI กำลังเดา…" })).toBeDisabled();
  const kcal = page.getByRole("spinbutton", { name: "พลังงาน (kcal)" });
  await kcal.fill("450");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByText('บันทึก "ข้าวแกง" 450 kcal')).toBeVisible();
  const answered = page.waitForResponse("**/api/ai/portion");
  finish();
  await answered;
  await expect(page.getByRole("button", { name: "ไม่รู้แคลอรี ให้ AI เดาจากชื่อ" })).toBeVisible();
  await expect(kcal).toHaveValue("");
});

test("หน้าแรกบอกว่าน้ำตาลเกินเกณฑ์ไหม และมาจากอะไร", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await startWithAccount(page);
  await call(page, "PUT", "/goals", { source: "custom", mode: "maintain", activity: "moderate", targetWeightKg: null, kcal: 2000 });
  await call(page, "POST", "/meals", withNutrients("กล้วยหอม", { kcal: 107, sugarG: 15 }));
  await page.reload();
  const block = page.locator(".sugar-block");
  await expect(block).toContainText("น้ำตาล 15 g · แนะนำไม่เกิน 50 g");
  await expect(block).not.toContainText("เกิน 0");
  await expect(block).not.toContainText("WHO");
  await call(page, "POST", "/meals", withNutrients("ชาไทยเย็น", { kcal: 300, sugarG: 48 }));
  await page.reload();
  await expect(block).toContainText("เกิน 13 g");
  await expect(block).toContainText("มาจาก ชาไทยเย็น 48 g · กล้วยหอม 15 g");
  await expect(block).toContainText("WHO");
  await block.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/sugar.png", animations: "disabled" });
});

test("ตั้งโปรตีน คาร์บ ไขมันเอง แล้วเห็นในกราฟโปรตีน", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await startWithAccount(page, "account");
  await page.getByRole("button", { name: /เป้าหมาย/ }).first().click();
  await page.getByRole("radio", { name: "กรอกเอง" }).click();
  await page.getByLabel("เป้าหมายพลังงานต่อวัน (kcal)").fill("2400");
  await page.getByLabel("ตั้งคาร์บ โปรตีน และไขมันเอง").check();
  await page.getByLabel("โปรตีน (g)").fill("180");
  await expect(page.getByText("ต้องใกล้เป้า 2,400 kcal จึงจะบันทึกได้")).toBeVisible();
  await page.getByRole("button", { name: "บันทึกเป้าหมาย" }).click();
  await expect(page.getByText("รวมกันแล้วไม่ใกล้เป้าหมายพลังงาน")).toBeVisible();
  await page.getByRole("button", { name: "ปรับคาร์บให้พอดี" }).click();
  await expect(page.getByLabel("คาร์บ (g)")).toHaveValue("240");
  await expect(page.getByText("ใกล้เป้าพลังงานแล้ว")).toBeVisible();
  await expect(page.getByText("รวมกันแล้วไม่ใกล้เป้าหมายพลังงาน")).toBeHidden();
  await page.screenshot({ path: "test-results/own-macros.png", fullPage: true });
  await page.getByRole("button", { name: "บันทึกเป้าหมาย" }).click();
  await expect(page.getByText("บันทึกเป้าหมายแล้ว")).toBeVisible();
  const me = await call<{ goal: object }>(page, "GET", "/auth/me");
  expect(me.goal).toMatchObject({ kcal: 2400, carbG: 240, proteinG: 180, fatG: 80, settings: { customMacros: true } });

  for (const [i, proteinG] of [190, 120, 0, 150].entries()) await call(page, "POST", "/meals", withNutrients("มื้อ", { kcal: 900, proteinG }, today(-i)));
  await page.goto("/#/progress");
  await page.getByRole("tab", { name: "โปรตีน" }).click();
  await expect(page.getByRole("img", { name: /กราฟแท่งโปรตีนที่กินต่อวัน/ })).toBeVisible();
  await expect(page.locator(".chart .bar.proteinG")).toHaveCount(3);
  await expect(page.locator(".chart .bar.over")).toHaveCount(0);
  await expect(page.getByText("เป้า 180", { exact: true })).toBeVisible();
  await page.locator(".week-avg").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/protein-chart.png", animations: "disabled" });
  await page.getByRole("tab", { name: "90 วัน" }).click();
  await expect(page.getByRole("img", { name: /โปรตีนที่กินเฉลี่ยต่อวัน รายสัปดาห์/ })).toBeVisible();
});
