import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { addFood, call, expect, expectHealthyLayout, manualMeal, startWithAccount, test, today } from "./helpers";

/** ปัญหาระดับร้ายแรงขึ้นไปตาม WCAG 2.1 AA รวมความชัดของสีตัวอักษร */
async function check(page: Page, where: string) {
  // สีที่กำลังจางเข้าจะถูกวัดผิด
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze();
  const found = violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .flatMap((v) => v.nodes.map((n) => `${where}: ${v.id} ${n.target.join(" ")} — ${n.any[0]?.message ?? n.all[0]?.message ?? v.help}`));
  expect.soft(found).toEqual([]);
}

/** ปุ่มและลิงก์ที่แตะยาก: เล็กกว่า 24×24 (WCAG 2.2 AA) ยกเว้นลิงก์ในข้อความ */
async function checkTapSize(page: Page, where: string) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, a[href], input, select, summary, [role=tab]")]
      .filter((el) => el.checkVisibility() && !el.closest(".visually-hidden") && !(el.tagName === "A" && el.closest("p")))
      .map((el) => ({ el: el.outerHTML.slice(0, 90), r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.width < 24 || r.height < 24))
      .map(({ el, r }) => `${Math.round(r.width)}×${Math.round(r.height)} ${el}`),
  );
  expect.soft(small, where).toEqual([]);
}

async function fill(page: Page) {
  await startWithAccount(page);
  for (let i = 0; i < 8; i++) {
    await call(page, "POST", "/meals", manualMeal("ข้าวผัด", 600 + i * 300, today(-i)));
    await call(page, "PUT", "/weight-logs", { date: today(-i), weightKg: 70 + i * 0.2 });
  }
  await call(page, "POST", "/exercises", { activity: "run", minutes: 30, date: today() });
  await page.reload();
}

test("การเข้าถึง: หน้าหลักทุกหน้า", async ({ page }) => {
  await fill(page);
  for (const [hash, ready] of [["home", "ข้าวผัด"], ["log", "บันทึกด่วน"], ["log?tab=exercise", "ออกกำลังกาย"], ["progress", "พลังงานและสารอาหาร"], ["account", "ออกจากระบบ"]]) {
    await page.goto(`/#/${hash}`);
    await expect(page.getByText(ready).first()).toBeVisible();
    await page.waitForTimeout(600);
    await check(page, hash);
    await checkTapSize(page, hash);
  }
});

test("การเข้าถึง: หน้าล็อกอิน แผงปุ่มบวก ฟอร์มละเอียด และแผงในบัญชี", async ({ page }) => {
  await startWithAccount(page);
  await page.getByRole("button", { name: "เพิ่มบันทึก" }).click();
  await page.waitForTimeout(400);
  await check(page, "add");
  await page.getByRole("button", { name: "ค้นหาอาหาร" }).click();
  await addFood(page, "ข้าวมันไก่");
  await check(page, "builder");
  await checkTapSize(page, "builder");
  await page.goto("/#/account");
  for (const name of [/ข้อมูลร่างกาย|ข้อมูลส่วนตัว/, /เป้าหมาย/, /รหัสผ่าน/]) {
    await page.getByRole("button", { name }).first().click();
    await page.waitForTimeout(400);
    await check(page, String(name));
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true })).toBeVisible();
  await check(page, "login");
});

test("ใช้คีย์บอร์ดอย่างเดียวบันทึกมื้อได้ และเห็นตำแหน่งที่เลือก", async ({ page }) => {
  await startWithAccount(page, "log");
  await expect(page.getByRole("heading", { name: "บันทึกด่วน" })).toBeVisible();
  const tabTo = async (label: string) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(200); // สีกรอบค่อย ๆ เปลี่ยน
      const at = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        // ช่องกรอกเปลี่ยนสีกรอบ ช่องที่ซ่อนอยู่ในปุ่มแสดงกรอบที่ปุ่ม
        const shown = [el, el.closest("label")].filter((x) => x != null);
        const brand = getComputedStyle(document.documentElement).getPropertyValue("--brand").trim();
        const probe = document.body.appendChild(Object.assign(document.createElement("i"), { style: `color:${brand}` }));
        const color = getComputedStyle(probe).color;
        probe.remove();
        const ring = shown.some((x) => getComputedStyle(x).outlineStyle !== "none" || (getComputedStyle(x).borderTopColor === color && getComputedStyle(x).borderTopWidth !== "0px"));
        return { name: el.getAttribute("aria-label") ?? el.textContent?.trim(), ring };
      });
      expect(at.ring, `ไม่เห็นตำแหน่งที่เลือก: ${at.name}`).toBe(true);
      if (at.name === label) return;
    }
    throw new Error(`กด Tab ไปไม่ถึง ${label}`);
  };
  await tabTo("ชื่ออาหาร");
  await page.keyboard.type("ข้าวต้ม");
  await tabTo("พลังงาน (kcal)");
  await page.keyboard.type("200");
  await tabTo("บันทึก");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/บันทึก "ข้าวต้ม"/)).toBeVisible();
});

for (const [name, width, height] of [["แท็บเล็ต", 820, 1180], ["คอม", 1366, 768]] as const)
  test(`จอ${name}: ไม่ล้นและเนื้อหาไม่ยืดเต็มจอ`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await fill(page);
    for (const hash of ["home", "log", "progress", "account"]) {
      await page.goto(`/#/${hash}`);
      await expect(page.locator("main .card, main section").first()).toBeVisible();
      await page.waitForTimeout(600);
      await expectHealthyLayout(page);
      await page.screenshot({ path: `test-results/${width}-${hash}.png` });
    }
  });
