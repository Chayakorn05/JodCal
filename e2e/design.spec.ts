import { call, expect, manualMeal, startWithAccount, summary, test, today } from "./helpers";
import type { Page } from "@playwright/test";

// จุดที่การรีวิว UX/UI เจอ: แต่ละเทสต์กันไม่ให้ปัญหาเดิมกลับมา

for (const size of [{ width: 360, height: 640 }, { width: 390, height: 844 }])
  test(`กดค้นหาอาหารแล้วเห็นช่องค้นหาทันที ไม่อยู่ใต้แถบบันทึก (${size.width}x${size.height})`, async ({ page }) => {
    await page.setViewportSize(size);
    await startWithAccount(page, "log");
    // มีมื้อค้างด้วย ซึ่งดันฟอร์มลงไปอีก
    await page.getByRole("button", { name: "ค้นหาอาหาร" }).click();
    await page.getByLabel("ค้นหาอาหารเพื่อเพิ่มส่วนประกอบ").fill("ไข่ต้ม");
    await page.getByRole("button", { name: "เพิ่ม ไข่ต้ม", exact: true }).click();
    await page.goto("/#/home");
    await page.goto("/#/log");
    await page.reload();
    await expect(page.getByText("มีมื้อที่ยังกรอกไม่เสร็จ")).toBeVisible();
    await page.getByRole("button", { name: "ค้นหาอาหาร" }).click();

    const box = page.getByLabel("ค้นหาอาหารเพื่อเพิ่มส่วนประกอบ");
    await expect(box).toBeFocused();
    await expect(box).toBeInViewport({ ratio: 1 });
    const bar = (await page.locator(".builder-bar").boundingBox())!;
    const input = (await box.boundingBox())!;
    expect(input.y + input.height).toBeLessThan(bar.y);
    expect(bar.height, "แถบบันทึกต้องเตี้ย").toBeLessThanOrEqual(80);
    await page.screenshot({ path: `test-results/design-search-${size.width}.png` });
  });

test("ปุ่มลัดหน้าบันทึกเรียงและใช้สีตรงกับแผงปุ่มบวก และบาร์โค้ดไม่ปนกับการวิเคราะห์รูป", async ({ page }) => {
  await startWithAccount(page, "log");
  await expect(page.getByRole("button", { name: "บาร์โค้ด", exact: true })).toBeVisible();
  await expect(page.locator(".shortcut").first()).toBeVisible();
  const read = (selector: string) =>
    page.locator(selector).evaluateAll((els) => els.slice(0, 3).map((e) => [e.textContent!.trim(), getComputedStyle(e).backgroundColor]));
  const shortcuts = await read(".shortcut");
  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  await expect(page.locator(".add-grid")).toBeVisible();
  const sheet = await read(".add-grid > *");
  expect(shortcuts.slice(1)).toEqual(sheet.slice(1));
  expect(shortcuts[0][1]).toBe(sheet[0][1]);
});

test("หน้าแรก: เพิ่มเข้ามื้อที่มีรายการแล้วได้ และปุ่มแก้ไข/ลบกดไม่พลาด", async ({ page }) => {
  await startWithAccount(page);
  await call(page, "POST", "/meals", manualMeal("ข้าวเหนียวหมูปิ้งกับน้ำเต้าหู้ร้อนใส่เครื่อง", 520, today(), "breakfast"));
  await page.reload();
  const [edit, remove] = await Promise.all(["แก้ไข", "ลบ"].map(async (n) => (await page.getByRole("button", { name: new RegExp(`^${n} ข้าวเหนียว`) }).boundingBox())!));
  for (const b of [edit, remove]) expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
  expect(remove.x - (edit.x + edit.width)).toBeGreaterThanOrEqual(8);

  await page.getByRole("button", { name: "เพิ่มมื้อเช้า" }).click();
  await page.getByRole("button", { name: "บันทึกด่วน" }).click();
  await page.getByRole("textbox", { name: "ชื่ออาหาร" }).fill("กล้วยหอม");
  await page.getByRole("spinbutton", { name: "พลังงาน (kcal)" }).fill("105");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByText('บันทึก "กล้วยหอม" 105 kcal')).toBeVisible();
  expect((await summary(page)).meals.map((m) => m.mealType)).toEqual(["breakfast", "breakfast"]);
});

test("สีโปรตีนต้องไม่ใกล้สีเตือน", async ({ page }) => {
  await startWithAccount(page);
  const hues = await page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    return ["--protein", "--danger"].map((name) => {
      const [r, g, b] = css.getPropertyValue(name).trim().match(/[0-9a-f]{2}/gi)!.map((x) => parseInt(x, 16));
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      const h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d;
      return (h * 60 + 360) % 360;
    });
  });
  const gap = Math.abs(hues[0] - hues[1]);
  expect(Math.min(gap, 360 - gap)).toBeGreaterThan(60);
});

const PHONE = { width: 390, height: 844 };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const aiItem = (name: string) => ({
  name,
  amount: 100,
  refAmount: 100,
  unit: "g",
  ref: { kcal: 200, carbG: 10, sugarG: 1, proteinG: 5, fatG: 3 },
  source: "ai-estimate",
  foodId: null,
  serving: null,
});

