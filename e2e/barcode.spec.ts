import { expect, startWithAccount, test } from "./helpers";

const CODE = "3017620422003";

/** แถบดำขาวของ EAN-13 (1 = ดำ) */
function eanBars(code: string): string {
  const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
  const flip = (s: string) => [...s].map((c) => (c === "0" ? "1" : "0")).join("");
  const parity = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"][Number(code[0])];
  const left = [...code.slice(1, 7)].map((d, i) => (parity[i] === "L" ? L[+d] : [...flip(L[+d])].reverse().join("")));
  const right = [...code.slice(7)].map((d) => flip(L[+d]));
  return `101${left.join("")}01010${right.join("")}101`;
}

test("สแกนบาร์โค้ดได้ แม้ตัวอ่านของเครื่องยังไม่พร้อมและตอบว่าไม่พบอะไรตลอด", async ({ page }) => {
  // เลียนแบบ Android เครื่องใหม่: มี BarcodeDetector แต่ยังดาวน์โหลดไม่เสร็จ และใช้ภาพวาดแทนกล้อง
  await page.addInitScript((bars) => {
    const state = window as unknown as { BarcodeDetector: unknown; nativeReads: number };
    state.nativeReads = 0;
    state.BarcodeDetector = class {
      static getSupportedFormats = async () => ["ean_13", "ean_8", "upc_a"];
      detect = async () => (state.nativeReads++, []);
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext("2d")!;
      const draw = () => {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, 640, 480);
        ctx.fillStyle = "#000";
        [...bars].forEach((bar, i) => bar === "1" && ctx.fillRect(82 + i * 5, 120, 5, 240));
      };
      draw();
      window.setInterval(draw, 100);
      return canvas.captureStream(10);
    };
  }, eanBars(CODE));
  const nutrients = { kcal: 539, carbG: 57.5, sugarG: 56.3, proteinG: 6.3, fatG: 30.9 };
  await page.route(`**/api/foods/barcode/${CODE}`, (route) =>
    route.fulfill({
      json: { found: true, product: { code: CODE, name: "สินค้าทดสอบ", brand: null, servingG: null, packageG: null, isLiquid: false, per100g: nutrients } },
    }),
  );

  await startWithAccount(page);
  await page.getByRole("button", { name: "บาร์โค้ด", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "ชื่อมื้อ" })).toHaveValue("สินค้าทดสอบ", { timeout: 10_000 });
  expect(await page.evaluate(() => (window as unknown as { nativeReads: number }).nativeReads)).toBeGreaterThan(0);
});
