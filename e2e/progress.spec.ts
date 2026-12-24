import { call, confirmDialog, expect, expectHealthyLayout, manualMeal, startWithAccount, summary, test, today } from "./helpers";

test("ออกกำลังกาย: บันทึก แก้ และลบ", async ({ page }) => {
  await startWithAccount(page);
  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  await page.locator("dialog.sheet").getByRole("button", { name: "ออกกำลังกาย" }).click();
  await page.getByRole("radio", { name: "วิ่ง" }).click();
  await page.getByRole("button", { name: "45 นาที" }).click();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByRole("button", { name: "แก้ไข วิ่ง" })).toBeVisible();
  // สูตรของแอป: MET 8.3 × 3.5 × 70 กก. ÷ 200 × 45 นาที = 457.5 ปัดเป็น 458
  expect((await summary(page)).exercises[0].kcal).toBe(458);

  await page.getByRole("button", { name: "แก้ไข วิ่ง" }).click();
  await page.getByLabel("พลังงานที่เผา (kcal)").fill("400");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByText("400 kcal (กรอกเอง)")).toBeVisible();
  await page.getByRole("button", { name: "ลบ วิ่ง" }).click();
  await confirmDialog(page, "ลบ");
  await expect(page.getByText("ยังไม่มีบันทึกออกกำลังกาย")).toBeVisible();
});

test("น้ำหนัก: บันทึกแล้ว BMI เปลี่ยน และลบรายการได้", async ({ page }) => {
  await startWithAccount(page, "progress");
  await page.getByRole("button", { name: "บันทึกน้ำหนัก" }).click();
  await page.getByRole("spinbutton", { name: "น้ำหนัก (กก.)" }).fill("72.5");
  await page.locator("dialog.sheet").getByRole("button", { name: "บันทึกน้ำหนัก" }).click();
  await expect(page.locator(".weight-num")).toHaveText("72.5");
  await expect(page.getByText("BMI 23.7")).toBeVisible();
  // บันทึกซ้ำวันเดิมต้องแทนที่ ไม่เพิ่มรายการ
  await page.getByText("ดูเป็นตาราง (1 รายการ)").click();
  await page.getByRole("cell").getByRole("button", { name: "ลบ" }).click();
  await confirmDialog(page, "ลบ");
  // ลบจนหมดแล้วต้องอยู่หน้าเดิม ไม่ถูกพากลับไปตั้งค่าครั้งแรก
  await expect(page.locator(".weight-num")).toHaveText("—");
});

test("ทุกหน้าแสดงได้ไม่ล้นจอ เมื่อมีข้อมูลและชื่อยาว", async ({ page }) => {
  await startWithAccount(page);
  const long = "ข้าวผัดกะเพราหมูสับไข่ดาวพิเศษใส่ถั่วฝักยาวและพริกขี้หนูสวนเผ็ดมากๆจานใหญ่";
  for (let i = 0; i < 7; i++) await call(page, "POST", "/meals", manualMeal(long, 1500 + i * 100, today(-i)));
  await call(page, "PUT", "/weight-logs", { date: today(-20), weightKg: 74.3 });
  await call(page, "POST", "/exercises", { activity: "hiit", minutes: 60, date: today(), kcal: null });
  for (const hash of ["home", "log", "log?tab=exercise", "progress", "account"]) {
    await page.goto(`/#/${hash}`);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expectHealthyLayout(page);
  }
  await page.goto("/#/home");
  await expect(page.getByText("ต่อเนื่อง 7 วันขึ้นไป")).toBeVisible();
});
