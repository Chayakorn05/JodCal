import { addFood, call, expect, expectHealthyLayout, manualMeal, newEmail, PASSWORD, startWithAccount, summary, test, today } from "./helpers";

// จุดที่ผู้ใช้ทดลองเจอ: แต่ละเทสต์กันไม่ให้ปัญหาเดิมกลับมา

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const aiItem = (name: string, kcal: number) => ({
  name,
  amount: 100,
  refAmount: 100,
  unit: "g",
  ref: { kcal, carbG: 10, sugarG: 1, proteinG: 5, fatG: 3 },
  source: "ai-estimate",
  foodId: null,
  serving: null,
});

test("AI วิเคราะห์เสร็จแล้วเห็นรายการอาหารทันที และเห็นสถานะระหว่างรอ", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // เซิร์ฟเวอร์เทสต์ปิด AI ไว้ จึงตอบแทนที่หน้าเว็บ
  await page.route("**/api/auth/me", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), aiEnabled: true } });
  });
  await page.route("**/api/ai/quota", (route) => route.fulfill({ json: { limit: 50, used: 0, remaining: 50 } }));
  let finish = () => {};
  const waiting = new Promise<void>((resolve) => (finish = resolve));
  await page.route("**/api/ai/analyze", async (route) => {
    await waiting;
    await route.fulfill({
      json: { dishName: "ข้าวกะเพราไข่ดาว", ingredients: [aiItem("ข้าวสวย", 130), aiItem("หมูสับผัดกะเพรา", 220), aiItem("ไข่ดาว", 190)], quotaRemaining: 49, scanId: null },
    });
  });
  await startWithAccount(page);
  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  await page.locator("dialog.sheet input[type=file]").last().setInputFiles({ name: "meal.png", mimeType: "image/png", buffer: PNG });

  await expect(page.getByText("กำลังวิเคราะห์รูป… ปกติใช้เวลา 10–20 วินาที")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "test-results/ai-waiting.png" });
  finish();
  await expect(page.getByText("AI เจอ 3 อย่าง กรุณาตรวจชื่อและปริมาณก่อนบันทึก")).toBeInViewport({ ratio: 1 });
  await expect(page.getByLabel("ชื่อส่วนประกอบ").first()).toBeInViewport({ ratio: 1 });
  // ต้องเห็นจริง ไม่ใช่อยู่ใต้แถบบันทึก
  const bar = (await page.locator(".builder-bar").boundingBox())!;
  const second = (await page.getByLabel("ชื่อส่วนประกอบ").nth(1).boundingBox())!;
  expect(second.y + second.height).toBeLessThanOrEqual(bar.y);
  await expect(page.getByRole("textbox", { name: "ชื่อมื้อ" })).toHaveValue("ข้าวกะเพราไข่ดาว");
  await page.screenshot({ path: "test-results/ai-result.png" });
});

test("กรอกส่วนสูงกับน้ำหนักสลับช่อง ต้องถามก่อน ทั้งตอนตั้งค่า หน้าบัญชี และบันทึกน้ำหนัก", async ({ page }) => {
  await call(page, "POST", "/auth/register", { email: newEmail(), password: PASSWORD, name: "ป้านิด" });
  await page.goto("/");
  await page.getByRole("radio", { name: "หญิง" }).click();
  await page.getByLabel("อายุ (ปี)").fill("56");
  await page.getByLabel("ส่วนสูง (ซม.)").fill("68");
  await page.getByLabel("น้ำหนัก (กก.)").fill("155");
  await page.getByRole("button", { name: "ถัดไป" }).click();
  const dialog = page.locator("dialog.confirm");
  await expect(dialog).toContainText("ส่วนสูง 68 ซม. น้ำหนัก 155 กก. ใช่ไหม");
  await page.screenshot({ path: "test-results/body-check.png" });
  await dialog.getByRole("button", { name: "กลับไปแก้" }).click();
  await expect(page.getByLabel("ส่วนสูง (ซม.)")).toHaveValue("68");
  await page.getByLabel("ส่วนสูง (ซม.)").fill("155");
  await page.getByLabel("น้ำหนัก (กก.)").fill("68");
  await page.getByRole("button", { name: "ถัดไป" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "ถัดไป" }).click();
  await page.getByRole("button", { name: "เริ่มใช้งาน" }).click();
  await expect(page.getByRole("heading", { name: "วันนี้" })).toBeVisible();

  await page.goto("/#/progress");
  await page.getByRole("button", { name: "บันทึกน้ำหนัก" }).click();
  await page.getByRole("spinbutton", { name: "น้ำหนัก (กก.)" }).fill("200");
  await page.locator("dialog.sheet").getByRole("button", { name: "บันทึกน้ำหนัก" }).click();
  await dialog.getByRole("button", { name: "กลับไปแก้" }).click();
  expect((await call<{ logs: unknown[] }>(page, "GET", "/weight-logs")).logs).toHaveLength(1);
  // ยืนยันว่าถูกแล้วต้องบันทึกได้ ไม่ใช่ห้าม
  await page.locator("dialog.sheet").getByRole("button", { name: "บันทึกน้ำหนัก" }).click();
  await dialog.getByRole("button", { name: "ใช่ ถูกแล้ว" }).click();
  await expect(page.locator(".weight-num")).toHaveText("200");

  await page.goto("/#/account");
  await page.getByRole("button", { name: /ข้อมูลร่างกาย/ }).click();
  await page.getByLabel("ส่วนสูง (ซม.)").fill("68");
  await page.getByRole("button", { name: "บันทึกโปรไฟล์" }).click();
  await dialog.getByRole("button", { name: "กลับไปแก้" }).click();
  expect((await call<{ heightCm: number }>(page, "GET", "/auth/me")).heightCm).toBe(155);
});

