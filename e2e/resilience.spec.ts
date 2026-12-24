import { expect, startWithAccount, summary, test, today } from "./helpers";

// ทดสอบตอนเน็ตหรือเซิร์ฟเวอร์มีปัญหา จึงมีข้อความ error ใน console ได้
test.use({ allowErrors: [/Failed to load resource/] });

test("เปิดแอปค้างข้ามเที่ยงคืน แล้ววันที่เลื่อนเป็นวันใหม่", async ({ page }) => {
  await page.clock.install({ time: new Date(`${today(-1)}T23:58:00+07:00`) });
  await startWithAccount(page);
  await expect(page.getByRole("button", { name: /เลือก|สัปดาห์ก่อนหน้า/ }).first()).toBeVisible();
  const picker = page.getByLabel("เลือกวันที่จากปฏิทิน");
  await expect(picker).toHaveValue(today(-1));
  await page.clock.fastForward("05:00");
  // กลับมาเปิดแอป: เบราว์เซอร์ส่ง visibilitychange
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(picker).toHaveValue(today());
  await expect(page.getByRole("heading", { name: "วันนี้" })).toBeVisible();
});

test("เลือกดูวันเก่าอยู่ ข้ามเที่ยงคืนแล้วต้องไม่ถูกเปลี่ยนวัน", async ({ page }) => {
  await page.clock.install({ time: new Date(`${today(-1)}T23:58:00+07:00`) });
  await startWithAccount(page);
  const picker = page.getByLabel("เลือกวันที่จากปฏิทิน");
  await picker.fill(today(-3));
  await page.clock.fastForward("05:00");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(picker).toHaveValue(today(-3));
});

test("กด Enter รัวในบันทึกด่วนได้มื้อเดียว", async ({ page }) => {
  await startWithAccount(page, "log");
  await page.route("**/api/meals", async (route) => {
    await new Promise((r) => setTimeout(r, 400));
    await route.continue();
  });
  await page.getByRole("textbox", { name: "ชื่ออาหาร" }).fill("ข้าวต้ม");
  const kcal = page.getByLabel("พลังงาน (kcal)");
  await kcal.fill("200");
  await kcal.press("Enter");
  await kcal.press("Enter");
  await kcal.press("Enter");
  await expect(page.getByText(/บันทึก "ข้าวต้ม"/)).toBeVisible();
  await page.waitForTimeout(900);
  expect((await summary(page)).meals).toHaveLength(1);
});

test("ออกจากระบบไม่สำเร็จต้องบอก ไม่ทำเหมือนออกแล้ว", async ({ page }) => {
  await startWithAccount(page, "account");
  await page.route("**/api/auth/logout", (route) => route.abort());
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page.getByText("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้")).toBeVisible();
  await page.unroute("**/api/auth/logout");
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true })).toBeVisible();
});

test("เปิดแอปตอนเซิร์ฟเวอร์มีปัญหา: ให้ลองใหม่ ไม่พาไปหน้าล็อกอิน", async ({ page }) => {
  await startWithAccount(page);
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 500, json: { error: { code: "internal", message: "เกิดข้อผิดพลาดในระบบ" } } }));
  await page.reload();
  const retry = page.getByRole("button", { name: "ลองใหม่" });
  await expect(retry).toBeVisible();
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true })).toHaveCount(0);
  await page.unroute("**/api/auth/me");
  await retry.click();
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
});
