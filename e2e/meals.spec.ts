import { addFood, call, confirmDialog, expect, expectHealthyLayout, manualMeal, startWithAccount, summary, test, today } from "./helpers";

const PHOTO = "public/icon-512.png";

test("บันทึกมื้อพร้อมรูป: ปุ่มบันทึกเห็นตลอด และบอกเมื่อยังไม่มีอาหาร", async ({ page }) => {
  await startWithAccount(page);
  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  // ปุ่มถ่ายรูปต้องเรียกกล้องโดยตรง เพราะตัวเลือกรูปของ Android รุ่นใหม่ไม่มีกล้องให้
  const sheet = page.locator("dialog.sheet");
  await expect(sheet.getByLabel("ถ่ายรูป")).toHaveAttribute("capture", "environment");
  await expect(sheet.getByLabel("เลือกรูปจากเครื่อง")).not.toHaveAttribute("capture");
  await sheet.getByLabel("ถ่ายรูป").setInputFiles(PHOTO);
  await expect(page.getByRole("img", { name: "รูปอาหาร" })).toBeVisible();

  const save = page.getByRole("button", { name: "บันทึกมื้อนี้" });
  await expect(save).toBeInViewport();
  await save.click();
  await expect(page.getByText("ยังบันทึกไม่ได้ ค้นหาแล้วเพิ่มอาหารอย่างน้อย 1 อย่างก่อน")).toBeVisible();
  const search = page.getByRole("textbox", { name: "ค้นหาอาหารเพื่อเพิ่มส่วนประกอบ" });
  await expect(search).toBeFocused();
  await expect(search).toBeInViewport();
  expect((await summary(page)).meals).toHaveLength(0);

  await addFood(page, "ข้าวมันไก่");
  await expectHealthyLayout(page);
  await save.click();
  await expect(page.getByRole("heading", { name: "วันนี้" })).toBeVisible();
  const photo = page.getByRole("button", { name: "ดูรูป ข้าวมันไก่" });
  await expect(photo).toBeVisible();
  // รูปโหลดได้จริง ไม่ใช่แค่มีแท็ก img
  await expect.poll(() => photo.locator("img").evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await photo.click();
  await page.getByRole("button", { name: "ปิดรูปภาพ" }).click();

  const { meals } = await summary(page);
  expect(meals).toHaveLength(1);
  expect(meals[0].imageId).toBeTruthy();
  expect(meals[0].totals.kcal).toBeGreaterThan(300);
});

test("แก้มื้อจากหน้าแรก แล้วลบ", async ({ page }) => {
  await startWithAccount(page);
  await call(page, "POST", "/meals", manualMeal("โจ๊กหมู", 300));
  await page.reload();
  await page.getByRole("button", { name: "แก้ไข โจ๊กหมู" }).click();
  await expect(page.getByRole("heading", { name: "แก้ไขมื้อ", exact: true })).toBeVisible();
  await page.getByLabel("ชื่อมื้อ").fill("โจ๊กหมูใส่ไข่");
  await page.getByLabel(/พลังงานต่อ 1 หน่วย/).fill("380");
  await page.getByRole("radio", { name: "เช้า" }).click();
  await page.getByRole("button", { name: "บันทึกการแก้ไข" }).click();

  await expect(page.getByRole("button", { name: "แก้ไข โจ๊กหมูใส่ไข่" })).toBeVisible();
  const { meals } = await summary(page);
  expect(meals).toMatchObject([{ name: "โจ๊กหมูใส่ไข่", mealType: "breakfast", totals: { kcal: 380 } }]);

  await page.getByRole("button", { name: "ลบ โจ๊กหมูใส่ไข่" }).click();
  await confirmDialog(page, "ยกเลิก");
  await expect(page.getByRole("button", { name: "ลบ โจ๊กหมูใส่ไข่" })).toBeVisible();
  await page.getByRole("button", { name: "ลบ โจ๊กหมูใส่ไข่" }).click();
  await confirmDialog(page, "ลบ");
  await expect(page.getByRole("button", { name: "ลบ โจ๊กหมูใส่ไข่" })).toHaveCount(0);
  expect((await summary(page)).meals).toHaveLength(0);
});

test("บันทึกด่วน และกดซ้ำจากกินบ่อย", async ({ page }) => {
  await startWithAccount(page, "log");
  await page.getByRole("radio", { name: "เย็น" }).click();
  await page.getByRole("textbox", { name: "ชื่ออาหาร" }).fill("ข้าวไข่ข้น");
  await page.getByLabel("พลังงาน (kcal)").fill("520");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByText(/บันทึก "ข้าวไข่ข้น" 520 kcal/)).toBeVisible();
  await page.getByRole("button", { name: "เพิ่ม ข้าวไข่ข้น" }).click();
  await expect.poll(async () => (await summary(page)).meals.length).toBe(2);
  expect((await summary(page)).meals.every((m) => m.mealType === "dinner" && m.totals.kcal === 520)).toBe(true);
});

