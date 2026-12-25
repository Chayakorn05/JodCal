import { call, expect, manualMeal, startWithAccount, summary, test, today } from "./helpers";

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