test("ดูวันเก่าอยู่: ความคืบหน้ายังถึงวันนี้ และปุ่มคัดลอกบอกวันที่ถูก", async ({ page }) => {
  await startWithAccount(page);
  await call(page, "POST", "/meals", manualMeal("ข้าวมันไก่", 600));
  await call(page, "POST", "/meals", manualMeal("ราดหน้า", 500, today(-2)));
  await page.reload();
  await page.getByRole("button", { name: "คัดลอก", exact: true }).click();
  await expect(page.getByRole("button", { name: "คัดลอกมาวันนี้" })).toBeVisible();
  await page.locator("dialog.sheet").getByRole("button", { name: "ยกเลิก" }).click();

  await page.locator('input[type="date"]').first().fill(today(-1));
  await expect(page.getByRole("heading", { name: "เมื่อวาน" })).toBeVisible();
  await page.getByRole("button", { name: "คัดลอก", exact: true }).click();
  await page.getByRole("button", { name: "คัดลอกมาลงเมื่อวาน" }).click();
  await expect(page.getByText("คัดลอก 1 มื้อแล้ว")).toBeVisible();
  expect((await summary(page, today(-1))).meals.map((m) => m.name)).toEqual(["ราดหน้า"]);

  await page.getByRole("link", { name: "ความคืบหน้า" }).click();
  await expect(page.getByText("3 จาก 7 วัน")).toBeVisible();
  await expect(page.getByRole("button", { name: "ช่วงถัดไป" })).toBeDisabled();
});

test("มื้อหลายอย่างที่ไม่ได้ตั้งชื่อ แสดงชื่อครบ แต่ชื่อที่ตั้งเองไม่ถูกแก้", async ({ page }) => {
  await startWithAccount(page);
  for (const custom of ["", "ข้าวเช้าบ้านแม่"]) {
    await page.goto("/#/home");
    await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
    await page.getByRole("button", { name: "ค้นหาอาหาร" }).click();
    await addFood(page, "ไข่ต้ม");
    if (custom) await page.getByRole("textbox", { name: "ชื่อมื้อ" }).fill(custom);
    await addFood(page, "ข้าวสวย");
    await page.getByRole("button", { name: "บันทึกมื้อนี้" }).click();
    await expect(page.getByRole("button", { name: `แก้ไข ${custom || "ไข่ต้ม + ข้าวสวย"}`, exact: true })).toBeVisible();
  }
  await expectHealthyLayout(page);
});

test("กินแล้วบวกเหลืออีกต้องเท่ากับเป้าพอดี แม้ค่าจริงมีเศษ", async ({ page }) => {
  await startWithAccount(page);
  await call(page, "PUT", "/goals", { source: "custom", mode: "maintain", activity: "moderate", targetWeightKg: null, kcal: 3000 });
  await call(page, "POST", "/meals", manualMeal("ข้าว", 887.5));
  await page.reload();
  await expect(page.locator(".ring-sub")).toHaveText("กินแล้ว 888 จาก 3,000 kcal");
  await expect(page.locator(".ring-num")).toHaveText("2,112");
});