/** เซิร์ฟเวอร์เทสต์ปิด AI ไว้ จึงตอบแทนที่หน้าเว็บ */
async function fakeAi(page: Page) {
  await page.route("**/api/auth/me", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), aiEnabled: true } });
  });
  await page.route("**/api/ai/quota", (route) => route.fulfill({ json: { limit: 50, used: 0, remaining: 50 } }));
}

test("ระหว่าง AI วิเคราะห์เปลี่ยนรูปไม่ได้ และอาหารที่เพิ่มเองระหว่างรอไม่หาย", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await fakeAi(page);
  let finish = () => {};
  const waiting = new Promise<void>((resolve) => (finish = resolve));
  await page.route("**/api/ai/analyze", async (route) => {
    await waiting;
    await route.fulfill({ json: { dishName: "ข้าวไข่เจียว", ingredients: [aiItem("ข้าวสวยร้อน")], quotaRemaining: 49, scanId: null } });
  });
  await startWithAccount(page);
  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  await page.locator("dialog.sheet input[type=file]").last().setInputFiles({ name: "meal.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByText("กำลังวิเคราะห์รูป…")).toBeVisible();
  const files = page.locator(".photo-actions input[type=file]");
  for (const input of await files.all()) await expect(input).toBeDisabled();
  await expect(page.getByRole("button", { name: "เอารูปออก" })).toBeDisabled();

  await page.getByLabel("ค้นหาอาหารเพื่อเพิ่มส่วนประกอบ").fill("ไข่ต้ม");
  await page.getByRole("button", { name: "เพิ่ม ไข่ต้ม", exact: true }).click();
  finish();
  await expect(page.getByText(/AI เจอ 1 อย่าง/)).toBeVisible();
  const names = await page.getByLabel("ชื่อส่วนประกอบ").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  expect(names).toEqual(["ข้าวสวยร้อน", "ไข่ต้ม"]);
  await expect(page.getByRole("button", { name: "เอารูปออก" })).toBeEnabled();
});

test("ผล AI ในบันทึกด่วนเลื่อนขึ้นมาให้เห็นครบ ไม่อยู่ใต้เมนูล่าง", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await fakeAi(page);
  await page.route("**/api/ai/portion", (route) => route.fulfill({ json: { ingredient: aiItem("ข้าวหน้าปลาไหล"), quotaRemaining: 49 } }));
  await startWithAccount(page, "log");
  await page.getByRole("textbox", { name: "ชื่ออาหาร" }).fill("ข้าวหน้าปลาไหล");
  await page.getByRole("button", { name: "ไม่รู้แคลอรี ให้ AI เดาจากชื่อ" }).click();
  const result = page.getByText(/AI เดาให้/);
  await expect(result).toBeVisible();
  const top = (await page.locator(".tab-add").boundingBox())!.y;
  await expect.poll(async () => (await result.boundingBox())!.y + (await result.boundingBox())!.height).toBeLessThanOrEqual(top);
  await expect(page.getByRole("textbox", { name: "ชื่ออาหาร" })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "test-results/design-quick-ai.png" });
});

test("ปุ่มบันทึกออกกำลังกายเห็นตั้งแต่เปิดหน้า และบอกพลังงานที่จะบันทึก", async ({ page }) => {
  await startWithAccount(page, "log?tab=exercise");
  const save = page.getByRole("button", { name: "บันทึก", exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  const box = (await save.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual((await page.locator(".tab-add").boundingBox())!.y);
  await page.getByRole("radio", { name: "วิ่ง", exact: true }).click();
  await expect(page.locator(".builder-bar")).toContainText("ประมาณจากน้ำหนัก 70 กก.");
  await page.getByLabel(/พลังงานที่เผา/).fill("250");
  await expect(page.locator(".builder-bar")).toContainText("250 kcal");
  await expect(page.locator(".builder-bar")).toContainText("กรอกเอง");
  await page.screenshot({ path: "test-results/design-exercise.png" });
  await save.click();
  await expect(page.getByRole("heading", { name: "วันนี้" })).toBeVisible();
  expect((await summary(page)).exercises.map((e) => e.kcal)).toEqual([250]);
});

test("เลือกกราฟโปรตีนแล้วกล่องค่าเฉลี่ยเป็นโปรตีนด้วย", async ({ page }) => {
  await startWithAccount(page);
  const withProtein = (proteinG: number, date: string) => {
    const meal = manualMeal("มื้อ", 500, date);
    return { ...meal, ingredients: [{ ...meal.ingredients[0], ref: { kcal: 500, carbG: 50, sugarG: 0, proteinG, fatG: 10 } }] };
  };
  await call(page, "POST", "/meals", withProtein(80, today()));
  await call(page, "POST", "/meals", withProtein(60, today(-8)));
  await page.goto("/#/progress");
  const box = page.locator(".week-avg");
  await expect(box).toContainText("500 kcal");
  await page.getByRole("tab", { name: "โปรตีน" }).click();
  await expect(box).toContainText("80 g");
  await expect(box).toContainText("มากกว่าช่วงก่อน 20 g");
  await expect(box).not.toContainText("kcal");
});