test("คัดลอกมื้อจากเมื่อวาน ทั้งแบบปุ่มลัดและเลือกมื้อ", async ({ page }) => {
  await startWithAccount(page);
  await call(page, "POST", "/meals", manualMeal("ข้าวต้มปลา", 350, today(-1), "breakfast"));
  await call(page, "POST", "/meals", manualMeal("ราดหน้า", 600, today(-1), "lunch"));
  await page.reload();
  await page.getByRole("button", { name: "คัดลอกมื้อจากเมื่อวาน" }).click();
  await expect(page.getByText("คัดลอก 2 มื้อแล้ว")).toBeVisible();

  await page.getByRole("button", { name: "คัดลอก", exact: true }).click();
  await page.locator("dialog.sheet select").selectOption("lunch");
  await page.getByRole("button", { name: "คัดลอกมาวันนี้" }).click();
  await expect(page.getByText("คัดลอก 1 มื้อแล้ว")).toBeVisible();
  expect((await summary(page)).meals.map((m) => m.name).sort()).toEqual(["ข้าวต้มปลา", "ราดหน้า", "ราดหน้า"].sort());
});

test("บันทึกย้อนหลังแล้วหน้าแรกเปิดวันนั้น", async ({ page }) => {
  await startWithAccount(page);
  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  await page.getByRole("button", { name: "ค้นหาอาหาร" }).click();
  await page.getByLabel("บันทึกของวันที่").fill(today(-1));
  await addFood(page, "ไข่ต้ม");
  await page.getByRole("button", { name: "บันทึกมื้อนี้" }).click();
  await expect(page.getByRole("heading", { name: "เมื่อวาน" })).toBeVisible();
  expect((await summary(page, today(-1))).meals).toHaveLength(1);
  expect((await summary(page)).meals).toHaveLength(0);
});

test("อาหารของฉัน: สร้าง บันทึกเป็นมื้อ แก้ และลบ", async ({ page }) => {
  await startWithAccount(page, "log");
  await page.getByRole("button", { name: "สร้างใหม่" }).click();
  const form = page.locator(".my-food-form");
  await form.getByLabel("ชื่ออาหาร").fill("อกไก่ปั่น");
  await form.getByLabel(/พลังงานต่อ 1 หน่วย/).fill("180");
  await form.getByRole("button", { name: "บันทึก" }).click();

  const card = page.locator("section", { has: page.getByRole("heading", { name: "อาหารของฉัน" }) });
  await card.getByRole("button", { name: "เพิ่ม อกไก่ปั่น" }).click();
  await expect(card.getByText(/บันทึก "อกไก่ปั่น" 180 kcal/)).toBeVisible();
  await card.getByRole("button", { name: "แก้ไข อกไก่ปั่น" }).click();
  await form.getByLabel(/พลังงานต่อ 1 หน่วย/).fill("200");
  await form.getByRole("button", { name: "บันทึกการแก้ไข" }).click();
  await expect(card.getByText("200 kcal")).toBeVisible();
  await card.getByRole("button", { name: "ลบ อกไก่ปั่น" }).click();
  await confirmDialog(page, "ลบ");
  await expect(card.getByRole("button", { name: "ลบ อกไก่ปั่น" })).toHaveCount(0);
  // มื้อที่บันทึกไปแล้วต้องคงค่าเดิม
  expect((await summary(page)).meals).toMatchObject([{ name: "อกไก่ปั่น", totals: { kcal: 180 } }]);
});

test("ทิ้งฟอร์มที่กรอกค้างต้องถามก่อน", async ({ page }) => {
  await startWithAccount(page);
  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  await page.getByRole("button", { name: "ค้นหาอาหาร" }).click();
  await addFood(page, "ไข่ต้ม");
  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  await page.getByRole("button", { name: "บันทึกด่วน", exact: true }).click();
  await confirmDialog(page, "ยกเลิก");
  await expect(page.getByRole("button", { name: "ลบ ไข่ต้ม" })).toBeVisible();
});

test("ค้นหาด้วยคำที่สะกดผิดก็เจอ และบอกที่มาของแคลอรี", async ({ page }) => {
  await startWithAccount(page, "log");
  await page.getByRole("button", { name: "ค้นหาอาหาร" }).click();
  await page.getByLabel("ค้นหาอาหารเพื่อเพิ่มส่วนประกอบ").fill("กระเพราหมูสับ");
  const row = page.getByRole("listitem").filter({ hasText: "ข้าวกะเพราหมูสับ" });
  await expect(row.getByText("กรมอนามัย")).toBeVisible();
  // ผลการค้นหาต้องไม่ถูกแถบบันทึกบัง (toBeInViewport ไม่ดูของที่ทับอยู่ จึงเทียบตำแหน่งเอง)
  const bar = page.locator(".builder-bar");
  await expect
    .poll(async () => (await row.boundingBox())!.y + (await row.boundingBox())!.height - (await bar.boundingBox())!.y)
    .toBeLessThanOrEqual(0);
  await expectHealthyLayout(page);
  await page.screenshot({ path: "test-results/search.png" });
  await row.getByRole("button", { name: "เพิ่ม ข้าวกะเพราหมูสับ" }).click();
  await expect(page.getByText(/ที่มา: ตารางคุณค่าทางโภชนาการ กรมอนามัย/)).toBeVisible();
  await page.screenshot({ path: "test-results/added.png", fullPage: true });
  await page.getByRole("button", { name: "บันทึกมื้อนี้" }).click();
  await expect(page.getByRole("heading", { name: "วันนี้" })).toBeVisible();
});
