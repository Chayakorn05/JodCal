import { call, confirmDialog, expect, expectHealthyLayout, newEmail, PASSWORD, startWithAccount, test } from "./helpers";

// ก่อนล็อกอิน แอปถาม /auth/me แล้วได้ 401 เป็นเรื่องปกติ
test.use({ allowErrors: [/401.*\/api\/auth\/(me|login)/] });

test("สมัคร ตั้งค่าครั้งแรก แล้วได้เป้าหมายพลังงาน", async ({ page }) => {
  await page.goto("/");
  await expectHealthyLayout(page);
  await page.getByRole("button", { name: "ยังไม่มีบัญชี? สมัครสมาชิก" }).click();
  await page.getByLabel("ชื่อ").fill("ผู้ใช้ใหม่");
  await page.getByLabel("อีเมล").fill(newEmail());
  await page.getByLabel(/^รหัสผ่าน/).fill(PASSWORD);
  await page.getByRole("button", { name: "สมัครสมาชิก", exact: true }).click();

  await expect(page.getByRole("heading", { name: "JodCal" })).toBeVisible();
  const next = page.getByRole("button", { name: "ถัดไป" });
  await expect(next).toBeDisabled();
  await page.getByRole("radio", { name: "หญิง" }).click();
  await page.getByLabel("อายุ (ปี)").fill("30");
  await page.getByLabel("ส่วนสูง (ซม.)").fill("160");
  await page.getByLabel("น้ำหนัก (กก.)").fill("55");
  await next.click();
  await page.getByRole("radio", { name: /รักษาน้ำหนัก/ }).click();
  await next.click();
  await page.getByRole("radio", { name: /^น้อย/ }).click();
  await expectHealthyLayout(page);
  await page.getByRole("button", { name: "เริ่มใช้งาน" }).click();

  await expect(page.getByRole("heading", { name: "วันนี้" })).toBeVisible();
  // Mifflin-St Jeor: (10×55 + 6.25×160 − 5×30 − 161) × 1.4 = 1,734.6
  const me = await call<{ goal: { kcal: number } }>(page, "GET", "/auth/me");
  expect(Math.abs(me.goal.kcal - 1735)).toBeLessThanOrEqual(5);
});

test("รหัสผ่านผิดเข้าไม่ได้ ออกจากระบบแล้วเข้าใหม่ได้", async ({ page }) => {
  const { email } = await startWithAccount(page, "account");
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน", { exact: true }).fill("wrong-password");
  await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
  await expect(page.getByText("อีเมลหรือรหัสผ่านไม่ถูกต้อง")).toBeVisible();
  await page.getByLabel("รหัสผ่าน", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
});

test("เปลี่ยนรหัสผ่านแล้วใช้รหัสใหม่เข้าได้", async ({ page }) => {
  const { email } = await startWithAccount(page, "account");
  await page.getByRole("button", { name: /เปลี่ยนรหัสผ่าน/ }).click();
  await page.getByLabel("รหัสผ่านปัจจุบัน").fill(PASSWORD);
  await page.getByLabel(/รหัสผ่านใหม่/).fill("e2e-password-2");
  await page.getByRole("button", { name: "บันทึกรหัสผ่านใหม่" }).click();
  await expect(page.getByText(/เปลี่ยนรหัสผ่านแล้ว/)).toBeVisible();
  await page.getByRole("button", { name: "ปิด", exact: true }).click();
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน", { exact: true }).fill("e2e-password-2");
  await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
});

test("ตั้งเป้าหมายพลังงานเอง", async ({ page }) => {
  await startWithAccount(page, "account");
  await page.getByRole("button", { name: /เป้าหมายพลังงาน/ }).click();
  await page.getByRole("radio", { name: "กรอกเอง" }).click();
  await page.getByLabel("เป้าหมายพลังงานต่อวัน (kcal)").fill("2100");
  await page.getByRole("button", { name: "บันทึกเป้าหมาย" }).click();
  await expect(page.getByText("บันทึกเป้าหมายแล้ว")).toBeVisible();
  await page.getByRole("button", { name: "ปิด", exact: true }).click();
  await expect(page.getByRole("button", { name: /เป้าหมายพลังงาน/ })).toContainText("2,100 kcal");
});

test("ดาวน์โหลดข้อมูลของตัวเองได้", async ({ page }) => {
  await startWithAccount(page, "account");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /ดาวน์โหลดข้อมูล/ }).click();
  expect((await download).suggestedFilename()).toMatch(/\.json$/);
});

test("ลบบัญชีต้องยืนยัน และเข้าอีกไม่ได้", async ({ page }) => {
  const { email } = await startWithAccount(page, "account");
  await page.getByRole("button", { name: /^ลบบัญชี/ }).click();
  await page.getByLabel("รหัสผ่านปัจจุบัน").fill(PASSWORD);
  await page.getByRole("button", { name: "ยืนยันลบบัญชี" }).click();
  await confirmDialog(page, "ลบบัญชี");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
  await expect(page.getByText("อีเมลหรือรหัสผ่านไม่ถูกต้อง")).toBeVisible();
});

test("ช่องรหัสผ่านกดดูตัวอักษรได้ และซ่อนไว้ก่อนเสมอ", async ({ page }) => {
  await page.goto("/");
  const password = page.getByLabel("รหัสผ่าน", { exact: true });
  await password.fill("abc12345");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "แสดงรหัสผ่าน" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("abc12345");
  await page.screenshot({ path: "test-results/design-password.png" });
  await page.getByRole("button", { name: "ซ่อนรหัสผ่าน" }).click();
  await expect(password).toHaveAttribute("type", "password");
});
